import XCTest
@testable import Iris

/// Every strings table ships the same keys in en and tr, and keys looked up by the plan sync UI exist
/// (a missing key renders as the raw key, e.g. "sync.remote.keep").
final class LocalizationTests: XCTestCase {
    private static let tables = ["Localizable", "FeatureBoard", "FeatureComposer", "FeatureDigest", "FeatureGuide", "FeaturePrepare"]

    private func strings(_ table: String, _ lang: String) throws -> [String: String] {
        let path = try XCTUnwrap(Bundle.main.path(forResource: table, ofType: "strings", inDirectory: nil, forLocalization: lang),
                                 "\(lang).lproj/\(table).strings is not bundled")
        return try XCTUnwrap(NSDictionary(contentsOfFile: path) as? [String: String])
    }

    func testEnglishAndTurkishTablesHaveTheSameKeys() throws {
        for table in Self.tables {
            let en = Set(try strings(table, "en").keys)
            let tr = Set(try strings(table, "tr").keys)
            XCTAssertEqual(en.subtracting(tr), [], "\(table): missing in tr")
            XCTAssertEqual(tr.subtracting(en), [], "\(table): missing in en")
        }
    }

    func testPlanSyncKeysExist() throws {
        let keys = [
            "sync.family.joined", "sync.family.other", "sync.family.use", "sync.family.none", "sync.manual",
            "sync.result.kept", "sync.remote.title", "sync.remote.notSet", "sync.remote.mine", "sync.remote.newer",
            "sync.remote.older", "sync.remote.adopt", "sync.remote.keep",
        ]
        for lang in ["en", "tr"] {
            let table = try strings("FeaturePrepare", lang)
            for key in keys { XCTAssertNotNil(table[key], "\(lang): \(key)") }
        }
    }
}
