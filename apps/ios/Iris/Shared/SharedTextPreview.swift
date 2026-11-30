import Foundation
import IrisCore

/// What the share extension shows before the user adds shared text to the board. Built only with the
/// deterministic IrisCore codec (the same scan the board uses); the text is DATA, nothing else reads it.
///
/// Compiled into both the Iris app and the IrisShare extension.
struct SharedTextPreview: Equatable {
    struct Row: Equatable, Identifiable {
        var id: String { personKey }
        let personKey: String
        /// e.g. "Ayse: needs help, 2 people, building collapsed (5 min ago)".
        let line: String
        let state: StatusState
    }

    struct InvalidRow: Equatable, Identifiable {
        var id: String { snippet }
        let snippet: String
        let reason: String
    }

    /// Latest status per person found in the text (most urgent first, as on the board).
    let rows: [Row]
    /// Garbled / truncated codes (they are listed on the board so the user can ask again).
    let invalid: [InvalidRow]

    /// True when there is something the board would record.
    var hasContent: Bool { !rows.isEmpty || !invalid.isEmpty }

    init(text: String, lang: Lang, now: Date = Date()) {
        let result = Board.scan([Board.IncomingMessage(text: text)], origin: .sms)
        rows = result.entries.map {
            Row(personKey: $0.personKey, line: Board.line($0, lang: lang, time: .relative, now: now), state: $0.state)
        }
        invalid = result.invalid.map {
            InvalidRow(snippet: $0.snippet, reason: Board.describeInvalid($0.error, lang: lang))
        }
    }

    /// Joins every text piece a share carried (message body, link, attributed text), without repeats.
    static func combine(_ pieces: [String]) -> String {
        var seen = Set<String>()
        var out: [String] = []
        for piece in pieces {
            let trimmed = piece.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, seen.insert(trimmed).inserted else { continue }
            out.append(trimmed)
        }
        return out.joined(separator: "\n")
    }
}
