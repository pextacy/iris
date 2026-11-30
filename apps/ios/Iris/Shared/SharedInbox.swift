import Foundation

/// Hand-off between the IrisShare extension and the app: text the user shared into Iris (an SMS or a chat
/// message) waits here until the app becomes active, then goes to the board's paste parser.
///
/// Lives in the App Group container so both processes can reach it. Each share is one small JSON file, so
/// the extension and the app never write the same file. The text is DATA: it is only scanned by the
/// status codec, never interpreted or sent to a model.
///
/// Compiled into both the Iris app and the IrisShare extension (no IrisCore / UIKit dependency).
struct SharedInbox: Sendable {
    /// App Group shared by `Iris` and `IrisShare` (see the entitlements files and project.yml).
    static let appGroupId = "group.app.iris.Iris"

    /// Longest text kept from one share (a long chat export is cut, codes are only ~60 characters).
    static let maxTextLength = 20_000
    /// Oldest shares are dropped beyond this many waiting items.
    static let maxItems = 50

    struct Item: Codable, Equatable, Sendable {
        var id: UUID
        var text: String
        var sharedAt: Date
    }

    enum InboxError: Error, Equatable {
        /// No App Group container (missing entitlement, e.g. an unsigned Debug build).
        case unavailable
        case emptyText
    }

    /// Folder holding one JSON file per share; nil when the App Group is not available.
    let directory: URL?

    init(directory: URL?) {
        self.directory = directory
    }

    /// The App Group inbox, or an unavailable inbox when the App Group is not provisioned.
    static var standard: SharedInbox {
        let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId)
        return SharedInbox(directory: base?.appendingPathComponent("Iris/SharedInbox", isDirectory: true))
    }

    var isAvailable: Bool { directory != nil }

    // MARK: Write (extension)

    /// Stores one shared text. Called by the share extension after the user confirms.
    @discardableResult
    func enqueue(_ text: String, now: Date = Date()) throws -> Item {
        guard let directory else { throw InboxError.unavailable }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw InboxError.emptyText }
        let item = Item(id: UUID(), text: String(trimmed.prefix(Self.maxTextLength)), sharedAt: now)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let data = try encoder.encode(item)
        let url = directory.appendingPathComponent("\(Self.fileName(for: item)).json")
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        trim()
        return item
    }

    // MARK: Read (app)

    /// Waiting items, oldest first, without removing them.
    func pending() -> [Item] {
        files().compactMap { Self.read($0.url) }.sorted { ($0.sharedAt, $0.id.uuidString) < ($1.sharedAt, $1.id.uuidString) }
    }

    /// Returns every waiting item (oldest first) and removes them from the inbox.
    /// Unreadable files are removed too, so one bad file never blocks the inbox.
    func drain() -> [Item] {
        var items: [Item] = []
        for file in files() {
            if let item = Self.read(file.url) { items.append(item) }
            try? FileManager.default.removeItem(at: file.url)
        }
        return items.sorted { ($0.sharedAt, $0.id.uuidString) < ($1.sharedAt, $1.id.uuidString) }
    }

    // MARK: Private

    private static func fileName(for item: Item) -> String {
        // Sortable by time without opening the file.
        let ms = Int64((item.sharedAt.timeIntervalSince1970 * 1000).rounded())
        return String(format: "%015lld-", ms) + item.id.uuidString
    }

    private func files() -> [(url: URL, name: String)] {
        guard let directory,
              let urls = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        else { return [] }
        return urls.filter { $0.pathExtension == "json" }
            .map { ($0, $0.lastPathComponent) }
            .sorted { $0.name < $1.name }
    }

    /// Keeps the newest `maxItems` files.
    private func trim() {
        let all = files()
        guard all.count > Self.maxItems else { return }
        for file in all.prefix(all.count - Self.maxItems) {
            try? FileManager.default.removeItem(at: file.url)
        }
    }

    private static func read(_ url: URL) -> Item? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(Item.self, from: data)
    }
}
