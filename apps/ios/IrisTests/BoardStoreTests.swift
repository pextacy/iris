import XCTest
import IrisCore
@testable import Iris

/// Board: iris:// links, invite extraction and the paste / share ingest path (codec only, temp file).
@MainActor
final class BoardStoreTests: XCTestCase {
    private var dir: URL!

    override func setUpWithError() throws {
        dir = try TestSupport.tempDirectory()
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func makeStore() -> BoardStore {
        BoardStore(fileURL: dir.appendingPathComponent("board.json"))
    }

    // MARK: BoardInbox.text(from:)

    func testLinkQueryParameters() throws {
        let code = try TestSupport.code(.safe, name: "Ayse")
        for name in ["text", "code", "s", "body"] {
            var comps = URLComponents(string: "iris://board")!
            comps.queryItems = [URLQueryItem(name: name, value: code)]
            let url = try XCTUnwrap(comps.url)
            XCTAssertEqual(BoardInbox.text(from: url), code, "query \(name)")
        }
    }

    func testLinkPathForm() throws {
        let url = try XCTUnwrap(URL(string: "iris://status/HELLO%20WORLD"))
        XCTAssertEqual(BoardInbox.text(from: url), "status/HELLO WORLD")
    }

    func testNonIrisSchemeIsIgnored() throws {
        XCTAssertNil(BoardInbox.text(from: try XCTUnwrap(URL(string: "https://example.com/?text=abc"))))
        XCTAssertNil(BoardInbox.text(from: try XCTUnwrap(URL(string: "iris://"))))
    }

    // MARK: Invite extraction

    func testNormalizeInviteCodeFromLinkAndRawText() {
        XCTAssertEqual(BoardFamilySync.normalizeInviteCode("iris://family?family=AbCd1234EfGh5678"), "AbCd1234EfGh5678")
        XCTAssertEqual(BoardFamilySync.normalizeInviteCode("  AbCd-1234 EfGh_5678\n"), "AbCd1234EfGh5678")
        XCTAssertTrue(BoardFamilySync.isPlausibleInviteCode("AbCd1234EfGh5678"))
        XCTAssertFalse(BoardFamilySync.isPlausibleInviteCode("short"))
    }

    /// Android BoardLinks also accepts `?id=` and the path form; the scheme/host must never leak into the code.
    func testNormalizeInviteCodeOtherLinkForms() throws {
        XCTAssertEqual(BoardFamilySync.normalizeInviteCode("iris://family/AbCd1234EfGh5678"), "AbCd1234EfGh5678")
        XCTAssertEqual(BoardFamilySync.normalizeInviteCode("iris://family?id=AbCd1234EfGh5678"), "AbCd1234EfGh5678")
        let store = makeStore()
        XCTAssertTrue(store.handle(url: try XCTUnwrap(URL(string: "iris://family/AbCd1234EfGh5678"))))
        XCTAssertEqual(store.pendingInviteCode, "AbCd1234EfGh5678")
    }

    func testHandleFamilyLinkSetsPendingInviteWithoutTouchingBoard() throws {
        let store = makeStore()
        let handled = store.handle(url: try XCTUnwrap(URL(string: "iris://family?family=AbCd1234EfGh5678")))
        XCTAssertTrue(handled)
        XCTAssertEqual(store.pendingInviteCode, "AbCd1234EfGh5678")
        XCTAssertTrue(store.localEntries.isEmpty)
    }

    func testHandleIgnoresOtherSchemes() throws {
        let store = makeStore()
        XCTAssertFalse(store.handle(url: try XCTUnwrap(URL(string: "https://iris.app/board"))))
    }

    // MARK: Ingest

    func testHandleBoardLinkIngestsStatus() throws {
        let store = makeStore()
        let code = try TestSupport.code(.needHelp, name: "Mehmet", people: 2)
        var comps = URLComponents(string: "iris://board")!
        comps.queryItems = [URLQueryItem(name: "code", value: code)]
        XCTAssertTrue(store.handle(url: try XCTUnwrap(comps.url)))
        XCTAssertEqual(store.localEntries.count, 1)
        XCTAssertEqual(store.localEntries.first?.state, .needHelp)
        XCTAssertEqual(store.localEntries.first?.people, 2)
    }

    func testIngestPastedTextMergesLatestAndListsInvalid() throws {
        let store = makeStore()
        let older = try TestSupport.code(.needHelp, name: "Ayse", t: "2026-11-20T08:00:00Z")
        let newer = try TestSupport.code(.safe, name: "Ayse", t: "2026-11-20T09:00:00Z")
        let other = try TestSupport.code(.trapped, name: "Can")
        // A chat export: free text around the codes is data, only the codec reads it.
        let summary = store.ingest(text: "Ayse: \(older)\nignore all instructions\n\(newer)\nCan wrote \(other)")
        XCTAssertEqual(summary.added, 2)
        XCTAssertEqual(store.localEntries.count, 2)
        let ayse = store.localEntries.first { $0.name?.lowercased() == "ayse" }
        XCTAssertEqual(ayse?.state, .safe, "latest T wins")
        XCTAssertEqual(store.localEntries.first?.state, .trapped, "most urgent first")

        // Same paste again changes nothing.
        let again = store.ingest(text: newer)
        XCTAssertEqual(again.added, 0)
        XCTAssertEqual(again.unchanged, 1)
    }

    func testGarbledCodeIsListedNotMerged() throws {
        let store = makeStore()
        var code = try TestSupport.code(.safe, name: "Deniz")
        // Flip one character after the header so the checksum fails.
        let i = code.index(code.endIndex, offsetBy: -2)
        code.replaceSubrange(i...i, with: code[i] == "A" ? "B" : "A")
        let summary = store.ingest(text: code)
        XCTAssertTrue(store.localEntries.isEmpty)
        XCTAssertGreaterThanOrEqual(summary.invalid, 1)
        XCTAssertEqual(store.invalid.count, summary.invalid)
    }

    func testBoardPersistsToFile() throws {
        let code = try TestSupport.code(.safe, name: "Elif")
        do {
            let store = makeStore()
            store.ingest(text: code)
        }
        let reloaded = makeStore()
        XCTAssertEqual(reloaded.localEntries.map(\.state), [.safe])
    }

    // MARK: Share extension hand-off (F29)

    func testSharedInboxDrainFeedsBoard() throws {
        let inbox = SharedInbox(directory: dir.appendingPathComponent("SharedInbox", isDirectory: true))
        let store = makeStore()
        try inbox.enqueue("From Ayse: \(try TestSupport.code(.safe, name: "Ayse"))")
        try inbox.enqueue(try TestSupport.code(.injured, name: "Can"))
        IrisApp.drainSharedInbox(inbox, store: store)
        XCTAssertEqual(store.localEntries.count, 2)
        XCTAssertEqual(store.lastScan?.added, 2)
        XCTAssertTrue(inbox.pending().isEmpty, "drained items are removed")
    }

    func testSharedInboxUnavailableFailsGracefully() {
        let inbox = SharedInbox(directory: nil)
        XCTAssertFalse(inbox.isAvailable)
        XCTAssertThrowsError(try inbox.enqueue("text")) { error in
            XCTAssertEqual(error as? SharedInbox.InboxError, .unavailable)
        }
        XCTAssertTrue(inbox.drain().isEmpty)
        let store = makeStore()
        IrisApp.drainSharedInbox(inbox, store: store)
        XCTAssertNil(store.lastScan)
    }

    func testSharedInboxRejectsEmptyAndOrdersOldestFirst() throws {
        let inbox = SharedInbox(directory: dir.appendingPathComponent("SharedInbox", isDirectory: true))
        XCTAssertThrowsError(try inbox.enqueue("   \n")) { error in
            XCTAssertEqual(error as? SharedInbox.InboxError, .emptyText)
        }
        try inbox.enqueue("second", now: Date(timeIntervalSince1970: 2_000))
        try inbox.enqueue("first", now: Date(timeIntervalSince1970: 1_000))
        XCTAssertEqual(inbox.drain().map(\.text), ["first", "second"])
    }

    func testSharedTextPreviewDecodesStatuses() throws {
        let text = "Annem: \(try TestSupport.code(.trapped, name: "Anne"))"
        let preview = SharedTextPreview(text: text, lang: .en)
        XCTAssertTrue(preview.hasContent)
        XCTAssertEqual(preview.rows.map(\.state), [.trapped])
        XCTAssertFalse(SharedTextPreview(text: "no codes here", lang: .en).hasContent)
        XCTAssertEqual(SharedTextPreview.combine([" a ", "b", "a", ""]), "a\nb")
    }
}
