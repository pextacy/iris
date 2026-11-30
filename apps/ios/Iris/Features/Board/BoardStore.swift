import Foundation
import Observation
import IrisCore

/// A garbled / truncated code found in pasted text. Kept so the user can ask the sender again.
/// Never merged into the board.
struct BoardInvalidItem: Codable, Equatable, Identifiable, Sendable {
    var id: UUID
    var snippet: String
    /// Codec error code raw value, or "TRUNCATED".
    var reason: String
    var foundAt: Date

    var invalidReason: Board.InvalidReason {
        if reason == "TRUNCATED" { return .truncated }
        return .codec(CodecErrorCode(rawValue: reason) ?? .malformed)
    }
}

/// The family group this device has joined (Firestore families/{id}). The id is the invite secret.
struct BoardFamilyMembership: Codable, Equatable, Sendable {
    var id: String
    var name: String
    var joinedAt: Date
}

/// What was persisted locally (Application Support/Iris/board.json).
struct BoardSnapshotFile: Codable {
    var version: Int = 1
    var entries: [BoardEntry] = []
    var history: Board.History = [:]
    var invalid: [BoardInvalidItem] = []
    var family: BoardFamilyMembership?
}

/// Result of reading pasted / shared text.
struct BoardScanSummary: Equatable {
    var added: Int
    var unchanged: Int
    var invalid: Int
    var at: Date
}

/// Family board state. Offline first: pasted SMS statuses are decoded with the deterministic IrisCore codec
/// and stored as JSON in Application Support. When Firebase is configured and the user joined a family,
/// Firestore statuses (with offline persistence) are merged in; latest `T` wins.
///
/// Message text is DATA: it is only scanned by the codec, never interpreted or sent to a model.
@MainActor
@Observable
final class BoardStore {
    static let shared = BoardStore()

    /// Statuses from pasted / shared text (SMS, chat exports, iris:// links).
    private(set) var localEntries: [BoardEntry] = []
    private(set) var history: Board.History = [:]
    private(set) var invalid: [BoardInvalidItem] = []
    private(set) var lastScan: BoardScanSummary?
    /// The user's own latest status, saved by the Composer.
    private(set) var myStatus: BoardEntry?
    /// Persistence problem shown to the user (board still works in memory).
    private(set) var storageError: String?

    /// Family sync (Firestore). Present even without Firebase; it then reports `.unavailable`.
    let family: BoardFamilySync

    @ObservationIgnored private var composerObserver: NSObjectProtocol?
    @ObservationIgnored private let fileURL: URL?

    init(fileURL: URL? = BoardStore.defaultFileURL()) {
        self.fileURL = fileURL
        self.family = BoardFamilySync()
        load()
        myStatus = ComposerStatusStore.load()
        composerObserver = NotificationCenter.default.addObserver(
            forName: ComposerStatusStore.didChange, object: nil, queue: .main
        ) { [weak self] note in
            let entry = note.object as? BoardEntry
            MainActor.assumeIsolated {
                self?.myStatus = entry ?? ComposerStatusStore.load()
            }
        }
        family.onMembershipChange = { [weak self] in self?.save() }
        family.restore(file?.family)
        file = nil
    }

    @ObservationIgnored private var file: BoardSnapshotFile?

    // MARK: Board rows

    /// Everyone on the board except the user's own status, merged (latest T wins), most urgent first.
    var entries: [BoardEntry] {
        let merged = Board.merge(localEntries, family.remoteEntries)
        guard let mine = myStatus?.personKey else { return merged }
        // An unnamed own status is published as "u-<uid>" (BoardFamilySync.publish); that row is me too.
        let myDocId = AuthService.shared.uid.map { "u-\($0)" }
        return merged.filter { $0.personKey != mine && $0.personKey != myDocId }
    }

    /// Number of distinct codes seen for a person (from pasted text).
    func updateCount(for personKey: String) -> Int {
        history[personKey]?.count ?? 0
    }

    /// Distinct codes stored for a person (oldest first, at most `Board.historyMaxCodes`). Decode with
    /// `Board.historyItems(codes:current:)`.
    func historyCodes(for personKey: String) -> [String] {
        history[personKey]?.codes ?? []
    }

    /// Statuses read from a scanned QR code, after the user confirmed. Same codec path as pasted text.
    @discardableResult
    func ingestScannedQR(text: String) -> BoardScanSummary {
        ingest(text: text, origin: .qr)
    }

    /// True when a row also exists on the family board (Firestore).
    func isOnFamilyBoard(_ entry: BoardEntry) -> Bool {
        family.remoteEntries.contains { $0.personKey == entry.personKey && $0.t == entry.t }
    }

    // MARK: Ingest

    /// Scan pasted / shared text for status codes. Valid ones are merged (latest T wins),
    /// garbled ones are listed separately.
    @discardableResult
    func ingest(text: String, origin: BoardOrigin = .sms) -> BoardScanSummary {
        let now = Date()
        let receivedAt = ISO8601DateFormatter().string(from: now)
        let messages = [Board.IncomingMessage(text: text, receivedAt: receivedAt, origin: origin)]
        let before = localEntries
        let result = Board.scan(messages, existing: localEntries, history: history, origin: origin)

        // Rows that are new or changed by this paste; every other valid code was already known or older.
        let previous = Dictionary(before.map { ($0.personKey, CRC.asciiUpper($0.code)) }, uniquingKeysWith: { a, _ in a })
        let added = result.entries.filter { previous[$0.personKey] != CRC.asciiUpper($0.code) }.count
        let unchanged = max(0, result.found.count - added)
        localEntries = result.entries
        history = result.history

        let newInvalid = result.invalid.map {
            BoardInvalidItem(id: UUID(), snippet: $0.snippet, reason: Self.reasonKey($0.error), foundAt: now)
        }
        // Keep the newest 30, without repeating the same snippet.
        var seen = Set<String>()
        invalid = (newInvalid + invalid).filter { seen.insert($0.snippet.uppercased()).inserted }
        if invalid.count > 30 { invalid.removeLast(invalid.count - 30) }

        let summary = BoardScanSummary(added: added, unchanged: unchanged, invalid: newInvalid.count, at: now)
        lastScan = summary
        save()
        return summary
    }

    /// Handle iris:// links: `iris://board?text=<urlencoded>`, `iris://board?code=<code>`,
    /// `iris://status/<code>` or anything else containing a code.
    @discardableResult
    func ingest(url: URL) -> BoardScanSummary? {
        guard let text = BoardInbox.text(from: url) else { return nil }
        return ingest(text: text, origin: .sms)
    }

    /// Invite code from an `iris://family?family=<id>` link, shown prefilled in the join field.
    var pendingInviteCode: String?
    @ObservationIgnored private var lastHandledURL: (url: URL, at: Date)?

    /// Entry point for every iris:// link (RootView and BoardView may both call it; repeats within
    /// 2 s are ignored). Returns true when the link belongs to the board.
    @discardableResult
    func handle(url: URL) -> Bool {
        guard url.scheme?.lowercased() == BoardInbox.scheme else { return false }
        if let last = lastHandledURL, last.url == url, Date().timeIntervalSince(last.at) < 2 { return true }
        lastHandledURL = (url, Date())
        if url.host?.lowercased() == "family" {
            let code = BoardFamilySync.normalizeInviteCode(url.absoluteString)
            if !code.isEmpty { pendingInviteCode = code }
            return true
        }
        ingest(url: url)
        return true
    }

    static func reasonKey(_ r: Board.InvalidReason) -> String {
        switch r {
        case let .codec(c): return c.rawValue
        case .truncated: return "TRUNCATED"
        }
    }

    // MARK: Edit

    func remove(_ entry: BoardEntry) {
        localEntries.removeAll { $0.personKey == entry.personKey }
        history[entry.personKey] = nil
        save()
    }

    func removeInvalid(_ item: BoardInvalidItem) {
        invalid.removeAll { $0.id == item.id }
        save()
    }

    func clearInvalid() {
        invalid = []
        save()
    }

    /// Removes pasted statuses from this device. Family (Firestore) rows are not deleted.
    func clearLocal() {
        localEntries = []
        history = [:]
        invalid = []
        lastScan = nil
        save()
    }

    func dismissScanSummary() { lastScan = nil }

    // MARK: Persistence (JSON in Application Support)

    nonisolated static func defaultFileURL() -> URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return base.appendingPathComponent("Iris", isDirectory: true).appendingPathComponent("board.json")
    }

    private func load() {
        guard let fileURL, FileManager.default.fileExists(atPath: fileURL.path) else { return }
        do {
            let data = try Data(contentsOf: fileURL)
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            let snap = try decoder.decode(BoardSnapshotFile.self, from: data)
            localEntries = Board.merge([], snap.entries)
            history = snap.history
            invalid = snap.invalid
            file = snap
        } catch {
            storageError = error.localizedDescription
        }
    }

    func save() {
        guard let fileURL else { return }
        var snap = BoardSnapshotFile()
        snap.entries = localEntries
        snap.history = history
        snap.invalid = invalid
        snap.family = family.membership
        do {
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = [.sortedKeys]
            let data = try encoder.encode(snap)
            try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            storageError = nil
        } catch {
            storageError = error.localizedDescription
        }
    }
}

/// Extracts text from iris:// links. The text is DATA and only goes to the codec.
enum BoardInbox {
    static let scheme = "iris"

    static func text(from url: URL) -> String? {
        guard url.scheme?.lowercased() == scheme else { return nil }
        if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            for name in ["text", "code", "s", "body"] {
                if let v = comps.queryItems?.first(where: { $0.name == name })?.value, !v.isEmpty { return v }
            }
        }
        // iris://status/<code> or iris://<code>: use everything after the scheme.
        let raw = url.absoluteString.dropFirst(scheme.count + 1).drop { $0 == "/" }
        let decoded = String(raw).removingPercentEncoding ?? String(raw)
        let trimmed = decoded.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
