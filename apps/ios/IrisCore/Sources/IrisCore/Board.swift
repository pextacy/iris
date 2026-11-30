import Foundation

/// Where a board entry came from.
public enum BoardOrigin: String, Codable, Sendable {
    case sms, firestore, qr, manual
}

/// One family-board row; mirrors Firestore families/{familyId}/statuses/{personKey}. Latest `t` wins.
public struct BoardEntry: Codable, Equatable, Sendable, Identifiable {
    public var personKey: String
    public var name: String?
    public var code: String
    public var state: StatusState
    public var people: Int?
    public var injured: Int?
    public var building: Int?
    public var needs: [Need]
    public var geohash: String?
    /// UTC ISO time from the status code.
    public var t: String
    public var updatedBy: String?
    /// UTC ISO time of the last write (Firestore) or receipt (local).
    public var updatedAt: String?
    public var origin: BoardOrigin?

    public var id: String { personKey }

    public init(personKey: String, name: String? = nil, code: String, state: StatusState, people: Int? = nil,
                injured: Int? = nil, building: Int? = nil, needs: [Need] = [], geohash: String? = nil, t: String,
                updatedBy: String? = nil, updatedAt: String? = nil, origin: BoardOrigin? = nil) {
        self.personKey = personKey
        self.name = name
        self.code = code
        self.state = state
        self.people = people
        self.injured = injured
        self.building = building
        self.needs = needs
        self.geohash = geohash
        self.t = t
        self.updatedBy = updatedBy
        self.updatedAt = updatedAt
        self.origin = origin
    }

    /// The status fields of this row.
    public var fields: StatusFields {
        StatusFields(state: state, people: people, injured: injured, building: building, needs: needs, geohash: geohash, t: t, name: name)
    }
}

/// Family board logic (mirrors packages/core/src/board.ts). Message text is DATA: it is only scanned
/// by the deterministic codec, never interpreted.
public enum Board {
    // MARK: Person keys

    /// Lowercase slug: runs of non [a-z0-9] become "-", trimmed of "-".
    static func slug(_ ascii: String) -> String {
        var out: [Character] = []
        var dash = false
        for u in CRC.asciiLower(ascii).unicodeScalars {
            let ok = (u.value >= 0x61 && u.value <= 0x7A) || (u.value >= 0x30 && u.value <= 0x39)
            if ok {
                if dash && !out.isEmpty { out.append("-") }
                dash = false
                out.append(Character(u))
            } else {
                dash = true
            }
        }
        return String(out)
    }

    /// The 2 CRC chars at the end of a code (`...|Cxx` + optional trailing whitespace), uppercased; "" if none.
    static func crcOf(_ code: String) -> String {
        var u = Array(code.unicodeScalars)
        while let last = u.last, last.value <= 0xFFFF, AnswerGuard.isJSWhitespace(UInt16(last.value)) { u.removeLast() }
        guard u.count >= 4 else { return "" }
        let n = u.count
        let isB32: (Unicode.Scalar) -> Bool = { s in
            switch s.value { case 0x41...0x5A, 0x61...0x7A, 0x32...0x37: return true; default: return false }
        }
        guard u[n - 4] == "|", u[n - 3] == "C" || u[n - 3] == "c", isB32(u[n - 2]), isB32(u[n - 1]) else { return "" }
        var v = String.UnicodeScalarView()
        v.append(contentsOf: u[(n - 2)...])
        return CRC.asciiUpper(String(v))
    }

    /// Deterministic person key (Firestore doc id): folded, slugged name ("Ayse K" -> "ayse-k"); when the
    /// name is absent or folds to nothing: "anon-" + the code's CRC chars lowercased. `familyId` prefixes
    /// "<family-slug>~" and is only for local multi-family boards, never for Firestore ids.
    public static func personKey(for fields: StatusFields, code: String, familyId: String? = nil) -> String {
        let nameKey = (fields.name?.isEmpty == false) ? slug(Fold.foldName(fields.name!)) : ""
        let crc = CRC.asciiLower(crcOf(code))
        let base = nameKey.isEmpty ? "anon-\(crc.isEmpty ? "xx" : crc)" : nameKey
        let fam = (familyId?.isEmpty == false) ? slug(Fold.foldAscii(familyId!)) : ""
        return fam.isEmpty ? base : "\(fam)~\(base)"
    }

    /// Build a board entry from decoded fields.
    public static func entry(from fields: StatusFields, code: String, origin: BoardOrigin, receivedAt: String? = nil,
                             familyId: String? = nil) -> BoardEntry {
        BoardEntry(
            personKey: personKey(for: fields, code: code, familyId: familyId),
            name: (fields.name?.isEmpty == false) ? fields.name : nil,
            code: code,
            state: fields.state,
            people: fields.people,
            injured: fields.injured,
            building: fields.building,
            needs: fields.needs,
            geohash: (fields.geohash?.isEmpty == false) ? fields.geohash : nil,
            t: fields.t,
            updatedAt: (receivedAt?.isEmpty == false) ? receivedAt : nil,
            origin: origin
        )
    }

    // MARK: Merge (latest T wins)

    /// Urgency order: trapped, injured, need help, unknown, safe.
    public static let urgency: [StatusState] = [.trapped, .injured, .needHelp, .unknown, .safe]

    /// Epoch minutes of an ISO time (seconds ignored); nil when unparseable.
    static func timeMinutes(_ iso: String) -> Int? {
        CodecTime.parseIsoParts(iso)?.minute.epochMinutes
    }

    /// True when `a` is strictly newer than `b` by status time (unparseable times lose).
    static func isNewer(_ a: BoardEntry, _ b: BoardEntry) -> Bool {
        guard let ta = timeMinutes(a.t) else { return false }
        guard let tb = timeMinutes(b.t) else { return true }
        return ta > tb
    }

    static func ordered(_ a: BoardEntry, _ b: BoardEntry) -> Bool {
        if a.state.urgencyRank != b.state.urgencyRank { return a.state.urgencyRank < b.state.urgencyRank }
        let ta = timeMinutes(a.t) ?? Int.min
        let tb = timeMinutes(b.t) ?? Int.min
        if ta != tb { return ta > tb }
        return a.personKey.utf16.lexicographicallyPrecedes(b.personKey.utf16)
    }

    /// Per-person history: distinct codes seen (re-pasting the same SMS does not count twice).
    public struct PersonHistory: Codable, Equatable, Sendable {
        public var count: Int
        /// Most recent distinct codes (uppercased), newest last, at most `historyMaxCodes`.
        public var codes: [String]
    }

    public typealias History = [String: PersonHistory]
    public static let historyMaxCodes = 20

    public struct MergeResult: Equatable, Sendable {
        public let entries: [BoardEntry]
        public let history: History
    }

    static func record(_ history: inout History, _ e: BoardEntry) {
        let key = CRC.asciiUpper(e.code)
        var h = history[e.personKey] ?? PersonHistory(count: 0, codes: [])
        if !h.codes.contains(key) {
            h.count += 1
            h.codes.append(key)
            if h.codes.count > historyMaxCodes { h.codes.removeFirst(h.codes.count - historyMaxCodes) }
        }
        history[e.personKey] = h
    }

    /// Merge with a per-person history. When `history` is nil it is seeded from `current`.
    public static func mergeWithHistory(_ current: [BoardEntry], _ incoming: [BoardEntry], history: History? = nil) -> MergeResult {
        var hist = history ?? [:]
        var rows: [String: BoardEntry] = [:]
        for e in current {
            if let prev = rows[e.personKey], !isNewer(e, prev) {} else { rows[e.personKey] = e }
            if history == nil { record(&hist, e) }
        }
        for e in incoming {
            record(&hist, e)
            if let prev = rows[e.personKey], !isNewer(e, prev) {} else { rows[e.personKey] = e }
        }
        return MergeResult(entries: rows.values.sorted(by: ordered), history: hist)
    }

    /// One row per personKey; latest `t` wins (ties keep the existing row). Sorted by urgency then `t` desc.
    public static func merge(_ current: [BoardEntry], _ incoming: [BoardEntry]) -> [BoardEntry] {
        mergeWithHistory(current, incoming, history: [:]).entries
    }

    // MARK: Scanning pasted text

    public struct IncomingMessage: Sendable {
        public var text: String
        /// UTC ISO receipt time.
        public var receivedAt: String?
        public var origin: BoardOrigin?

        public init(text: String, receivedAt: String? = nil, origin: BoardOrigin? = nil) {
            self.text = text
            self.receivedAt = receivedAt
            self.origin = origin
        }
    }

    public enum InvalidReason: Equatable, Sendable {
        case codec(CodecErrorCode)
        /// A code starts but its `|Cxx` end is missing (message cut off?).
        case truncated
    }

    /// A code-looking fragment that did not decode.
    public struct InvalidCode: Equatable, Sendable {
        public let messageIndex: Int
        /// The fragment (whitespace around `|` removed), at most 80 chars.
        public let snippet: String
        public let error: InvalidReason
        public let message: String
    }

    public struct FoundCode: Equatable, Sendable {
        public let messageIndex: Int
        public let code: String
        public let entry: BoardEntry
    }

    public struct ScanResult: Equatable, Sendable {
        public let entries: [BoardEntry]
        public let history: History
        /// Every valid code found, in input order (duplicates included).
        public let found: [FoundCode]
        /// Garbled / invalid / truncated codes; never merged.
        public let invalid: [InvalidCode]
    }

    private static func isAlnum(_ u: Unicode.Scalar?) -> Bool {
        guard let u else { return false }
        switch u.value { case 0x30...0x39, 0x41...0x5A, 0x61...0x7A: return true; default: return false }
    }

    private static func isB32(_ u: Unicode.Scalar?) -> Bool {
        guard let u else { return false }
        switch u.value { case 0x41...0x5A, 0x61...0x7A, 0x32...0x37: return true; default: return false }
    }

    private static func clip(_ s: String) -> String {
        let u = Array(s.utf16)
        return u.count > 80 ? String(decoding: u.prefix(77), as: UTF16.self) + "..." : s
    }

    private static func str(_ s: ArraySlice<Unicode.Scalar>) -> String {
        var v = String.UnicodeScalarView()
        v.append(contentsOf: s)
        return String(v)
    }

    /// `[Ii]\d{1,3}\|` at i: returns the index of the `|`, or nil.
    private static func startAt(_ s: [Unicode.Scalar], _ i: Int) -> Int? {
        guard i < s.count, s[i] == "I" || s[i] == "i" else { return nil }
        var k = i + 1
        while k < s.count, k - (i + 1) < 3, s[k].value >= 0x30, s[k].value <= 0x39 { k += 1 }
        guard k > i + 1, k < s.count, s[k] == "|" else { return nil }
        return k
    }

    /// Find invalid candidates (mirrors scanInvalid in board.ts).
    static func scanInvalid(_ text: String, messageIndex: Int) -> [InvalidCode] {
        let s = Array(StatusDecoder.normalizeSeparators(text).unicodeScalars)
        func at(_ i: Int) -> Unicode.Scalar? { i >= 0 && i < s.count ? s[i] : nil }
        var out: [InvalidCode] = []
        var coveredUntil = -1
        for i in s.indices {
            guard s[i] == "I" || s[i] == "i" else { continue }
            if i > 0 && isAlnum(s[i - 1]) { continue }
            guard let k = startAt(s, i) else { continue }
            if i < coveredUntil { continue }
            // Smallest j >= k with |C<b32><b32> not followed by alnum, no CR/LF in between (codec scan rule;
            // j == k is an empty body such as "I1|CRQ", reported as MISSING_FIELD like the decoder).
            var end: Int?
            var j = k
            while j < s.count {
                if s[j] == "\n" || s[j] == "\r" { break }
                if s[j] == "|", at(j + 1) == "C" || at(j + 1) == "c", isB32(at(j + 2)), isB32(at(j + 3)), !isAlnum(at(j + 4)) {
                    end = j + 4
                    break
                }
                j += 1
            }
            guard let e = end else {
                var lineEnd = i
                while lineEnd < s.count, s[lineEnd] != "\n", s[lineEnd] != "\r" { lineEnd += 1 }
                let frag = str(s[i..<lineEnd])
                out.append(InvalidCode(messageIndex: messageIndex, snippet: clip(AnswerGuard.jsTrim(frag)), error: .truncated,
                                       message: "code has no |C checksum end (cut off?)"))
                coveredUntil = lineEnd
                continue
            }
            let frag = str(s[i..<e])
            coveredUntil = e
            if case let .failure(err) = StatusDecoder.decode(frag) {
                out.append(InvalidCode(messageIndex: messageIndex, snippet: clip(frag), error: .codec(err.code), message: err.message))
            }
        }
        return out
    }

    /// Scan pasted text (one or many SMS, chat exports...) for codes, merge valid ones into `existing`
    /// (latest T wins), and report garbled codes separately.
    public static func scan(_ messages: [IncomingMessage], existing: [BoardEntry] = [], familyId: String? = nil,
                            history: History? = nil, origin: BoardOrigin = .sms) -> ScanResult {
        var found: [FoundCode] = []
        var invalid: [InvalidCode] = []
        for (idx, msg) in messages.enumerated() {
            let o = msg.origin ?? origin
            for d in StatusDecoder.decodeAll(msg.text) {
                found.append(FoundCode(messageIndex: idx, code: d.code,
                                       entry: entry(from: d.fields, code: d.code, origin: o, receivedAt: msg.receivedAt, familyId: familyId)))
            }
            invalid.append(contentsOf: scanInvalid(msg.text, messageIndex: idx))
        }
        let merged = mergeWithHistory(existing, found.map(\.entry), history: history)
        return ScanResult(entries: merged.entries, history: merged.history, found: found, invalid: invalid)
    }

    public static func scan(_ texts: [String], existing: [BoardEntry] = []) -> ScanResult {
        scan(texts.map { IncomingMessage(text: $0) }, existing: existing)
    }

    /// Decode every status code in the messages and merge into `existing` (invalid codes ignored).
    public static func fromMessages(_ messages: [IncomingMessage], existing: [BoardEntry] = []) -> [BoardEntry] {
        scan(messages, existing: existing).entries
    }

    public static func fromMessages(_ texts: [String], existing: [BoardEntry] = []) -> [BoardEntry] {
        scan(texts, existing: existing).entries
    }

    // MARK: Human-readable lines (tr / en)

    public static let stateLabels: [Lang: [StatusState: String]] = [
        .tr: [.safe: "güvende", .needHelp: "yardım lazım", .trapped: "enkaz altında", .injured: "yanında yaralı var", .unknown: "durumu bilinmiyor"],
        .en: [.safe: "safe", .needHelp: "needs help", .trapped: "trapped", .injured: "with an injured person", .unknown: "status unknown"],
    ]

    public static let buildingLabels: [Lang: [Int: String]] = [
        .tr: [0: "bina sağlam", 1: "bina hasarlı", 2: "bina yıkık", 3: "dışarıda"],
        .en: [0: "building OK", 1: "building damaged", 2: "building collapsed", 3: "outside"],
    ]

    public static let needLabels: [Lang: [Need: String]] = [
        .tr: [.water: "su", .food: "yiyecek", .medicine: "ilaç", .shelter: "barınak", .charging: "şarj", .rescue: "kurtarma"],
        .en: [.water: "water", .food: "food", .medicine: "medicine", .shelter: "shelter", .charging: "charging", .rescue: "rescue"],
    ]

    static let unnamed: [Lang: String] = [.tr: "İsimsiz", .en: "Unnamed"]

    /// Display name; unnamed rows show the CRC chars so two anonymous rows can be told apart.
    public static func displayName(name: String?, code: String, lang: Lang) -> String {
        if let n = name { let t = AnswerGuard.jsTrim(n); if !t.isEmpty { return t } }
        let crc = crcOf(code)
        return crc.isEmpty ? unnamed[lang]! : "\(unnamed[lang]!) (\(crc))"
    }

    /// The comma-separated details, e.g. "yardım lazım, 2 kişi, bina yıkık, ihtiyaç: su, ilaç".
    public static func describe(_ s: StatusFields, lang: Lang, location: Bool = true) -> String {
        var parts = [stateLabels[lang]![s.state]!]
        if let p = s.people {
            if lang == .tr { parts.append(p == 0 ? "yalnız" : "\(p) kişi") }
            else { parts.append(p == 0 ? "alone" : "\(p) \(p == 1 ? "person" : "people")") }
        }
        if let j = s.injured {
            if lang == .tr { parts.append(j == 0 ? "yaralı yok" : "\(j) yaralı") }
            else { parts.append(j == 0 ? "no one injured" : "\(j) injured") }
        }
        if let b = s.building, let label = buildingLabels[lang]![b] { parts.append(label) }
        if !s.needs.isEmpty {
            let names = s.needs.map { needLabels[lang]![$0]! }.joined(separator: ", ")
            parts.append(lang == .tr ? "ihtiyaç: \(names)" : "needs: \(names)")
        }
        if let g = s.geohash, !g.isEmpty, location { parts.append(lang == .tr ? "konum paylaşıldı" : "location shared") }
        return parts.joined(separator: ", ")
    }

    public enum TimeMode: Sendable { case none, utc, relative }

    private static func pad2(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }

    /// "5 dk önce" / "5 min ago"; falls back to "YYYY-MM-DD HH:mm UTC" for > 1 day or future times.
    public static func formatTime(_ t: String, lang: Lang, mode: TimeMode = .relative, now: Date = Date()) -> String {
        guard mode != .none, let mins = timeMinutes(t) else { return "" }
        let m = CodecTime.minuteFromEpochMinutes(mins)
        let utc = "\(m.year)-\(pad2(m.month))-\(pad2(m.day)) \(pad2(m.hour)):\(pad2(m.minute)) UTC"
        if mode == .utc { return utc }
        let diffMin = Int(((now.timeIntervalSince1970 * 1000 - Double(mins) * 60000) / 60000).rounded(.down))
        if diffMin < -1 || diffMin >= 24 * 60 { return utc }
        if diffMin < 1 { return lang == .tr ? "az önce" : "just now" }
        if diffMin < 60 { return lang == .tr ? "\(diffMin) dk önce" : "\(diffMin) min ago" }
        let h = diffMin / 60
        return lang == .tr ? "\(h) sa önce" : "\(h) h ago"
    }

    /// One line, e.g. tr "Ayse: yardım lazım, 2 kişi, bina yıkık" / en "Ayse: needs help, 2 people, building collapsed".
    public static func line(_ e: BoardEntry, lang: Lang, time: TimeMode = .none, now: Date = Date(), location: Bool = true) -> String {
        var line = "\(displayName(name: e.name, code: e.code, lang: lang)): \(describe(e.fields, lang: lang, location: location))"
        if time != .none {
            let when = formatTime(e.t, lang: lang, mode: time, now: now)
            if !when.isEmpty { line += " (\(when))" }
        }
        return line
    }

    public static func lines(_ entries: [BoardEntry], lang: Lang, time: TimeMode = .none, now: Date = Date()) -> [String] {
        entries.map { line($0, lang: lang, time: time, now: now) }
    }

    static let invalidLabels: [Lang: [String: String]] = [
        .tr: [
            "NOT_FOUND": "Kod bulunamadı", "UNKNOWN_VERSION": "Bilinmeyen kod sürümü", "MALFORMED": "Bozuk kod",
            "BAD_CRC": "Kod bozulmuş (sağlama tutmuyor)", "MISSING_FIELD": "Kodda eksik alan var",
            "BAD_STATE": "Geçersiz durum", "OUT_OF_RANGE": "Geçersiz sayı", "BAD_NEEDS": "Geçersiz ihtiyaç listesi",
            "BAD_GEOHASH": "Geçersiz konum", "BAD_TIME": "Geçersiz zaman", "BAD_NAME": "Geçersiz isim",
            "TRUNCATED": "Kod yarım kalmış (mesaj kesilmiş olabilir)",
        ],
        .en: [
            "NOT_FOUND": "No code found", "UNKNOWN_VERSION": "Unknown code version", "MALFORMED": "Malformed code",
            "BAD_CRC": "Code is garbled (checksum mismatch)", "MISSING_FIELD": "Code is missing a field",
            "BAD_STATE": "Invalid status", "OUT_OF_RANGE": "Invalid number", "BAD_NEEDS": "Invalid needs list",
            "BAD_GEOHASH": "Invalid location", "BAD_TIME": "Invalid time", "BAD_NAME": "Invalid name",
            "TRUNCATED": "Code is cut off (the message may be truncated)",
        ],
    ]

    /// Short user-facing explanation for an invalid code.
    public static func describeInvalid(_ reason: InvalidReason, lang: Lang) -> String {
        let key: String
        switch reason {
        case let .codec(c): key = c.rawValue
        case .truncated: key = "TRUNCATED"
        }
        return invalidLabels[lang]![key] ?? invalidLabels[lang]!["MALFORMED"]!
    }
}
