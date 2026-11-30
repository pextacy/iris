/// Guide answer guard (mirrors packages/core/src/guard.ts).
public enum AnswerGuard {
    /// Fixed out-of-guide answer. Never paraphrase.
    public static let notInGuide: [Lang: String] = [
        .tr: "Bu rehberde yok \u{2014} 112'yi arayın",
        .en: "Not in the guide \u{2014} call 112",
    ]

    public static func notInGuideText(_ lang: Lang) -> String { notInGuide[lang]! }

    /// Minimum length (UTF-16 units, like the TS reference) of an exact passage substring.
    public static let minQuoteChars = 20

    public struct Result: Equatable, Sendable {
        /// The model answer when it passed; nil when the caller must show passages instead.
        public let answer: String?
        /// True when the answer contains an exact substring (>= 20 chars) of a retrieved passage.
        public let quoted: Bool
        /// Retrieved passages (hit order, deduped by id) for citation or as the fallback.
        public let fallbackPassages: [Passage]
    }

    /// JavaScript `\s` / `String.prototype.trim` whitespace set.
    static func isJSWhitespace(_ u: UInt16) -> Bool {
        switch u {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: return true
        default: return false
        }
    }

    static func jsTrim(_ s: String) -> String {
        let u = Array(s.utf16)
        var a = 0, b = u.count
        while a < b && isJSWhitespace(u[a]) { a += 1 }
        while b > a && isJSWhitespace(u[b - 1]) { b -= 1 }
        return String(decoding: u[a..<b], as: UTF16.self)
    }

    /// Collapse every whitespace run to one ASCII space and trim. Returns UTF-16 units.
    static func collapseWs(_ s: String) -> [UInt16] {
        var out: [UInt16] = []
        var pendingSpace = false
        for c in s.utf16 {
            if isJSWhitespace(c) {
                pendingSpace = !out.isEmpty
            } else {
                if pendingSpace { out.append(0x20); pendingSpace = false }
                out.append(c)
            }
        }
        return out
    }

    /// True when `answer` is exactly one of the NOT_IN_GUIDE strings (after whitespace collapsing).
    public static func isNotInGuide(_ answer: String) -> Bool {
        let a = collapseWs(answer)
        return notInGuide.values.contains { Array($0.utf16) == a }
    }

    private static func hasLetterOrNumber(_ w: ArraySlice<UInt16>) -> Bool {
        for u in w {
            guard let s = Unicode.Scalar(UInt32(u)) else { continue } // lone surrogate halves
            switch s.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
                 .decimalNumber, .letterNumber, .otherNumber:
                return true
            default: continue
            }
        }
        return false
    }

    private static func contains(_ hay: [UInt16], _ needle: ArraySlice<UInt16>) -> Bool {
        let n = needle.count
        guard n <= hay.count else { return false }
        let first = needle.first!
        var i = 0
        while i + n <= hay.count {
            if hay[i] == first && hay[i..<(i + n)].elementsEqual(needle) { return true }
            i += 1
        }
        return false
    }

    /// Any window of exactly `minQuote` units of `passage` (with a letter/digit) occurring in `hay`.
    static func containsQuote(_ hay: [UInt16], _ passage: [UInt16], _ minQuote: Int) -> Bool {
        if passage.count < minQuote || hay.count < minQuote { return false }
        var i = 0
        while i + minQuote <= passage.count {
            let w = passage[i..<(i + minQuote)]
            if hasLetterOrNumber(w) && contains(hay, w) { return true }
            i += 1
        }
        return false
    }

    /// Answer guard. No hits -> (nil, false, []) and the caller shows NOT_IN_GUIDE. Otherwise the answer passes
    /// if it contains an exact substring of length >= minQuote of any hit passage (whitespace-collapsed).
    /// A NOT_IN_GUIDE answer passes through with quoted false. `minQuote` can only raise the threshold.
    public static func check(answer: String, hits: [RetrievalHit], minQuote: Int? = nil) -> Result {
        var passages: [Passage] = []
        var seen = Set<String>()
        for h in hits where seen.insert(h.passage.id).inserted { passages.append(h.passage) }
        if passages.isEmpty { return Result(answer: nil, quoted: false, fallbackPassages: []) }

        let text = jsTrim(answer)
        if text.isEmpty { return Result(answer: nil, quoted: false, fallbackPassages: passages) }
        if isNotInGuide(text) {
            return Result(answer: String(decoding: collapseWs(text), as: UTF16.self), quoted: false, fallbackPassages: passages)
        }
        let mq = (minQuote.map { $0 >= 1 } ?? false) ? max(minQuoteChars, minQuote!) : minQuoteChars
        let hay = collapseWs(text)
        let quoted = passages.contains { containsQuote(hay, collapseWs($0.text), mq) }
        return Result(answer: quoted ? text : nil, quoted: quoted, fallbackPassages: passages)
    }
}
