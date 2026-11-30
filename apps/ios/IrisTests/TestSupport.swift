import Foundation
import XCTest
import IrisCore
@testable import Iris

/// Helpers shared by the app tests. Everything is offline: temp files, no network, no Firebase.
enum TestSupport {
    /// A fresh temp directory, removed by the caller's tearDown.
    static func tempDirectory(_ name: String = #function) throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("IrisTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// A valid status code for `name`, encoded with the deterministic IrisCore codec.
    static func code(_ state: StatusState, name: String, people: Int? = nil, needs: [Need] = [],
                     t: String = "2026-11-20T08:30:00Z") throws -> String {
        let fields = StatusFields(state: state, people: people, needs: needs, t: t, name: name)
        switch StatusEncoder.encode(fields) {
        case let .success(code): return code
        case let .failure(error): throw error
        }
    }
}
