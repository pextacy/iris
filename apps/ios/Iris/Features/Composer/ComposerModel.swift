import Foundation
import IrisCore
import Observation

/// Editable status the user reviews before encoding. Every field is optional until the user (or the
/// validated model output) sets it; `state` is required to prepare a message.
struct StatusDraft: Equatable {
    var state: StatusState?
    var people: Int?
    var injured: Int?
    var building: Int?
    var needs: Set<Need> = []
    var name: String = ""

    init() {}

    init(fields: StatusFields) {
        state = fields.state
        people = fields.people
        injured = fields.injured
        building = fields.building
        needs = Set(fields.needs)
        name = fields.name ?? ""
    }
}

/// How the current draft was filled.
enum DraftOrigin: Equatable {
    case ai(AISource)
    case keywords
    case manual
}

/// Composer flow: message (typed or voice) -> status_extract (prefer on-device) -> IrisCore validator
/// -> review form -> encoder -> SMS preview -> system composer (the user sends).
@MainActor
@Observable
final class ComposerModel {
    // Input
    var message = ""
    /// Language of the voice input, prompt hint and the human-readable SMS line.
    var lang: Lang

    // Draft
    var draft = StatusDraft()
    private(set) var hasDraft = false
    private(set) var origin: DraftOrigin?
    private(set) var extracting = false
    /// Localized notes about the last fill (e.g. why AI was not used, which fields were dropped).
    private(set) var fillNotes: [String] = []

    // Location (only when the user taps "Add location")
    private(set) var geohash: String?
    private(set) var locationIsApproximate = false
    private(set) var locating = false
    private(set) var locationError: String?
    private let location = OneShotLocation()

    /// Time stamped into the code. Refreshed whenever the message is prepared or acted on.
    private(set) var preparedAt = Date()

    /// Bumped every time the review form is (re)filled, so the view can announce it to VoiceOver.
    private(set) var fillGeneration = 0

    // Translated human line (online, optional; the code is never translated)
    struct HumanTranslation: Equatable {
        /// Model output (validated, not yet folded). Folded to ASCII when the SMS is built.
        let text: String
        /// The human line it translates; ignored once the line changes.
        let humanLine: String
        let target: Translation.TargetLanguage
        let source: AISource
    }

    /// Family language for the extra line, or nil for none.
    var translateTarget: String? {
        didSet { if translateTarget != oldValue { translation = nil; translationNote = nil } }
    }
    private(set) var translating = false
    private(set) var translation: HumanTranslation?
    /// Localized note about the last translation attempt (failure or why it was left out of the SMS).
    private(set) var translationNote: String?

    /// Remember the user's own name on this device.
    var rememberName: Bool {
        didSet { if !rememberName { ComposerNameStore.name = "" } else { storeNameIfNeeded() } }
    }

    private(set) var lastSaved: BoardEntry?

    init() {
        lang = Lang(rawValue: BundledResources.currentLanguage) ?? .en
        rememberName = !ComposerNameStore.name.isEmpty
        lastSaved = ComposerStatusStore.load()
    }

    private static let table = "FeatureComposer"
    private func T(_ key: String) -> String { L(key, table: Self.table) }

    var speechLocaleId: String { lang == .tr ? "tr-TR" : "en-US" }

    /// Latin-script family languages the human line can be translated into (not the message language).
    var translationTargets: [Translation.TargetLanguage] { Translation.smsTargets(excluding: lang) }

    /// Clears a target that became the message language.
    func languageDidChange() {
        if let t = translateTarget, !translationTargets.contains(where: { $0.code == t }) { translateTarget = nil }
        translation = nil
        translationNote = nil
    }

    // MARK: Fill

    /// Runs status_extract through the hybrid AI service, validates the output and fills the form.
    /// Falls back to keyword pre-fill (deterministic) when no model can run or the output is invalid.
    func fillFromMessage() async {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !extracting else { return }
        extracting = true
        defer { extracting = false }
        fillNotes = []

        do {
            // Remote Config `prompt_status_extract` when newer and valid, else the bundled spec/prompts file.
            let template = try PromptProvider.shared.require(.statusExtract)
            // The message is untrusted data: Prompts.render puts it in a fenced DATA block.
            let rendered = try Prompts.render(template, vars: ["lang": lang.rawValue, "message": text])
            let result = try await AIService.shared.generate(
                task: .statusExtract,
                system: rendered.system,
                prompt: rendered.user,
                schema: AISchema(promptId: AITask.statusExtract.rawValue)
            )
            if applyModelOutput(result.text, source: result.source, message: text) { return }
        } catch AIError.noModelAvailable {
            fillNotes.append(T("fill.note.noAI"))
        } catch {
            fillNotes.append(T("fill.note.aiFailed"))
        }
        applyKeywords(text)
    }

    /// Validates model JSON with IrisCore. Returns false if nothing usable came back.
    private func applyModelOutput(_ output: String, source: AISource, message: String) -> Bool {
        guard case let .success(json) = ModelJSON.parse(output), case var .object(object) = json else {
            fillNotes.append(T("fill.note.invalid"))
            return false
        }
        // Location is only ever added by the user in the app.
        object.removeValue(forKey: "geohash")
        object.removeValue(forKey: "t")

        var result = StatusValidator.validate(.object(object), now: preparedAt)
        var droppedState = false
        if !result.ok {
            // Drop the invalid fields and keep the rest; the user fills the gaps in the review form.
            let bad = Set(result.errors.map { Self.topLevelKey($0.field) })
            for key in bad { object.removeValue(forKey: key) }
            if bad.contains("state") {
                droppedState = true
                object["state"] = .string(StatusState.unknown.rawValue)
            }
            fillNotes.append(T("fill.note.dropped"))
            result = StatusValidator.validate(.object(object), now: preparedAt)
        }
        guard result.ok, let fields = result.fields else {
            fillNotes.append(T("fill.note.invalid"))
            return false
        }
        var next = StatusDraft(fields: fields)
        if droppedState { next.state = nil }
        if next.name.isEmpty { next.name = ComposerNameStore.name }
        setDraft(next, origin: .ai(source))
        return true
    }

    private func applyKeywords(_ text: String) {
        let k = KeywordExtractor.extract(text)
        var next = StatusDraft()
        next.state = k.state
        next.people = k.people
        next.injured = k.injured
        next.building = k.building
        next.needs = k.needs
        next.name = ComposerNameStore.name
        if k.isEmpty { fillNotes.append(T("fill.note.keywordsEmpty")) }
        setDraft(next, origin: .keywords)
    }

    /// Opens an empty review form (manual path, always available).
    func startManual() {
        var next = StatusDraft()
        next.name = ComposerNameStore.name
        fillNotes = []
        setDraft(next, origin: .manual)
    }

    private func setDraft(_ next: StatusDraft, origin: DraftOrigin) {
        draft = next
        self.origin = origin
        hasDraft = true
        fillGeneration += 1
        refreshTime()
    }

    func resetDraft() {
        draft = StatusDraft()
        hasDraft = false
        origin = nil
        fillNotes = []
        geohash = nil
        locationError = nil
        translation = nil
        translationNote = nil
    }

    private static func topLevelKey(_ field: String) -> String {
        String(field.prefix { $0 != "[" && $0 != "." })
    }

    // MARK: Location

    func addLocation() async {
        guard !locating else { return }
        locating = true
        locationError = nil
        defer { locating = false }
        do {
            let fix = try await location.requestFix()
            geohash = fix.geohash
            locationIsApproximate = fix.isApproximate
            refreshTime()
        } catch OneShotLocation.LocationError.denied {
            locationError = T("location.error.denied")
        } catch {
            locationError = T("location.error.failed")
        }
    }

    func removeLocation() {
        geohash = nil
        locationIsApproximate = false
        locationError = nil
    }

    // MARK: Encode + preview

    func refreshTime() { preparedAt = Date() }

    /// Fields ready for the encoder, or nil until a state is chosen.
    var fields: StatusFields? {
        guard let state = draft.state else { return nil }
        let folded = Fold.foldName(draft.name)
        return StatusFields(
            state: state,
            people: draft.people,
            injured: draft.injured,
            building: draft.building,
            needs: Need.canonical(draft.needs),
            geohash: geohash,
            t: CodecTime.isoMinute(from: preparedAt),
            name: folded.isEmpty ? nil : folded
        )
    }

    var encoded: Result<String, CodecError>? {
        fields.map { StatusEncoder.encode($0) }
    }

    var code: String? {
        if case let .success(code)? = encoded { return code }
        return nil
    }

    /// Human-readable line in the chosen language (folded to ASCII when the SMS is built).
    var humanLine: String? {
        guard let fields else { return nil }
        let details = Board.describe(fields, lang: lang)
        if let name = fields.name { return "\(name): \(details)" }
        return details
    }

    /// The translation for the current human line, if any.
    var activeTranslation: HumanTranslation? {
        guard let translation, translation.humanLine == humanLine else { return nil }
        return translation
    }

    /// `<code> <ASCII human line>[ / <ASCII translated line>]` within one GSM-7 SMS (160 septets).
    /// `|` costs 2 septets; the translated line is dropped (never truncated) when it does not fit.
    var smsBuilt: StatusSMS.Built? {
        guard let code, let humanLine else { return nil }
        return StatusSMS.build(code: code, humanLine: humanLine, translatedLine: activeTranslation?.text)
    }

    var smsBody: String? { smsBuilt?.body }

    var septets: Int { smsBody.map(GSM7.septets) ?? 0 }

    /// Ready state of the SMS, for VoiceOver announcements.
    enum SMSState: Equatable { case none, ready, shortened }

    var smsState: SMSState {
        guard let built = smsBuilt else { return .none }
        return built.humanTruncated ? .shortened : .ready
    }

    var translationIncluded: Bool { smsBuilt?.translationIncluded ?? false }

    // MARK: Translate the human line

    /// Translates the human line (never the code) into `translateTarget` through spec/prompts/translate.json
    /// (prefer in-cloud). Online only, gated by Remote Config `feature_translate`. The user reviews the result
    /// in the preview before the SMS composer opens.
    func translateHumanLine(online: Bool, enabled: Bool) async {
        guard enabled, let humanLine, let code = translateTarget, !translating else { return }
        guard online else {
            translationNote = T("translate.note.offline")
            return
        }
        let target = Translation.target(code: code)
        translating = true
        translationNote = nil
        translation = nil
        defer { translating = false }
        do {
            let template = try PromptProvider.shared.require(.translate)
            // The human line goes into a fenced DATA block; the status code is not sent.
            let rendered = try Prompts.render(template, vars: Translation.promptVars(text: humanLine, from: lang, to: target))
            let result = try await AIService.shared.generate(
                task: .translate, system: rendered.system, prompt: rendered.user, useSpecSchema: true
            )
            guard let parsed = Translation.parseOutput(result.text, original: humanLine) else {
                translationNote = T("translate.note.invalid")
                return
            }
            translation = HumanTranslation(text: parsed.text, humanLine: humanLine, target: target, source: result.source)
        } catch AIError.noModelAvailable {
            translationNote = T("translate.note.noAI")
        } catch {
            translationNote = T("translate.note.failed")
        }
    }

    func removeTranslation() {
        translation = nil
        translationNote = nil
    }

    /// Why the current translation is not in the SMS, if it is not.
    var translationDropNote: String? {
        guard activeTranslation != nil, let reason = smsBuilt?.dropReason else { return nil }
        return T("translate.drop.\(reason.rawValue)")
    }

    // MARK: Save for board

    /// Saves the prepared status as the user's own latest status (read by the Board feature).
    func saveForBoard() {
        guard let fields, let code else { return }
        let entry = Board.entry(from: fields, code: code, origin: .manual,
                                receivedAt: ISO8601DateFormatter().string(from: Date()))
        ComposerStatusStore.save(entry)
        lastSaved = entry
        storeNameIfNeeded()
    }

    private func storeNameIfNeeded() {
        guard rememberName else { return }
        let name = draft.name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { ComposerNameStore.name = name }
    }
}
