import Foundation
import XCTest
@testable import IrisCore

/// Shared fixtures: repo files are located relative to this source file, so tests need no bundle resources.
enum Fixtures {
    /// .../Iris (this file is apps/ios/IrisCore/Tests/IrisCoreTests/Fixtures.swift).
    static let repoRoot: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url
    }()

    static func url(_ relative: String) -> URL { repoRoot.appendingPathComponent(relative) }

    static func data(_ relative: String) throws -> Data { try Data(contentsOf: url(relative)) }

    static func json(_ relative: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: data(relative))
    }

    static let golden: JSONValue = {
        do { return try json("spec/codec/golden.json") } catch { fatalError("cannot load spec/codec/golden.json: \(error)") }
    }()

    static func pack(_ lang: Lang) throws -> GuidePack {
        try GuidePack.load(from: url("guides/\(lang.rawValue)/pack.json"))
    }

    static func prompt(_ id: String) throws -> PromptTemplate {
        try PromptTemplate.decode(data("spec/prompts/\(id).json"))
    }

    static func remoteConfig() throws -> JSONValue { try json("spec/remote-config.json") }

    /// Build StatusFields from a golden "fields" object.
    static func fields(_ v: JSONValue) -> StatusFields? {
        guard let s = v["state"]?.stringValue, let state = StatusState(rawValue: s), let t = v["t"]?.stringValue else { return nil }
        func int(_ k: String) -> Int? { v[k]?.numberValue.map { Int($0) } }
        let needs = (v["needs"]?.arrayValue ?? []).compactMap { $0.stringValue.flatMap(Need.init(rawValue:)) }
        return StatusFields(state: state, people: int("people"), injured: int("injured"), building: int("building"),
                            needs: needs, geohash: v["geohash"]?.stringValue, t: t, name: v["name"]?.stringValue)
    }
}

extension Result {
    var success: Success? { if case let .success(s) = self { return s }; return nil }
    var failure: Failure? { if case let .failure(f) = self { return f }; return nil }
}
