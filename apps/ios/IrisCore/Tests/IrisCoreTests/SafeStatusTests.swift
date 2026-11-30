import XCTest
@testable import IrisCore

/// Prepare mode "I'm safe" status (out-of-area contact) and the family-copy freshness used by plan sync.
final class SafeStatusTests: XCTestCase {
    // 2026-11-18T16:05:42Z
    let now = Date(timeIntervalSince1970: 1_795_017_942)

    func testBuildsDecodableSafeCodeWithTapTime() throws {
        let built = try SafeStatus.build(name: "Ayşe Yılmaz", people: 2, lang: .en, now: now).get()
        XCTAssertEqual(built.fields.state, .safe)
        XCTAssertEqual(built.fields.t, "2026-11-18T16:05:00Z")
        XCTAssertNil(built.fields.geohash)
        XCTAssertTrue(built.fields.needs.isEmpty)
        XCTAssertTrue(built.code.hasPrefix("I1|S|"))
        XCTAssertTrue(built.body.hasPrefix(built.code + " "))
        let decoded = try StatusDecoder.decode(built.code).get()
        XCTAssertEqual(decoded.fields.state, .safe)
        XCTAssertEqual(decoded.fields.people, 2)
        XCTAssertEqual(decoded.fields.name, built.fields.name)
        XCTAssertEqual(decoded.fields.t, "2026-11-18T16:05:00Z")
        XCTAssertNil(decoded.fields.geohash)
        // The body is found again by the board scanner (what the contact pastes).
        XCTAssertEqual(Board.scan([built.body]).entries.count, 1)
    }

    func testBodyIsAsciiAndFitsOneSms() throws {
        let built = try SafeStatus.build(name: "Çağrı Şükrü Öztürk", people: 9, lang: .tr, now: now).get()
        XCTAssertTrue(built.body.unicodeScalars.allSatisfy { $0.value >= 0x20 && $0.value <= 0x7E })
        XCTAssertLessThanOrEqual(StatusSMS.septets(built.body), SMSBody.budget)
        XCTAssertLessThanOrEqual(built.fields.name?.count ?? 0, 12)
    }

    func testHumanLineRestatesOnlyEncodedFields() {
        let f = SafeStatus.fields(name: "Ali", people: 0, now: now)
        XCTAssertEqual(SafeStatus.humanLine(f, lang: .en), "Ali: safe, alone")
        let g = SafeStatus.fields(name: "", people: nil, now: now)
        XCTAssertNil(g.name)
        XCTAssertEqual(SafeStatus.humanLine(g, lang: .tr), "güvende")
    }

    func testOutOfRangePeopleIsLeftOut() throws {
        XCTAssertNil(SafeStatus.fields(name: "Ali", people: 10, now: now).people)
        XCTAssertNil(SafeStatus.fields(name: "Ali", people: -1, now: now).people)
        let built = try SafeStatus.build(name: "Ali", people: 12, lang: .en, now: now).get()
        XCTAssertFalse(built.code.contains("|P"))
    }

    func testTimeFollowsTheTap() throws {
        let a = try SafeStatus.build(name: "Ali", people: nil, lang: .en, now: now).get()
        let b = try SafeStatus.build(name: "Ali", people: nil, lang: .en, now: now.addingTimeInterval(120)).get()
        XCTAssertEqual(b.fields.t, "2026-11-18T16:07:00Z")
        XCTAssertNotEqual(a.code, b.code)
    }

    func testSyncFreshness() {
        let older = "2026-11-18T10:00:00Z", newer = "2026-11-18T12:00:00Z"
        XCTAssertEqual(SyncFreshness.of(remoteT: newer, localT: older, remoteIsMine: false), .remoteNewer)
        XCTAssertEqual(SyncFreshness.of(remoteT: older, localT: newer, remoteIsMine: false), .remoteOlder)
        XCTAssertEqual(SyncFreshness.of(remoteT: older, localT: older, remoteIsMine: false), .remoteOlder)
        XCTAssertEqual(SyncFreshness.of(remoteT: older, localT: older, remoteIsMine: true), .mine)
        XCTAssertEqual(SyncFreshness.of(remoteT: older, localT: newer, remoteIsMine: true), .remoteOlder)
        XCTAssertEqual(SyncFreshness.of(remoteT: newer, localT: nil, remoteIsMine: false), .remoteNewer)
        XCTAssertEqual(SyncFreshness.of(remoteT: nil, localT: older, remoteIsMine: false), .remoteOlder)
        XCTAssertEqual(SyncFreshness.of(remoteT: "2026-11-18T12:00:00.500Z", localT: newer, remoteIsMine: false), .remoteNewer)
    }
}
