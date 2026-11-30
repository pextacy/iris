import Foundation
import Observation
import IrisCore

/// Outcome of one guide question. Every outcome is built only from stored passages or the fixed
/// NOT_IN_GUIDE text; the model never answers from its own knowledge.
struct GuideOutcome: Equatable {
    enum Kind: Equatable {
        /// The question asks for a diagnosis, medicine or dose: "call 112", never an AI answer. `hits` are the
        /// guide's own passages offered for reading only.
        case medical
        /// Retrieval found nothing above the threshold: "not in the guide, call 112".
        case notInGuide
        /// Passages were found but the model said they don't answer the question.
        case modelNotInGuide(AISource)
        /// Model answer passed the quote guard.
        case answer(segments: [QuoteSegment], cited: [String], source: AISource)
        /// Deterministic fallback: the retrieved passages are shown as the answer.
        case passagesOnly(PassagesReason)
    }

    enum PassagesReason: Equatable {
        /// No on-device model and no cloud.
        case noAI
        /// The model answer did not contain an exact quote of a retrieved passage.
        case unverified(AISource)
        /// The model output did not match the guide_answer schema.
        case invalidOutput(AISource)
        /// The model call failed (on-device and cloud).
        case failed
    }

    let question: String
    let lang: Lang
    let hits: [RetrievalHit]
    let kind: Kind
}

/// Online "longer explanation" (guide_explain, prefer in cloud) for an answered question. Built only from the same
/// retrieved passages and accepted only through IrisCore `ExplainGuard`; otherwise the passages stay the answer.
enum GuideExplainPhase: Equatable {
    case idle
    case generating
    /// Passed `ExplainGuard`: `segments` mark the verbatim passage quotes, `quotedIds` the passages it quotes.
    case answered(segments: [QuoteSegment], quotedIds: [String], source: AISource)
    /// Refused or failed: the retrieved passages are shown instead.
    case fallback(GuideExplainFallback, AISource?)
}

enum GuideExplainFallback: Equatable {
    case notInGuide
    case invalidOutput
    case notQuoted
    /// No template, no model, or the call failed.
    case failed

    init(_ rejection: ExplainRejection) {
        switch rejection {
        case .notInGuide: self = .notInGuide
        case .invalidOutput: self = .invalidOutput
        case .notQuoted: self = .notQuoted
        }
    }
}

/// Guide Q&A: bundled packs, BM25 retrieval (IrisCore), guide_answer via hybrid AI, answer guard.
@MainActor
@Observable
final class GuideModel {
    nonisolated static let table = "FeatureGuide"
    static let langKey = "iris.guide.lang"

    enum Phase: Equatable {
        case idle
        /// Passages found; the model is writing an answer. Passages are already shown.
        case generating(question: String, hits: [RetrievalHit])
        case done(GuideOutcome)
    }

    var lang: Lang {
        didSet {
            guard oldValue != lang else { return }
            UserDefaults.standard.set(lang.rawValue, forKey: Self.langKey)
            reset()
        }
    }

    var question = ""
    private(set) var phase: Phase = .idle
    /// "Longer explanation" for the outcome in `phase` (reset with every new question).
    private(set) var explain: GuideExplainPhase = .idle

    @ObservationIgnored private var packs: [Lang: GuidePack] = [:]
    @ObservationIgnored private var indexes: [Lang: BM25Index] = [:]
    @ObservationIgnored private var missing: Set<Lang> = []
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var token = 0
    @ObservationIgnored private var explainTask: Task<Void, Never>?

    init() {
        let stored = UserDefaults.standard.string(forKey: Self.langKey)
        lang = Lang(rawValue: stored ?? BundledResources.currentLanguage) ?? .en
    }

    // MARK: Packs

    var pack: GuidePack? { pack(for: lang) }

    func pack(for lang: Lang) -> GuidePack? {
        if let p = packs[lang] { return p }
        if missing.contains(lang) { return nil }
        var loaded: GuidePack?
        if let data = BundledResources.data(BundledResources.guidePackPath(lang: lang.rawValue)) {
            loaded = try? GuidePack.decode(data)
        }
        if loaded == nil { loaded = GuidePack.load(lang: lang) }
        guard let pack = loaded else {
            missing.insert(lang)
            return nil
        }
        packs[lang] = pack
        return pack
    }

    private func index(for lang: Lang) -> BM25Index? {
        if let i = indexes[lang] { return i }
        guard let pack = pack(for: lang) else { return nil }
        let i = BM25Index(pack: pack)
        indexes[lang] = i
        return i
    }

    /// Sections in pack order, each with its passages.
    var sections: [(name: String, passages: [Passage])] {
        guard let pack else { return [] }
        var order: [String] = []
        var bySection: [String: [Passage]] = [:]
        for p in pack.passages {
            if bySection[p.section] == nil { order.append(p.section) }
            bySection[p.section, default: []].append(p)
        }
        return order.map { ($0, bySection[$0]!) }
    }

    func source(for passage: Passage) -> GuideSource? {
        pack(for: lang)?.source(for: passage) ?? packs.values.lazy.compactMap { $0.source(for: passage) }.first
    }

    /// Example questions in the guide's language (they are guide content, not UI copy).
    var examples: [String] {
        switch lang {
        case .tr: return ["Gaz kokusu var, ne yapmalıyım?", "Enkaz altında kaldım", "Deprem çantasına ne koymalıyım?", "Artçı depremler"]
        case .en: return ["I smell gas, what should I do?", "I am trapped under debris", "What goes in an emergency kit?", "What do I do during an earthquake?"]
        }
    }

    var isBusy: Bool {
        if case .generating = phase { return true }
        return false
    }

    // MARK: Ask

    func reset() {
        task?.cancel()
        task = nil
        explainTask?.cancel()
        explainTask = nil
        token += 1
        phase = .idle
        explain = .idle
    }

    // MARK: Guides version (Remote Config guides_version vs the bundled pack)

    /// Non-blocking: when it differs, answers still quote the bundled pack with its own source and date.
    var guidesVersionStatus: GuidesVersionStatus {
        GuidesVersionCheck.compare(bundled: pack?.version, remote: RemoteConfigService.shared.guidesVersion)
    }

    // MARK: Longer explanation (online only)

    /// True when the "Longer explanation" action may be offered: passages were found and answered (or shown as
    /// passages) for a non-medical question, the device is online with cloud available, and no explanation is
    /// running or accepted yet. Never for medical or out-of-guide outcomes.
    static func canExplain(phase: Phase, explain: GuideExplainPhase, online: Bool, cloudAvailable: Bool) -> Bool {
        guard online, cloudAvailable, case let .done(outcome) = phase, !outcome.hits.isEmpty else { return false }
        if MedicalRouting.routesTo112(outcome.question) { return false }
        switch outcome.kind {
        case .answer, .passagesOnly: break
        case .medical, .notInGuide, .modelNotInGuide: return false
        }
        switch explain {
        case .idle, .fallback: return true
        case .generating, .answered: return false
        }
    }

    var canExplain: Bool {
        let ai = AIService.shared
        return Self.canExplain(phase: phase, explain: explain, online: NetworkMonitor.shared.isOnline, cloudAvailable: ai.cloud.isAvailable)
    }

    /// Asks guide_explain (prefer in cloud) for up to 8 sentences copied from the SAME retrieved passages, fenced
    /// as DATA. The reply goes through `ExplainGuard`; if it fails, the passages are shown instead.
    func requestExplanation() {
        AIService.shared.refreshAvailability()
        guard canExplain, case let .done(outcome) = phase else { return }
        explainTask?.cancel()
        let myToken = token
        explain = .generating
        explainTask = Task { [weak self] in
            let result = await Self.explanation(question: outcome.question, lang: outcome.lang, hits: outcome.hits)
            guard let self, !Task.isCancelled, self.token == myToken else { return }
            self.explain = result
        }
    }

    private static func explanation(question: String, lang: Lang, hits: [RetrievalHit]) async -> GuideExplainPhase {
        // Defence in depth: never hand a diagnosis question to the model.
        if MedicalRouting.routesTo112(question) || hits.isEmpty { return .fallback(.notInGuide, nil) }
        guard let template = PromptProvider.shared.template(.guideExplain) else { return .fallback(.failed, nil) }
        let result: AIResult
        do {
            // Only the question and the retrieved passages are sent, both inside fenced DATA blocks.
            let rendered = try Prompts.render(template, vars: [
                "lang": lang.rawValue,
                "not_in_guide": AnswerGuard.notInGuideText(lang),
                "question": question,
                "passages": Prompts.formatPassages(hits.map(\.passage)),
            ])
            result = try await AIService.shared.generate(
                task: .guideExplain,
                system: rendered.system,
                prompt: rendered.user,
                schema: AISchema(promptId: AITask.guideExplain.rawValue),
                preference: .preferInCloud
            )
        } catch {
            return .fallback(.failed, nil)
        }
        switch ExplainGuard.check(raw: result.text, hits: hits) {
        case let .accepted(text, quotedIds):
            let segments = QuoteHighlighter.segments(answer: text, passages: hits.map(\.passage))
            return .answered(segments: segments, quotedIds: quotedIds, source: result.source)
        case let .rejected(reason):
            return .fallback(GuideExplainFallback(reason), result.source)
        }
    }

    func ask(_ text: String? = nil) {
        if let text { question = text }
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        reset()
        let myToken = token
        let lang = self.lang
        let rc = RemoteConfigService.shared
        let threshold = rc.retrievalThreshold
        let effectiveThreshold = threshold.isFinite && threshold > 0 ? threshold : BM25Index.defaultThreshold

        // Medical-diagnosis questions are routed to 112 before retrieval and before any model call (same rule
        // as web `retrieve`). The guide's own passages are offered for reading, never an AI answer.
        if MedicalRouting.routesTo112(q) {
            let hits = index(for: lang)?.search(
                q, topK: rc.retrievalTopK, threshold: effectiveThreshold,
                minMatchedTerms: rc.retrievalMinMatchedTerms, minCoverage: rc.retrievalMinCoverage
            ) ?? []
            phase = .done(GuideOutcome(question: q, lang: lang, hits: hits, kind: .medical))
            return
        }

        guard let index = index(for: lang) else {
            phase = .done(GuideOutcome(question: q, lang: lang, hits: [], kind: .notInGuide))
            return
        }
        let hits = index.search(
            q, topK: rc.retrievalTopK, threshold: effectiveThreshold,
            minMatchedTerms: rc.retrievalMinMatchedTerms, minCoverage: rc.retrievalMinCoverage
        )
        if hits.isEmpty {
            phase = .done(GuideOutcome(question: q, lang: lang, hits: [], kind: .notInGuide))
            return
        }

        let ai = AIService.shared
        ai.refreshAvailability()
        guard ai.isAnyAvailable else {
            phase = .done(GuideOutcome(question: q, lang: lang, hits: hits, kind: .passagesOnly(.noAI)))
            return
        }

        phase = .generating(question: q, hits: hits)
        task = Task { [weak self] in
            let kind = await Self.answer(question: q, lang: lang, hits: hits)
            guard let self, !Task.isCancelled, self.token == myToken else { return }
            self.phase = .done(GuideOutcome(question: q, lang: lang, hits: hits, kind: kind))
        }
    }

    /// guide_answer prefer on-device, then schema check, then the quote guard.
    private static func answer(question: String, lang: Lang, hits: [RetrievalHit]) async -> GuideOutcome.Kind {
        // Defence in depth: never hand a diagnosis question to the model, whatever the caller did.
        if MedicalRouting.routesTo112(question) { return .medical }
        let notInGuide = AnswerGuard.notInGuideText(lang)
        let result: AIResult
        do {
            // Remote Config `prompt_guide_answer` when newer and valid, else the bundled spec/prompts file.
            guard let template = PromptProvider.shared.template(.guideAnswer) else {
                return .passagesOnly(.failed)
            }
            // Question and passages are data: Prompts.render puts them in fenced DATA blocks.
            let rendered = try Prompts.render(template, vars: [
                "lang": lang.rawValue,
                "not_in_guide": notInGuide,
                "question": question,
                "passages": Prompts.formatPassages(hits.map(\.passage)),
            ])
            result = try await AIService.shared.generate(
                task: .guideAnswer,
                system: rendered.system,
                prompt: rendered.user,
                schema: AISchema(promptId: AITask.guideAnswer.rawValue)
            )
        } catch AIError.noModelAvailable {
            return .passagesOnly(.noAI)
        } catch {
            return .passagesOnly(.failed)
        }

        guard let parsed = parseOutput(result.text) else {
            return .passagesOnly(.invalidOutput(result.source))
        }
        if !parsed.inGuide || AnswerGuard.isNotInGuide(parsed.answer) {
            return .modelNotInGuide(result.source)
        }
        let check = AnswerGuard.check(answer: parsed.answer, hits: hits)
        guard let verified = check.answer, check.quoted else {
            return .passagesOnly(.unverified(result.source))
        }

        let passages = hits.map(\.passage)
        let segments = QuoteHighlighter.segments(answer: verified, passages: passages)
        // Same rule as the web desk: most of the answer must be verbatim guide text, so one short real quote
        // next to invented sentences is refused and the passages are shown instead.
        guard QuoteHighlighter.coverage(segments) >= QuoteHighlighter.minCoverage else {
            return .passagesOnly(.unverified(result.source))
        }
        let hitIds = passages.map(\.id)
        // Cite the ids the model listed (only real hits), plus any passage actually quoted.
        var cited = parsed.passageIds.filter { hitIds.contains($0) }
        for id in segments.compactMap(\.passageId) where !cited.contains(id) { cited.append(id) }
        if cited.isEmpty { cited = hitIds }
        return .answer(segments: segments, cited: hitIds.filter { cited.contains($0) }, source: result.source)
    }

    struct ParsedOutput {
        let answer: String
        let passageIds: [String]
        let inGuide: Bool
    }

    /// Strict check against the guide_answer output_schema.
    static func parseOutput(_ text: String) -> ParsedOutput? {
        guard case let .success(json) = ModelJSON.parse(text),
              let object = json.objectValue,
              let answer = object["answer"]?.stringValue,
              let inGuide = object["in_guide"]?.boolValue,
              let ids = object["passage_ids"]?.arrayValue
        else { return nil }
        let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 1200, ids.count <= 3 else { return nil }
        let passageIds = ids.compactMap(\.stringValue)
        guard passageIds.count == ids.count else { return nil }
        return ParsedOutput(answer: trimmed, passageIds: passageIds, inGuide: inGuide)
    }
}
