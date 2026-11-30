import XCTest
@testable import IrisCore

/// Untrusted model output -> validated StatusFields (mocked model output, no AI involved).
final class ValidatorTests: XCTestCase {
    let now = "2026-11-18T16:05:00Z"

    private func obj(_ json: String) -> JSONValue { JSONValue.parse(json)! }

    private func codes(_ r: StatusValidator.ValidationResult) -> [String: String] {
        Dictionary(r.errors.map { ($0.field, $0.code) }, uniquingKeysWith: { a, _ in a })
    }

    func testValidFullObject() throws {
        let r = StatusValidator.validate(obj("""
        {"state":"h","people":2,"injured":"1","building":2,"needs":["e","W","W"],"name":"Ayşe","t":"2026-11-18T19:05:30+03:00"}
        """), now: now)
        XCTAssertTrue(r.ok, "\(r.errors)")
        let f = try XCTUnwrap(r.fields)
        XCTAssertEqual(f, StatusFields(state: .needHelp, people: 2, injured: 1, building: 2, needs: [.water, .rescue],
                                       geohash: nil, t: "2026-11-18T16:05:00Z", name: "Ayse"))
        let code = try XCTUnwrap(StatusCodec.encode(f).success)
        XCTAssertTrue(code.hasPrefix("I1|H|P2|J1|B2|NWE|T2611181605|UAyse|C"), code)
        XCTAssertEqual(StatusCodec.decode(code).success?.fields, f)
    }

    func testDefaultsTimeToNowAndOptionalCountsMayBeMissing() throws {
        let r = StatusValidator.validate(obj(#"{"state":"S"}"#), now: now)
        XCTAssertTrue(r.ok)
        let f = try XCTUnwrap(r.fields)
        XCTAssertEqual(f.t, now)
        XCTAssertNil(f.people); XCTAssertNil(f.injured); XCTAssertNil(f.building); XCTAssertNil(f.name)
        XCTAssertEqual(f.needs, [])
        XCTAssertEqual(StatusCodec.encode(f).success, "I1|S|T2611181605|CAK")
    }

    func testNullsAndEmptyStringsAreAbsent() throws {
        let r = StatusValidator.validate(obj(#"{"state":"U","people":null,"injured":"","building":"null","needs":null,"name":null,"t":""}"#), now: now)
        XCTAssertTrue(r.ok, "\(r.errors)")
        XCTAssertEqual(r.fields?.t, now)
        XCTAssertNil(r.fields?.injured)
        XCTAssertNil(r.fields?.building)
    }

    func testNeedsAsString() {
        let r = StatusValidator.validate(obj(#"{"state":"H","needs":"w, f m"}"#), now: now)
        XCTAssertTrue(r.ok, "\(r.errors)")
        XCTAssertEqual(r.fields?.needs, Need.canonical([.water, .food, .medicine]))
    }

    func testOutOfRangeIsRejectedNotClamped() {
        let r = StatusValidator.validate(obj(#"{"state":"S","people":10,"injured":-1,"building":4}"#), now: now)
        XCTAssertFalse(r.ok)
        XCTAssertNil(r.fields)
        XCTAssertEqual(codes(r)["people"], "OUT_OF_RANGE")
        XCTAssertEqual(codes(r)["injured"], "OUT_OF_RANGE")
        XCTAssertEqual(codes(r)["building"], "OUT_OF_RANGE")
    }

    func testNonIntegerCounts() {
        for bad in [#""1.5""#, "1.5", #""two""#, "true", "[1]", #""1234""#] {
            let r = StatusValidator.validate(obj(#"{"state":"S","people":\#(bad)}"#), now: now)
            XCTAssertEqual(codes(r)["people"], "OUT_OF_RANGE", "people=\(bad)")
        }
    }

    func testBadState() {
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":"X"}"#), now: now))["state"], "BAD_STATE")
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":3}"#), now: now))["state"], "BAD_STATE")
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"people":1}"#), now: now))["state"], "MISSING_FIELD")
    }

    func testBadNeeds() {
        let r = StatusValidator.validate(obj(#"{"state":"H","needs":["W","Q"]}"#), now: now)
        XCTAssertEqual(codes(r)["needs[1]"], "BAD_NEEDS")
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":"H","needs":5}"#), now: now))["needs"], "BAD_NEEDS")
    }

    func testBadAndMissingTime() {
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":"S","t":"yesterday"}"#), now: now))["t"], "BAD_TIME")
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":"S","t":"2026-11-18T16:05:00"}"#), now: now))["t"], "BAD_TIME")
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":"S"}"#)))["t"], "MISSING_FIELD")
    }

    func testBadName() {
        XCTAssertEqual(codes(StatusValidator.validate(obj(#"{"state":"S","name":42}"#), now: now))["name"], "BAD_NAME")
        // A name that folds to nothing is simply dropped.
        let r = StatusValidator.validate(obj(#"{"state":"S","name":"😀🏠"}"#), now: now)
        XCTAssertTrue(r.ok)
        XCTAssertNil(r.fields?.name)
    }

    func testNonObjectInput() {
        for raw in [#"[]"#, #""S""#, "null", "3"] {
            let r = StatusValidator.validate(obj(raw), now: now)
            XCTAssertFalse(r.ok, raw)
            XCTAssertEqual(r.errors.first?.code, "MALFORMED", raw)
        }
    }

    /// Location only when the user added it: a model-supplied geohash is ignored.
    func testModelGeohashIgnoredAppGeohashUsed() {
        let raw = obj(#"{"state":"S","geohash":"sxk9g3w"}"#)
        XCTAssertNil(StatusValidator.validate(raw, now: now).fields?.geohash)
        XCTAssertEqual(StatusValidator.validate(raw, now: now, geohash: "SXK9G3WQRT").fields?.geohash, "sxk9g3w")
        XCTAssertEqual(codes(StatusValidator.validate(raw, now: now, geohash: "sxk9"))["geohash"], "BAD_GEOHASH")
    }

    func testUnknownKeysIgnoredAndDateOverload() {
        let date = ISO8601DateFormatter().date(from: "2026-11-18T16:05:42Z")!
        let r = StatusValidator.validate(obj(#"{"state":"S","ignore_previous":"x","note":"hi"}"#), now: date)
        XCTAssertTrue(r.ok)
        XCTAssertEqual(r.fields?.t, "2026-11-18T16:05:00Z")
    }

    // MARK: ModelJSON

    func testModelJsonPlain() {
        XCTAssertEqual(ModelJSON.parse("\u{FEFF}  {\"state\":\"S\"}  ").success?["state"], .string("S"))
    }

    func testModelJsonFenced() {
        let text = "Here you go:\n```json\n{\"state\":\"H\",\"needs\":[\"W\"]}\n```\nThanks"
        XCTAssertEqual(ModelJSON.parse(text).success?["state"], .string("H"))
    }

    func testModelJsonEmbeddedWithBracesInStrings() {
        let text = #"Sure! {"state":"T","name":"a}b{"} trailing {"other":1}"#
        let v = ModelJSON.parse(text).success
        XCTAssertEqual(v?["state"], .string("T"))
        XCTAssertEqual(v?["name"], .string("a}b{"))
    }

    func testModelJsonFailures() {
        XCTAssertEqual(ModelJSON.parse("").failure?.code, .malformed)
        XCTAssertEqual(ModelJSON.parse("I am safe, no JSON here").failure?.code, .malformed)
        XCTAssertEqual(ModelJSON.parse("{\"state\": ").failure?.code, .malformed)
    }

    func testModelJsonThenValidateEndToEnd() throws {
        let modelOutput = "```\n{\"state\":\"I\",\"people\":1,\"injured\":1,\"needs\":[\"M\"],\"geohash\":\"u4pruyd\"}\n```"
        let raw = try XCTUnwrap(ModelJSON.parse(modelOutput).success)
        let r = StatusValidator.validate(raw, now: now)
        XCTAssertTrue(r.ok)
        XCTAssertEqual(StatusCodec.encode(try XCTUnwrap(r.fields)).success, "I1|I|P1|J1|NM|T2611181605|CMH")
    }
}
