import Foundation

/// Access to the shared offline data bundled from the repo root:
/// `guides/<lang>/pack.json` and `spec/...` (folder references in project.yml).
enum BundledResources {
    /// URL of a bundled file by repo-relative path, e.g. "guides/tr/pack.json" or "spec/remote-config.json".
    static func url(_ relativePath: String) -> URL? {
        guard let base = Bundle.main.resourceURL else { return nil }
        let url = base.appendingPathComponent(relativePath)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    static func data(_ relativePath: String) -> Data? {
        guard let url = url(relativePath) else { return nil }
        return try? Data(contentsOf: url)
    }

    static func jsonObject(_ relativePath: String) -> [String: Any]? {
        guard let data = data(relativePath) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    static func decode<T: Decodable>(_ type: T.Type, from relativePath: String) -> T? {
        guard let data = data(relativePath) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    /// Supported guide/UI languages.
    static let languages = ["tr", "en"]

    static func guidePackPath(lang: String) -> String { "guides/\(lang)/pack.json" }
    static func promptPath(id: String) -> String { "spec/prompts/\(id).json" }
    static let remoteConfigDefaultsPath = "spec/remote-config.json"
    static let codecSchemaPath = "spec/codec/schema.json"
    static let codecGoldenPath = "spec/codec/golden.json"

    /// Minimal guide pack header (version + sources) for Settings; feature code parses passages itself.
    struct GuidePackInfo: Decodable {
        struct Source: Decodable, Identifiable {
            let id: String
            let publisher: String
            let title: String
            let url: String
            let date: String
            let licence: String
        }
        let lang: String
        let version: String
        let sources: [Source]
    }

    static func guidePackInfo(lang: String) -> GuidePackInfo? {
        decode(GuidePackInfo.self, from: guidePackPath(lang: lang))
    }

    /// Current UI language among the supported ones ("tr" or "en").
    static var currentLanguage: String {
        let preferred = Bundle.main.preferredLocalizations.first ?? Locale.current.language.languageCode?.identifier ?? "en"
        return preferred.hasPrefix("tr") ? "tr" : "en"
    }
}
