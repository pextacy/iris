import Foundation

/// Why a "longer explanation" reply was not shown (the retrieved passages are shown instead).
public enum ExplainRejection: String, Equatable, Sendable {
    /// No passages, `in_guide` false, or the fixed NOT_IN_GUIDE text.
    case notInGuide
    /// The reply did not match the guide_explain output_schema.
    case invalidOutput
    /// No exact passage substring, or too little of the reply is verbatim guide text.
    case notQuoted
}

public enum ExplainCheck: Equatable, Sendable {
    /// `text` passed the answer guard; `quotedIds` are the passages it quotes (hit order).
    case accepted(text: String, quotedIds: [String])
    case rejected(ExplainRejection)
}

/// Guard for the online "longer explanation" (spec/prompts/guide_explain.json); mirrors apps/android `ExplainGuard`.
///
/// Same rules as the short answer with a longer limit: the reply must match the output_schema, is cut to at most
/// `maxSentences` sentences (extra sentences are dropped, never rewritten), must contain an exact passage substring
/// (`AnswerGuard.check`) and must be mostly verbatim guide text (`quotedCoverage >= minCoverage`).
public enum ExplainGuard {
    public static let maxSentences = 8
    public static let maxAnswerChars = 2400
    public static let maxPassageIds = 3
    /// Minimum share of letters/digits inside verbatim quotes (web MIN_QUOTED_COVERAGE).
    public static let minCoverage = 0.75

    /// End of a sentence: terminal punctuation, optional closing quotes/brackets, then whitespace.
    private static let sentenceEnd = try! NSRegularExpression(pattern: "[.!?\u{2026}]+[\"'\u{00BB}\u{201D}\u{2019})\\]]*\\s+")

    public struct Parsed: Equatable, Sendable {
        public let answer: String
        public let passageIds: [String]
        public let inGuide: Bool
    }

    /// Strict check against the guide_explain output_schema.
    public static func parse(_ raw: String) -> Parsed? {
        guard case let .success(json) = ModelJSON.parse(raw),
              let object = json.objectValue,
              let answer = object["answer"]?.stringValue,
              let inGuide = object["in_guide"]?.boolValue,
              let ids = object["passage_ids"]?.arrayValue
        else { return nil }
        let trimmed = AnswerGuard.jsTrim(answer)
        guard !trimmed.isEmpty, trimmed.count <= maxAnswerChars, ids.count <= maxPassageIds else { return nil }
        let passageIds = ids.compactMap(\.stringValue)
        guard passageIds.count == ids.count else { return nil }
        return Parsed(answer: trimmed, passageIds: passageIds, inGuide: inGuide)
    }

    /// The first `max` sentences of `text`, cut at a sentence boundary (kept text unchanged).
    public static func firstSentences(_ text: String, max: Int = maxSentences) -> String {
        let t = AnswerGuard.jsTrim(text)
        let ns = t as NSString
        var count = 0
        for m in sentenceEnd.matches(in: t, range: NSRange(location: 0, length: ns.length)) {
            count += 1
            if count == max {
                let matched = ns.substring(with: m.range)
                let keep = (matched as NSString).length - trailingWhitespace(matched)
                return AnswerGuard.jsTrim(ns.substring(to: m.range.location + keep))
            }
        }
        return t
    }

    public static func sentenceCount(_ text: String) -> Int {
        let t = AnswerGuard.jsTrim(text)
        if t.isEmpty { return 0 }
        return sentenceEnd.numberOfMatches(in: t, range: NSRange(location: 0, length: (t as NSString).length)) + 1
    }

    private static func trailingWhitespace(_ s: String) -> Int {
        var n = 0
        for u in s.utf16.reversed() {
            if AnswerGuard.isJSWhitespace(u) { n += 1 } else { break }
        }
        return n
    }

    private static func isWord(_ u: Unicode.Scalar) -> Bool {
        switch u.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
             .decimalNumber, .letterNumber, .otherNumber:
            return true
        default:
            return false
        }
    }

    private static func wordCount(_ u: ArraySlice<UInt16>) -> Int {
        String(decoding: u, as: UTF16.self).unicodeScalars.reduce(0) { $0 + (isWord($1) ? 1 : 0) }
    }

    /// Share (0...1) of the answer's letters/digits inside verbatim passage quotes (>= `minQuote` UTF-16 units,
    /// greedy longest match left to right, whitespace collapsed).
    public static func quotedCoverage(_ answer: String, passages: [String], minQuote: Int = AnswerGuard.minQuoteChars) -> Double {
        let text = AnswerGuard.collapseWs(answer)
        let total = wordCount(text[...])
        guard total > 0 else { return 0 }
        let sources = passages
            .map { String(decoding: AnswerGuard.collapseWs($0), as: UTF16.self) as NSString }
            .filter { $0.length >= minQuote }
        guard !sources.isEmpty, text.count >= minQuote else { return 0 }
        func inAny(_ frag: ArraySlice<UInt16>) -> Bool {
            let f = String(decoding: frag, as: UTF16.self)
            return sources.contains { $0.range(of: f, options: .literal).location != NSNotFound }
        }
        var inside = 0
        var i = 0
        while i + minQuote <= text.count {
            let window = text[i..<(i + minQuote)]
            if wordCount(window) == 0 || !inAny(window) {
                i += 1
                continue
            }
            // Containment is monotonic in length: binary-search the longest match starting at i.
            var lo = minQuote, hi = text.count - i
            while lo < hi {
                let mid = (lo + hi + 1) / 2
                if inAny(text[i..<(i + mid)]) { lo = mid } else { hi = mid - 1 }
            }
            inside += wordCount(text[i..<(i + lo)])
            i += lo
        }
        return Double(inside) / Double(total)
    }

    /// Checks a raw guide_explain reply against the retrieved `hits` (the same passages that were fenced into
    /// the prompt). Only `.accepted` text may be shown; otherwise the caller shows the passages.
    public static func check(raw: String, hits: [RetrievalHit]) -> ExplainCheck {
        guard !hits.isEmpty else { return .rejected(.notInGuide) }
        guard let parsed = parse(raw) else { return .rejected(.invalidOutput) }
        if !parsed.inGuide || AnswerGuard.isNotInGuide(parsed.answer) { return .rejected(.notInGuide) }
        let limited = firstSentences(parsed.answer)
        let guarded = AnswerGuard.check(answer: limited, hits: hits)
        guard guarded.quoted, let text = guarded.answer else { return .rejected(.notQuoted) }
        let passages = guarded.fallbackPassages
        guard quotedCoverage(text, passages: passages.map(\.text)) >= minCoverage else { return .rejected(.notQuoted) }
        let hay = AnswerGuard.collapseWs(text)
        let quotedIds = passages
            .filter { AnswerGuard.containsQuote(hay, AnswerGuard.collapseWs($0.text), AnswerGuard.minQuoteChars) }
            .map(\.id)
        return .accepted(text: text, quotedIds: quotedIds)
    }
}
