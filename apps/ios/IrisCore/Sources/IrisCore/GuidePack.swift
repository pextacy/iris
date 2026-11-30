import Foundation

/// Supported guide / UI languages.
public enum Lang: String, Codable, CaseIterable, Sendable {
    case tr
    case en
}

/// A cited public document (spec/guides/pack.schema.json). No affiliation is implied.
public struct GuideSource: Codable, Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let publisher: String
    public let title: String
    public let url: String
    /// Publication or retrieval date, ISO `YYYY-MM-DD`.
    public let date: String
    public let licence: String

    public init(id: String, publisher: String, title: String, url: String, date: String, licence: String) {
        self.id = id
        self.publisher = publisher
        self.title = title
        self.url = url
        self.date = date
        self.licence = licence
    }
}

/// One guide passage (<= 600 chars), quoted verbatim.
public struct Passage: Codable, Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let sourceId: String
    public let section: String
    public let text: String

    public init(id: String, sourceId: String, section: String, text: String) {
        self.id = id
        self.sourceId = sourceId
        self.section = section
        self.text = text
    }
}

/// guides/<lang>/pack.json
public struct GuidePack: Codable, Equatable, Sendable {
    public let lang: Lang
    public let version: String
    public let sources: [GuideSource]
    public let passages: [Passage]

    public init(lang: Lang, version: String, sources: [GuideSource], passages: [Passage]) {
        self.lang = lang
        self.version = version
        self.sources = sources
        self.passages = passages
    }

    public func source(for passage: Passage) -> GuideSource? {
        sources.first { $0.id == passage.sourceId }
    }

    public static func decode(_ data: Data) throws -> GuidePack {
        try JSONDecoder().decode(GuidePack.self, from: data)
    }

    public static func load(from url: URL) throws -> GuidePack {
        try decode(Data(contentsOf: url))
    }

    /// Load `pack.json` for `lang` from a bundle. Looks for `<lang>/pack.json` (folder reference),
    /// then `pack-<lang>.json` / `pack_<lang>.json`, then any `pack.json` whose `lang` matches.
    public static func load(lang: Lang, bundle: Bundle = .main) -> GuidePack? {
        var candidates: [URL] = []
        if let u = bundle.url(forResource: "pack", withExtension: "json", subdirectory: lang.rawValue) { candidates.append(u) }
        if let u = bundle.url(forResource: "guides/\(lang.rawValue)/pack", withExtension: "json") { candidates.append(u) }
        for name in ["pack-\(lang.rawValue)", "pack_\(lang.rawValue)"] {
            if let u = bundle.url(forResource: name, withExtension: "json") { candidates.append(u) }
        }
        candidates.append(contentsOf: bundle.urls(forResourcesWithExtension: "json", subdirectory: nil) ?? [])
        for url in candidates {
            if let pack = try? load(from: url), pack.lang == lang { return pack }
        }
        return nil
    }

    /// Structural problems (pack.schema.json rules that Codable does not enforce). Empty when valid.
    public func problems() -> [String] {
        var out: [String] = []
        if version.isEmpty { out.append("version is empty") }
        if sources.isEmpty { out.append("no sources") }
        if passages.isEmpty { out.append("no passages") }
        let sourceIds = Set(sources.map(\.id))
        var seen = Set<String>()
        for p in passages {
            if !seen.insert(p.id).inserted { out.append("duplicate passage id \(p.id)") }
            if !sourceIds.contains(p.sourceId) { out.append("passage \(p.id) references unknown source \(p.sourceId)") }
            if p.text.count > 600 { out.append("passage \(p.id) longer than 600 chars") }
        }
        return out
    }
}
