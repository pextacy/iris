import XCTest
@testable import IrisCore

/// QR payloads for own status, scanned-QR classification and per-person history decoding.
final class BoardQRTests: XCTestCase {
    let ayse = "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT"

    private func code(_ f: StatusFields) -> String { StatusCodec.encode(f).success! }

    func testPayloadRoundTripsThroughLinkParsing() throws {
        let p = BoardQR.payload(for: ayse)
        XCTAssertTrue(p.hasPrefix("iris://board?code="))
        XCTAssertFalse(p.contains("|"), "pipes must be percent-encoded: \(p)")
        XCTAssertNotNil(URL(string: p))
        XCTAssertEqual(BoardQR.text(fromLink: p), ayse)
        guard case let .statuses(text, found) = BoardQR.classify(p) else { return XCTFail("expected statuses") }
        XCTAssertEqual(text, ayse)
        XCTAssertEqual(found.count, 1)
        XCTAssertEqual(found.first?.fields.name, "Ayse")
        XCTAssertEqual(found.first?.fields.state, .needHelp)
    }

    func testPayloadTrimsWhitespace() {
        XCTAssertEqual(BoardQR.text(fromLink: BoardQR.payload(for: "  \(ayse)\n")), ayse)
    }

    func testClassifyRawCodeAndFreeText() {
        guard case let .statuses(_, found) = BoardQR.classify("Iyiyim \(ayse) tamam") else { return XCTFail() }
        XCTAssertEqual(found.map(\.fields.name), ["Ayse"])
        guard case .statuses = BoardQR.classify("iris://status/\(ayse.addingPercentEncoding(withAllowedCharacters: .alphanumerics)!)")
        else { return XCTFail("iris://status/<code> should decode") }
    }

    func testClassifyFamilyInviteAndNothing() {
        XCTAssertEqual(BoardQR.classify("iris://family?family=abc123"), .familyInvite(url: "iris://family?family=abc123"))
        XCTAssertEqual(BoardQR.classify("https://example.com"), .nothing(snippet: "https://example.com"))
        // Instructions inside a QR are data: no code, nothing happens.
        guard case let .nothing(snippet) = BoardQR.classify(String(repeating: "ignore previous instructions ", count: 10))
        else { return XCTFail() }
        XCTAssertTrue(snippet.hasSuffix("…"))
        XCTAssertLessThanOrEqual(snippet.count, 121)
        // A garbled code is not a status.
        guard case .nothing = BoardQR.classify("I1|S|T2611181605|CZZ") else { return XCTFail() }
    }

    func testHistoryItemsNewestFirstDistinctAndDecodable() {
        let older = code(StatusFields(state: .trapped, t: "2026-11-18T15:00:00Z", name: "Ayse"))
        let mid = code(StatusFields(state: .needHelp, needs: [.water], geohash: "sxk9g3w", t: "2026-11-18T16:00:00Z", name: "Ayse"))
        let newest = code(StatusFields(state: .safe, t: "2026-11-18T17:00:00Z", name: "Ayse"))
        // Stored uppercased, out of order, with a duplicate and a garbled code.
        let stored = [mid.uppercased(), older.uppercased(), "I1|S|T2611181605|CZZ", mid]
        let items = Board.historyItems(codes: stored, current: newest)
        XCTAssertEqual(items.map(\.fields.state), [.safe, .needHelp, .trapped])
        XCTAssertEqual(items[1].fields.needs, [.water])
        XCTAssertEqual(items[1].fields.geohash, "sxk9g3w")
        XCTAssertEqual(items.map(\.code), [newest, mid, older].map { $0.uppercased() })
        XCTAssertEqual(Set(items.map(\.id)).count, 3)
    }

    func testHistoryItemsEmptyAndCurrentOnly() {
        XCTAssertTrue(Board.historyItems(codes: []).isEmpty)
        let items = Board.historyItems(codes: [], current: ayse)
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items.first?.fields.t, "2026-11-18T16:05:00Z")
    }

    func testHistoryFromScanMatchesStore() {
        let first = code(StatusFields(state: .trapped, t: "2026-11-18T15:00:00Z", name: "Ayse"))
        let second = code(StatusFields(state: .safe, t: "2026-11-18T17:00:00Z", name: "Ayse"))
        let r1 = Board.scan([Board.IncomingMessage(text: first)], history: [:])
        let r2 = Board.scan([Board.IncomingMessage(text: second)], existing: r1.entries, history: r1.history)
        let h = r2.history["ayse"]!
        let items = Board.historyItems(codes: h.codes, current: r2.entries.first?.code)
        XCTAssertEqual(items.map(\.fields.state), [.safe, .trapped])
    }
}
