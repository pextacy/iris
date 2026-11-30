import Foundation

/// QR payloads for the family board and per-person history (iOS board helpers).
/// Scanned QR text is DATA: it is only parsed as a link and scanned by the deterministic codec.
public enum BoardQR {
    public static let scheme = "iris"

    /// `iris://board?code=<code>` with the code percent-encoded (`|` is not allowed raw in a query).
    public static func payload(for code: String) -> String {
        var comps = URLComponents()
        comps.scheme = scheme
        comps.host = "board"
        comps.queryItems = [URLQueryItem(name: "code", value: AnswerGuard.jsTrim(code))]
        // URLQueryItem leaves `|` alone on some platforms; encode it explicitly.
        let encoded = comps.percentEncodedQuery?.replacingOccurrences(of: "|", with: "%7C")
        comps.percentEncodedQuery = encoded
        return comps.string ?? "\(scheme)://board?code=\(code)"
    }

    /// What a scanned QR code contains.
    public enum Scanned: Equatable, Sendable {
        /// Status text (from an iris:// link or raw text) with the valid codes found in it, in order.
        case statuses(text: String, found: [DecodedStatus])
        /// An `iris://family?...` invite link (handled by the board's link handler, prefilling the join field).
        case familyInvite(url: String)
        /// No Iris status code in the payload. `snippet` is the payload clipped for display.
        case nothing(snippet: String)
    }

    /// Text carried by an iris:// link: `?text=`, `?code=`, `?s=`, `?body=`, or everything after the scheme.
    public static func text(fromLink link: String) -> String? {
        let trimmed = AnswerGuard.jsTrim(link)
        guard trimmed.lowercased().hasPrefix("\(scheme):") else { return nil }
        if let comps = URLComponents(string: trimmed) {
            for name in ["text", "code", "s", "body"] {
                if let v = comps.queryItems?.first(where: { $0.name == name })?.value, !v.isEmpty { return v }
            }
        }
        let raw = trimmed.dropFirst(scheme.count + 1).drop { $0 == "/" }
        let decoded = String(raw).removingPercentEncoding ?? String(raw)
        let t = AnswerGuard.jsTrim(decoded)
        return t.isEmpty ? nil : t
    }

    /// Classify a scanned QR payload. Never interprets it beyond link parsing and the codec.
    public static func classify(_ payload: String) -> Scanned {
        let trimmed = AnswerGuard.jsTrim(payload)
        if let comps = URLComponents(string: trimmed), comps.scheme?.lowercased() == scheme,
           comps.host?.lowercased() == "family" {
            return .familyInvite(url: trimmed)
        }
        let text = text(fromLink: trimmed) ?? trimmed
        let found = StatusDecoder.decodeAll(text)
        if found.isEmpty { return .nothing(snippet: clip(trimmed)) }
        return .statuses(text: text, found: found)
    }

    static func clip(_ s: String, max: Int = 120) -> String {
        s.count <= max ? s : String(s.prefix(max)) + "…"
    }
}

extension Board {
    /// One past status of a person, decoded from a stored code.
    public struct HistoryItem: Equatable, Sendable, Identifiable {
        /// Canonical code (uppercase as stored).
        public let code: String
        public let fields: StatusFields
        public var id: String { code }
    }

    /// Decode a person's stored history codes (plus their current code) with the codec: distinct codes,
    /// newest status time first; codes that no longer decode are skipped. Ties keep the later-stored code first.
    public static func historyItems(codes: [String], current: String? = nil) -> [HistoryItem] {
        var seen = Set<String>()
        var items: [(index: Int, item: HistoryItem)] = []
        for (i, raw) in (codes + (current.map { [$0] } ?? [])).enumerated() {
            let key = CRC.asciiUpper(AnswerGuard.jsTrim(raw))
            guard !key.isEmpty, seen.insert(key).inserted else { continue }
            guard case let .success(d) = StatusDecoder.decode(raw) else { continue }
            items.append((i, HistoryItem(code: key, fields: d.fields)))
        }
        items.sort { a, b in
            let ta = timeMinutes(a.item.fields.t) ?? Int.min
            let tb = timeMinutes(b.item.fields.t) ?? Int.min
            if ta != tb { return ta > tb }
            return a.index > b.index
        }
        return items.map(\.item)
    }
}
