import Foundation
import Observation
import IrisCore

/// Which prompt templates are in use, for Settings (mirrors apps/android `PromptsStatus`).
struct PromptsStatus: Equatable {
    /// Highest `version` among the bundled spec/prompts files read so far ("-" when none were read).
    let bundledVersion: String
    /// Remote Config `prompts_version`.
    let remoteVersion: String
    /// Prompt ids currently served from Remote Config (empty = all bundled).
    let remoteIds: Set<String>

    /// The version the app is actually using.
    var activeVersion: String { remoteIds.isEmpty ? bundledVersion : remoteVersion }
    var origin: PromptOrigin { remoteIds.isEmpty ? .bundled : .remote }
}

/// Prompt templates: Remote Config `prompt_<id>` when `prompts_version` is newer than the bundled template and the
/// remote JSON passes `IrisCore.PromptSelection` (same id and output_schema, DATA fence kept, no new placeholders);
/// otherwise the bundled `spec/prompts/<id>.json`. Works offline: Remote Config keeps its last activated values and
/// the bundled file is always there. Mirrors apps/android `PromptRepository`.
///
/// The output schema used for generation and validation is always the bundled one (`AISchema(promptId:)`); a
/// remote template is only accepted when its schema is identical.
@MainActor
@Observable
final class PromptProvider {
    static let shared = PromptProvider()
    static let keyPrefix = "prompt_"

    private(set) var remoteIds: Set<String> = []
    private(set) var bundledVersion: String?

    @ObservationIgnored private var bundledCache: [String: PromptTemplate] = [:]
    @ObservationIgnored private let remoteConfig: RemoteConfigService

    /// `nil` uses `RemoteConfigService.shared` (resolved here, on the main actor, not in a nonisolated default
    /// argument).
    init(remoteConfig: RemoteConfigService? = nil) {
        self.remoteConfig = remoteConfig ?? .shared
    }

    /// The template for `task`, or nil when even the bundled file is missing or unreadable.
    func template(_ task: AITask) -> PromptTemplate? { template(id: task.rawValue) }

    func template(id: String) -> PromptTemplate? {
        let bundled = bundledTemplate(id: id)
        let remoteText = remoteConfig.string(Self.keyPrefix + id)
        let selected = PromptSelection.select(
            id: id,
            remotePromptsVersion: remoteConfig.promptsVersion,
            remoteText: remoteText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : remoteText,
            bundled: bundled
        )
        record(id: id, origin: selected.origin, bundledVersion: bundled?.version)
        return selected.template
    }

    /// Like `template(_:)` but throws `AIError.noModelAvailable` when no template exists (callers then use their
    /// deterministic fallback, as before).
    func require(_ task: AITask) throws -> PromptTemplate {
        guard let t = template(task) else { throw AIError.noModelAvailable }
        return t
    }

    /// Checks every prompt once (Settings) and returns the status.
    @discardableResult
    func refreshStatus() -> PromptsStatus {
        for task in AITask.allCases { _ = template(task) }
        return status
    }

    var status: PromptsStatus {
        PromptsStatus(bundledVersion: bundledVersion ?? "-", remoteVersion: remoteConfig.promptsVersion, remoteIds: remoteIds)
    }

    // MARK: Private

    private func bundledTemplate(id: String) -> PromptTemplate? {
        if let t = bundledCache[id] { return t }
        guard let data = BundledResources.data(BundledResources.promptPath(id: id)),
              let t = try? PromptTemplate.decode(data) else { return nil }
        bundledCache[id] = t
        return t
    }

    private func record(id: String, origin: PromptOrigin, bundledVersion version: String?) {
        // Only write when something changes, so observing views are not invalidated on every read.
        if origin == .remote, !remoteIds.contains(id) { remoteIds.insert(id) }
        if origin == .bundled, remoteIds.contains(id) { remoteIds.remove(id) }
        if let version, bundledVersion.map({ PromptSelection.isNewer(version, than: $0) }) ?? true {
            bundledVersion = version
        }
    }
}
