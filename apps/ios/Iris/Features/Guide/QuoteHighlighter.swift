import SwiftUI
import IrisCore

/// A run of answer text: either an exact quote of a passage, or other text from the model.
struct QuoteSegment: Equatable, Hashable {
    let text: String
    /// Id of the passage this run is quoted from; nil = not a verbatim quote.
    let passageId: String?

    var isQuote: Bool { passageId != nil }
}

/// Splits an answer into verbatim quotes (>= `AnswerGuard.minQuoteChars`) and other text, for display.
/// The answer guard in IrisCore is the authority; this only marks what to highlight.
enum QuoteHighlighter {
    static func collapse(_ s: String) -> String {
        s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    static func segments(answer: String, passages: [Passage], minQuote: Int = AnswerGuard.minQuoteChars) -> [QuoteSegment] {
        let a = Array(collapse(answer))
        let texts = passages.map { ($0.id, collapse($0.text)) }
        var out: [QuoteSegment] = []
        var plain: [Character] = []
        var i = 0

        func flushPlain() {
            if !plain.isEmpty { out.append(QuoteSegment(text: String(plain), passageId: nil)) }
            plain = []
        }

        while i < a.count {
            var best = 0
            var bestId: String?
            if i + minQuote <= a.count {
                let probe = String(a[i..<(i + minQuote)])
                for (id, text) in texts where text.contains(probe) {
                    // Containment is monotonic in length, so binary-search the longest match from i.
                    var lo = minQuote, hi = a.count - i
                    while lo < hi {
                        let mid = (lo + hi + 1) / 2
                        if text.contains(String(a[i..<(i + mid)])) { lo = mid } else { hi = mid - 1 }
                    }
                    if lo > best { best = lo; bestId = id }
                }
            }
            if best >= minQuote, let bestId {
                flushPlain()
                out.append(QuoteSegment(text: String(a[i..<(i + best)]), passageId: bestId))
                i += best
            } else {
                plain.append(a[i])
                i += 1
            }
        }
        flushPlain()
        return out
    }

    /// Minimum share of letters/digits that must be verbatim quotes (web: MIN_QUOTED_COVERAGE).
    static let minCoverage = 0.75

    private static func wordCount(_ s: String) -> Int {
        s.unicodeScalars.reduce(0) { n, u in
            switch u.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
                 .decimalNumber, .letterNumber, .otherNumber:
                return n + 1
            default:
                return n
            }
        }
    }

    /// Share (0...1) of the answer's letters/digits inside quoted segments (web: quotedCoverage).
    static func coverage(_ segments: [QuoteSegment]) -> Double {
        let total = segments.reduce(0) { $0 + wordCount($1.text) }
        guard total > 0 else { return 0 }
        let inside = segments.filter(\.isQuote).reduce(0) { $0 + wordCount($1.text) }
        return Double(inside) / Double(total)
    }

    /// Quotes highlighted and in primary colour; other model text in secondary colour.
    static func attributed(_ segments: [QuoteSegment]) -> AttributedString {
        var result = AttributedString()
        for s in segments {
            var part = AttributedString(s.text)
            if s.isQuote {
                part.foregroundColor = .primary
                part.backgroundColor = Color.yellow.opacity(0.32)
            } else {
                part.foregroundColor = .secondary
            }
            result += part
        }
        return result
    }
}
