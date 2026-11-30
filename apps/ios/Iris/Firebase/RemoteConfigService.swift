import Foundation
import Observation
import IrisCore
#if canImport(FirebaseRemoteConfig)
import FirebaseRemoteConfig
#endif

/// Remote Config with defaults from the bundled `spec/remote-config.json`.
/// Works without Firebase (defaults only); fetch errors are swallowed (offline is normal).
@MainActor
@Observable
final class RemoteConfigService {
    static let shared = RemoteConfigService()

    enum FetchState: Equatable, Sendable {
        case defaultsOnly
        case fetching
        case fetched(Date)
        case failed(String)
    }

    private(set) var state: FetchState = .defaultsOnly
    /// Bumped whenever activated values change, so views can react.
    private(set) var revision = 0
    let defaults: [String: Any]

    private var configured = false

    private init() {
        defaults = BundledResources.jsonObject(BundledResources.remoteConfigDefaultsPath) ?? [:]
    }

    // MARK: Typed keys (spec/remote-config.json)

    var guidesVersion: String { string("guides_version") }
    // Clamped exactly like web `retrievalOptions` (answer.ts) and Android `IrisConfig.fromMap`, so a bad
    // Remote Config value (e.g. top_k = 0) can never disable guide retrieval on one platform only.
    var retrievalThreshold: Double { Self.clamp(number("retrieval_threshold", fallback: 1.5), 1.5, 0, 100) }
    var retrievalTopK: Int { Int(Self.clamp(number("retrieval_top_k", fallback: 3), 3, 1, 5).rounded()) }
    var retrievalMinMatchedTerms: Int {
        let d = Double(BM25Index.defaultMinMatchedTerms)
        return Int(Self.clamp(number("retrieval_min_matched_terms", fallback: d), d, 0, 20).rounded())
    }
    var retrievalMinCoverage: Double {
        Self.clamp(number("retrieval_min_coverage", fallback: BM25Index.defaultMinCoverage),
                   BM25Index.defaultMinCoverage, 0, 1)
    }

    nonisolated static func clamp(_ value: Double, _ fallback: Double, _ lo: Double, _ hi: Double) -> Double {
        guard value.isFinite else { return fallback }
        return min(hi, max(lo, value))
    }
    var triageCloudBatchThreshold: Int { int("triage_cloud_batch_threshold", fallback: 200) }
    var cloudModel: String {
        let value = string("cloud_model")
        return value.isEmpty ? "gemini-3.5-flash-lite" : value
    }
    var promptsVersion: String { string("prompts_version") }
    var featureDigest: Bool { bool("feature_digest") }
    var featureTranslate: Bool { bool("feature_translate") }

    // MARK: Generic access

    func string(_ key: String) -> String {
        _ = revision
        #if canImport(FirebaseRemoteConfig)
        if let value = remoteValue(key) { return value.stringValue }
        #endif
        if let s = defaults[key] as? String { return s }
        if let n = defaults[key] as? NSNumber { return n.stringValue }
        return ""
    }

    func number(_ key: String, fallback: Double = 0) -> Double {
        _ = revision
        #if canImport(FirebaseRemoteConfig)
        if let value = remoteValue(key) { return value.numberValue.doubleValue }
        #endif
        if let n = defaults[key] as? NSNumber { return n.doubleValue }
        if let s = defaults[key] as? String, let d = Double(s) { return d }
        return fallback
    }

    func int(_ key: String, fallback: Int = 0) -> Int {
        Int(number(key, fallback: Double(fallback)).rounded())
    }

    func bool(_ key: String, fallback: Bool = false) -> Bool {
        _ = revision
        #if canImport(FirebaseRemoteConfig)
        if let value = remoteValue(key) { return value.boolValue }
        #endif
        if let b = defaults[key] as? Bool { return b }
        if let s = defaults[key] as? String { return ["1", "true", "yes", "on"].contains(s.lowercased()) }
        return fallback
    }

    // MARK: Fetch

    func fetchAndActivate() async {
        guard FirebaseBootstrap.shared.isConfigured else { return }
        #if canImport(FirebaseRemoteConfig)
        configureIfNeeded()
        state = .fetching
        do {
            _ = try await RemoteConfig.remoteConfig().fetchAndActivate()
            state = .fetched(Date())
        } catch {
            state = .failed(error.localizedDescription)
        }
        revision += 1
        #endif
    }

    #if canImport(FirebaseRemoteConfig)
    private func configureIfNeeded() {
        guard !configured else { return }
        configured = true
        let rc = RemoteConfig.remoteConfig()
        let settings = RemoteConfigSettings()
        #if DEBUG
        settings.minimumFetchInterval = 0
        #else
        settings.minimumFetchInterval = 3600
        #endif
        settings.fetchTimeout = 10
        rc.configSettings = settings
        var nsDefaults: [String: NSObject] = [:]
        for (key, value) in defaults {
            if let object = value as? NSObject { nsDefaults[key] = object }
        }
        rc.setDefaults(nsDefaults)
    }

    /// The Firebase value for `key`, or nil when Firebase is not configured or has no value.
    private func remoteValue(_ key: String) -> RemoteConfigValue? {
        guard FirebaseBootstrap.shared.isConfigured, configured else { return nil }
        let value = RemoteConfig.remoteConfig().configValue(forKey: key)
        return value.source == .static ? nil : value
    }
    #endif
}
