import Foundation
import IrisCore
import Observation

/// Announcement digest + translation (online features, prefer in-cloud).
///
/// Digest: the user pastes a long announcement -> spec/prompts/digest.json with the text in a fenced DATA
/// block -> IrisCore validates at most 3 lines and keeps only links that appear verbatim in the text.
/// Links are also extracted locally (no AI), so they show even offline.
/// Translate: the digest -> chosen language through spec/prompts/translate.json; status codes must survive.
@MainActor
@Observable
final class DigestModel {
    struct DigestResult: Equatable {
        let parsed: Digest.Parsed
        let source: AISource
        let input: String
        let lang: Lang
        var text: String { parsed.lines.map(\.text).joined(separator: "\n") }
        var links: [Digest.Link] { Digest.mergeLinks(parsed.links, Digest.extractLinks(input)) }
    }

    struct TranslationResult: Equatable {
        let text: String
        let source: AISource
        let target: Translation.TargetLanguage
        let missingCodes: [String]
    }

    enum Failure: Equatable {
        case noModel
        case invalidOutput
        case failed
        case offline
    }

    // Input
    var announcement = ""
    var source = ""
    var outLang: Lang

    // Digest
    private(set) var summarising = false
    private(set) var result: DigestResult?
    private(set) var failure: Failure?

    // Translation
    var targetCode: String
    private(set) var translating = false
    private(set) var translation: TranslationResult?
    private(set) var translateFailure: Failure?

    /// Injected for tests/previews; defaults to the shared hybrid service.
    private let generate: (AITask, String, String) async throws -> AIResult

    init(generate: ((AITask, String, String) async throws -> AIResult)? = nil) {
        let lang = Lang(rawValue: BundledResources.currentLanguage) ?? .en
        outLang = lang
        targetCode = lang == .tr ? "en" : "tr"
        self.generate = generate ?? { task, system, prompt in
            try await AIService.shared.generate(task: task, system: system, prompt: prompt, useSpecSchema: true)
        }
    }

    var localLinks: [Digest.Link] { Digest.extractLinks(announcement) }
    var isTooLong: Bool { announcement.count > Digest.maxAnnouncementChars }
    var canSummarise: Bool { !announcement.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !summarising }
    var target: Translation.TargetLanguage { Translation.target(code: targetCode) }

    // MARK: Digest

    func summarise(online: Bool) async {
        let input = announcement.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty, !summarising else { return }
        guard online else { failure = .offline; return }
        summarising = true
        failure = nil
        result = nil
        translation = nil
        translateFailure = nil
        defer { summarising = false }

        let text = String(input.prefix(Digest.maxAnnouncementChars))
        let lang = outLang
        do {
            let template = try Self.template(.digest)
            // The announcement is untrusted: Prompts.render puts it in a fenced DATA block.
            let rendered = try Prompts.render(template, vars: Digest.promptVars(announcement: text, source: source, lang: lang))
            let out = try await generate(.digest, rendered.system, rendered.user)
            guard let parsed = Digest.parseOutput(out.text, announcement: text) else {
                failure = .invalidOutput
                return
            }
            result = DigestResult(parsed: parsed, source: out.source, input: text, lang: lang)
        } catch {
            failure = Self.failure(for: error)
        }
    }

    // MARK: Translate

    func translate(online: Bool) async {
        guard let result, !translating else { return }
        guard online else { translateFailure = .offline; return }
        translating = true
        translateFailure = nil
        translation = nil
        defer { translating = false }

        let target = target
        let original = String(result.text.prefix(Translation.maxChars))
        do {
            let template = try Self.template(.translate)
            let rendered = try Prompts.render(template, vars: Translation.promptVars(text: original, from: result.lang, to: target))
            let out = try await generate(.translate, rendered.system, rendered.user)
            guard let parsed = Translation.parseOutput(out.text, original: original) else {
                translateFailure = .invalidOutput
                return
            }
            translation = TranslationResult(text: parsed.text, source: out.source, target: target, missingCodes: parsed.missingCodes)
        } catch {
            translateFailure = Self.failure(for: error)
        }
    }

    func clear() {
        announcement = ""
        source = ""
        result = nil
        failure = nil
        translation = nil
        translateFailure = nil
    }

    // MARK: Helpers

    static func template(_ task: AITask) throws -> PromptTemplate {
        // Remote Config `prompt_<id>` when newer and valid, else the bundled spec/prompts file.
        try PromptProvider.shared.require(task)
    }

    static func failure(for error: Error) -> Failure {
        if case AIError.noModelAvailable = error { return .noModel }
        return .failed
    }
}
