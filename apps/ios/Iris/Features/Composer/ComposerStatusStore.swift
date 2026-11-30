import Foundation
import IrisCore

/// The user's own latest status, saved by the composer when the user sends, copies or shares it.
/// The Board feature reads it to show "me" on the family board (and may sync it to Firestore).
///
/// Stored locally in UserDefaults as a JSON-encoded `BoardEntry` (origin `.manual`), so it is
/// available offline. A notification is posted after every save.
enum ComposerStatusStore {
    static let key = "iris.composer.lastStatus"
    /// Posted on the main thread after `save(_:)`. `object` is the saved `BoardEntry`.
    static let didChange = Notification.Name("iris.composer.lastStatusDidChange")

    static func load(defaults: UserDefaults = .standard) -> BoardEntry? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(BoardEntry.self, from: data)
    }

    static func save(_ entry: BoardEntry, defaults: UserDefaults = .standard) {
        guard let data = try? JSONEncoder().encode(entry) else { return }
        defaults.set(data, forKey: key)
        NotificationCenter.default.post(name: didChange, object: entry)
    }

    static func clear(defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: key)
        NotificationCenter.default.post(name: didChange, object: nil)
    }
}

/// The user's own name, remembered on this device so the composer can prefill the `U` field.
/// The model is never asked to invent a name; this is a value the user typed.
enum ComposerNameStore {
    static let key = "iris.composer.myName"

    static var name: String {
        get { UserDefaults.standard.string(forKey: key) ?? "" }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                UserDefaults.standard.removeObject(forKey: key)
            } else {
                UserDefaults.standard.set(trimmed, forKey: key)
            }
        }
    }
}
