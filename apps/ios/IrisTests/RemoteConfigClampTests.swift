import XCTest
@testable import Iris

/// Remote Config retrieval values are clamped like web `retrievalOptions` and Android `IrisConfig.fromMap`.
final class RemoteConfigClampTests: XCTestCase {
    func testClampBoundsAndNonFinite() {
        XCTAssertEqual(RemoteConfigService.clamp(0, 3, 1, 5), 1)
        XCTAssertEqual(RemoteConfigService.clamp(99, 3, 1, 5), 5)
        XCTAssertEqual(RemoteConfigService.clamp(-2, 1.5, 0, 100), 0)
        XCTAssertEqual(RemoteConfigService.clamp(.nan, 1.5, 0, 100), 1.5)
        XCTAssertEqual(RemoteConfigService.clamp(.infinity, 0.5, 0, 1), 0.5)
        XCTAssertEqual(RemoteConfigService.clamp(0.7, 0.5, 0, 1), 0.7)
    }

    @MainActor
    func testBundledDefaultsMatchSpec() {
        let rc = RemoteConfigService.shared
        XCTAssertEqual(rc.retrievalTopK, 3)
        XCTAssertEqual(rc.retrievalThreshold, 1.5)
        XCTAssertEqual(rc.retrievalMinMatchedTerms, 2)
        XCTAssertEqual(rc.retrievalMinCoverage, 0.5)
    }
}
