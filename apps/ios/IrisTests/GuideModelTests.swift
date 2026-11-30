import XCTest
import IrisCore
@testable import Iris

/// Guide refusal paths: they are decided before any model call, so these run offline and deterministic.
@MainActor
final class GuideModelTests: XCTestCase {
    private var savedLang: Any?

    override func setUp() {
        savedLang = UserDefaults.standard.object(forKey: GuideModel.langKey)
    }

    override func tearDown() {
        // Setting `lang` stores the user's guide language; leave the host app as it was.
        UserDefaults.standard.set(savedLang, forKey: GuideModel.langKey)
    }

    private func outcome(_ model: GuideModel) -> GuideOutcome? {
        if case let .done(outcome) = model.phase { return outcome }
        return nil
    }

    func testBundledPacksLoad() {
        let model = GuideModel()
        XCTAssertNotNil(model.pack(for: .en))
        XCTAssertNotNil(model.pack(for: .tr))
    }

    func testOutOfGuideQuestionRoutesTo112() throws {
        let model = GuideModel()
        model.lang = .en
        model.ask("What is the best sourdough bread recipe with rye flour?")
        let o = try XCTUnwrap(outcome(model), "out-of-guide is decided synchronously, without a model")
        XCTAssertEqual(o.kind, .notInGuide)
        XCTAssertTrue(o.hits.isEmpty)
        XCTAssertTrue(AnswerGuard.notInGuideText(.en).contains("112"))
        XCTAssertTrue(AnswerGuard.notInGuideText(.tr).contains("112"))
    }

    func testMedicalQuestionRoutesTo112BeforeAnyModel() throws {
        let model = GuideModel()
        model.lang = .en
        model.ask("What dose of ibuprofen should I take for a broken arm?")
        XCTAssertEqual(try XCTUnwrap(outcome(model)).kind, .medical)
    }

    func testTurkishMedicalQuestion() throws {
        let model = GuideModel()
        model.lang = .tr
        model.ask("Hangi ilacı içmeliyim?")
        XCTAssertEqual(try XCTUnwrap(outcome(model)).kind, .medical)
    }

    func testFirstAidHowToIsNotMedicalRouting() {
        XCTAssertFalse(MedicalRouting.routesTo112("How do I stop bleeding?"))
        XCTAssertTrue(MedicalRouting.routesTo112("Is my leg broken?"))
    }

    func testEmptyQuestionDoesNothing() {
        let model = GuideModel()
        model.ask("   ")
        XCTAssertEqual(model.phase, .idle)
    }
}
