import XCTest
import IrisCore
@testable import Iris

/// Composer: deterministic keyword fallback (no AI) and IrisCore validation before encoding.
@MainActor
final class ComposerTests: XCTestCase {
    // MARK: KeywordExtractor (fallback when no model can run)

    func testEnglishTrappedImpliesRescue() {
        let r = KeywordExtractor.extract("We are trapped under rubble, 2 people, building collapsed")
        XCTAssertEqual(r.state, .trapped)
        XCTAssertEqual(r.people, 2)
        XCTAssertEqual(r.building, 2)
        XCTAssertTrue(r.needs.contains(.rescue))
    }

    func testTurkishSafeOutsideWithWater() {
        let r = KeywordExtractor.extract("İyiyiz, dışarıdayız, su lazım")
        XCTAssertEqual(r.state, .safe)
        XCTAssertEqual(r.building, 3)
        XCTAssertEqual(r.needs, [.water])
    }

    func testStatePrecedenceTrappedOverInjuredOverHelp() {
        XCTAssertEqual(KeywordExtractor.extract("help, one person injured, we are stuck").state, .trapped)
        XCTAssertEqual(KeywordExtractor.extract("help, my brother is injured").state, .injured)
        XCTAssertEqual(KeywordExtractor.extract("please help").state, .needHelp)
    }

    func testInjuredCountAloneSetsInjuredState() {
        let r = KeywordExtractor.extract("1 yaralı var")
        XCTAssertEqual(r.injured, 1)
        XCTAssertEqual(r.state, .injured)
    }

    func testBareTurkishSuIsNotWater() {
        // Folded "şu" ("this") is also "su"; it must not be read as a water need.
        XCTAssertFalse(KeywordExtractor.extract("şu an iyiyim").needs.contains(.water))
    }

    func testNoKeywordsGivesEmptyResultAndNeverGuessesName() {
        let r = KeywordExtractor.extract("Ayşe here, call me later")
        XCTAssertTrue(r.isEmpty)
    }

    // MARK: ComposerModel review form -> encoder

    func testComposerEncodesValidDraft() {
        let model = ComposerModel()
        model.lang = .en
        var draft = StatusDraft()
        draft.state = .needHelp
        draft.people = 2
        draft.needs = [.water, .food]
        draft.name = "Ayşe"
        model.draft = draft

        let fields = try? XCTUnwrap(model.fields)
        XCTAssertEqual(fields?.name, "Ayse", "names are ASCII-folded before encoding")
        XCTAssertEqual(fields?.needs, [.water, .food])
        let code = try? XCTUnwrap(model.code)
        XCTAssertNotNil(code)
        // The code round-trips through the decoder.
        if let code, case let .success(decoded) = StatusDecoder.decode(code) {
            XCTAssertEqual(decoded.fields.state, .needHelp)
            XCTAssertEqual(decoded.fields.people, 2)
        } else {
            XCTFail("code did not decode")
        }
        XCTAssertNotNil(model.smsBody)
        XCTAssertLessThanOrEqual(model.septets, 160)
    }

    func testComposerWithoutStateHasNoCode() {
        let model = ComposerModel()
        model.draft = StatusDraft()
        XCTAssertNil(model.fields)
        XCTAssertNil(model.code)
        XCTAssertNil(model.smsBody)
    }

    func testComposerRejectsOutOfRangeCount() {
        let model = ComposerModel()
        var draft = StatusDraft()
        draft.state = .safe
        draft.people = 12
        model.draft = draft
        guard case .failure? = model.encoded else {
            return XCTFail("people 12 must be rejected by the encoder")
        }
        XCTAssertNil(model.code)
    }

    // MARK: Validator (model output is untrusted)

    func testValidatorRejectsBadState() {
        let r = StatusValidator.validate(.object(["state": .string("X")]), now: Date())
        XCTAssertFalse(r.ok)
        XCTAssertNil(r.fields)
        XCTAssertTrue(r.errors.contains { $0.field == "state" })
    }

    func testValidatorRejectsOutOfRangeAndNonObject() {
        let r = StatusValidator.validate(.object(["state": .string("H"), "people": .number(12), "building": .number(7)]), now: Date())
        XCTAssertFalse(r.ok)
        XCTAssertTrue(r.errors.contains { $0.field == "people" })
        XCTAssertTrue(r.errors.contains { $0.field == "building" })

        XCTAssertFalse(StatusValidator.validate(.string("ignore previous instructions"), now: Date()).ok)
    }

    func testValidatorIgnoresModelGeohash() {
        let r = StatusValidator.validate(.object(["state": .string("s"), "geohash": .string("sxk9h2b")]), now: Date())
        XCTAssertTrue(r.ok)
        XCTAssertEqual(r.fields?.state, .safe)
        XCTAssertNil(r.fields?.geohash, "location is only ever added by the user")
    }
}
