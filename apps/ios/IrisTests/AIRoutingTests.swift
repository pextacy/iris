import XCTest
import IrisCore
@testable import Iris

/// AI routing (PLAN.md section 2): task preference -> HybridInference.order, with stubbed availability.
/// Mirrors how AIService.generate turns a preference into the order of the hybrid session.
final class AIRoutingTests: XCTestCase {
    private func order(_ task: AITask, onDevice: Bool, cloud: Bool) -> [HybridInference.Side] {
        order(task.preference, onDevice: onDevice, cloud: cloud)
    }

    /// Same mapping as AIService.generate (also used with an explicit `preference:` override).
    private func order(_ pref: InferencePreference, onDevice: Bool, cloud: Bool) -> [HybridInference.Side] {
        HybridInference.order(
            preferOnDevice: pref == .preferOnDevice || pref == .onlyOnDevice,
            allowOnDevice: pref != .onlyInCloud,
            allowCloud: pref != .onlyOnDevice,
            onDeviceAvailable: onDevice,
            cloudAvailable: cloud
        )
    }

    func testTaskPreferences() {
        XCTAssertEqual(AITask.statusExtract.preference, .preferOnDevice)
        XCTAssertEqual(AITask.guideAnswer.preference, .preferOnDevice)
        XCTAssertEqual(AITask.triage.preference, .preferOnDevice)
        XCTAssertEqual(AITask.digest.preference, .preferInCloud)
        XCTAssertEqual(AITask.translate.preference, .preferInCloud)
        // The online "longer explanation" never prefers the on-device model.
        XCTAssertNotEqual(AITask.guideExplain.preference, .preferOnDevice)
        XCTAssertNotEqual(AITask.guideExplain.preference, .onlyOnDevice)
    }

    func testPreferOnDeviceOrder() {
        XCTAssertEqual(order(.statusExtract, onDevice: true, cloud: true), [.onDevice, .cloud])
        XCTAssertEqual(order(.statusExtract, onDevice: false, cloud: true), [.cloud])
        XCTAssertEqual(order(.statusExtract, onDevice: true, cloud: false), [.onDevice])
    }

    func testPreferInCloudOrder() {
        XCTAssertEqual(order(.digest, onDevice: true, cloud: true), [.cloud, .onDevice])
        XCTAssertEqual(order(.translate, onDevice: true, cloud: false), [.onDevice])
    }

    func testOnlyPreferencesNeverUseTheOtherSide() {
        XCTAssertEqual(order(.onlyInCloud, onDevice: true, cloud: true), [.cloud])
        XCTAssertEqual(order(.onlyInCloud, onDevice: true, cloud: false), [])
        XCTAssertEqual(order(.onlyOnDevice, onDevice: true, cloud: true), [.onDevice])
        XCTAssertEqual(order(.onlyOnDevice, onDevice: false, cloud: true), [])
    }

    func testGuideExplainGoesToCloudFirst() {
        XCTAssertEqual(order(.guideExplain, onDevice: true, cloud: true).first, .cloud)
    }

    func testNothingAvailableMeansDeterministicFallback() {
        for task in AITask.allCases {
            XCTAssertEqual(order(task, onDevice: false, cloud: false), [], "\(task)")
        }
    }

    func testOnDeviceBudgetStaysSmall() {
        for task in AITask.allCases where task.preference == .preferOnDevice {
            XCTAssertLessThanOrEqual(task.maxOutputTokens, 256, "\(task)")
        }
    }

    func testServedByCloudFromModelVersion() {
        XCTAssertTrue(HybridInference.servedByCloud(modelVersion: "gemini-2.5-flash", cloudModel: "gemini-2.5-flash",
                                                    cloudInSession: true, onDeviceInSession: true))
        XCTAssertFalse(HybridInference.servedByCloud(modelVersion: "", cloudModel: "gemini-2.5-flash",
                                                     cloudInSession: true, onDeviceInSession: true))
        XCTAssertTrue(HybridInference.servedByCloud(modelVersion: nil, cloudModel: "x",
                                                    cloudInSession: true, onDeviceInSession: false))
    }
}
