import Foundation

/// Search text analysis, mirroring packages/core/src/text (normalize, stopwords, stem).
public enum SearchText {
    // MARK: Normalisation

    private static func isCombiningMark(_ u: Unicode.Scalar) -> Bool { u.value >= 0x0300 && u.value <= 0x036F }

    /// Per scalar: fold-table hit -> its ASCII replacement; other non-ASCII BMP chars -> NFD with combining
    /// marks (U+0300-036F) stripped; then lowercase; every char outside [a-z0-9] becomes a space.
    public static func normalizeForSearch(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        for u in text.unicodeScalars {
            var s: String
            if let mapped = Fold.table[u.value] {
                s = mapped
            } else {
                s = String(Character(u))
                if u.value > 0x7F && u.value <= 0xFFFF {
                    var stripped = String.UnicodeScalarView()
                    for d in s.decomposedStringWithCanonicalMapping.unicodeScalars where !isCombiningMark(d) {
                        stripped.append(d)
                    }
                    s = String(stripped)
                }
            }
            for c in s.lowercased().unicodeScalars {
                switch c.value {
                case 0x61...0x7A, 0x30...0x39: out.append(c)
                default: out.append(" ")
                }
            }
        }
        return String(out)
    }

    /// Split normalised text into raw tokens (no stop words, no stemming).
    public static func rawTokens(_ text: String) -> [String] {
        normalizeForSearch(text).split(separator: " ").map(String.init)
    }

    // MARK: Stop words

    static let stopTR: [String] = [
        "acaba", "ama", "ancak", "bana", "beni", "ben", "benim", "bile", "bir", "biri", "birsey", "biz", "bize",
        "bizim", "bu", "buna", "bunu", "bunun", "da", "daha", "de", "diye", "en", "gibi", "hem", "hep", "her",
        "icin", "ile", "ise", "kadar", "ki", "kim", "mi", "mu", "na", "ne", "neden", "nasil", "nerede", "nereye",
        "niye", "o", "olan", "olarak", "on", "ona", "onu", "onun", "sen", "seni", "siz", "size", "sizin",
        "sey", "seyi", "ve", "veya", "ya", "yani", "zaten", "lutfen",
        "yapmaliyim", "yapmali", "yapmaliyiz", "yapayim", "yapalim", "yapilir", "yapilmali", "yapmam", "yapmamiz",
        "etmeliyim", "etmeli", "etmeliyiz", "olur", "olursa", "midir", "mudur",
        // Question copulas: "X nedir?" must not match a passage on "nedir" alone (same list as packages/core).
        "nedir", "nelerdir",
        // Fillers that otherwise dilute relevance coverage ("Ne zaman ...?", "... var mı?", "Hangi ...?").
        "var", "zaman", "hangi",
    ]

    static let stopEN: [String] = [
        "a", "about", "am", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "could", "did", "do",
        "does", "doing", "for", "from", "had", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its",
        "me", "my", "of", "on", "or", "our", "please", "should", "so", "than", "that", "the", "their", "them",
        "then", "there", "these", "they", "this", "those", "to", "us", "was", "we", "were", "what", "when",
        "where", "which", "who", "why", "will", "with", "would", "you", "your",
        // Fillers that otherwise dilute relevance coverage ("trapped under debris", "what goes in a go bag").
        "under", "go", "goes", "going", "get", "got", "now", "just", "also", "very", "really", "any", "some", "here",
    ]

    /// Stop words in normalised form. "su" (water) is deliberately not a stop word.
    public static let stopwords: [Lang: Set<String>] = [.tr: Set(stopTR), .en: Set(stopEN)]
    /// Union of both lists, used when the language is unknown.
    public static let stopwordsAny: Set<String> = Set(stopTR + stopEN)

    public static func isStopword(_ token: String, lang: Lang?) -> Bool {
        if let lang { return stopwords[lang]?.contains(token) ?? false }
        return stopwordsAny.contains(token)
    }

    // MARK: Stemming

    public static let trPrefixLength = 5

    private static func hasDigit(_ t: String) -> Bool { t.utf8.contains { $0 >= 0x30 && $0 <= 0x39 } }

    /// tr: 5-char prefix truncation; en: light inflection stripping; tokens with digits are never stemmed.
    public static func stem(_ token: String, lang: Lang?) -> String {
        guard let lang, !hasDigit(token) else { return token }
        switch lang {
        case .tr: return token.count > trPrefixLength ? String(token.prefix(trPrefixLength)) : token
        case .en: return stemEn(token)
        }
    }

    static func stemEn(_ t: String) -> String {
        let n = t.count
        if n <= 3 { return t }
        if t.hasSuffix("ies") && n > 4 { return String(t.dropLast(3)) + "y" }
        if t.hasSuffix("sses") { return String(t.dropLast(2)) }
        if t.hasSuffix("ss") || t.hasSuffix("us") || t.hasSuffix("is") { return t }
        if t.hasSuffix("ing") && n >= 7 { return undouble(String(t.dropLast(3))) }
        if t.hasSuffix("ed") && n >= 6 { return undouble(String(t.dropLast(2))) }
        if t.hasSuffix("es") && n >= 5 && (t.hasSuffix("shes") || t.hasSuffix("ches") || t.hasSuffix("xes") || t.hasSuffix("zes")) {
            return String(t.dropLast(2))
        }
        if t.hasSuffix("s") && n >= 4 { return String(t.dropLast(1)) }
        return t
    }

    /// "stopp" -> "stop" (but keep "fall", "kill", "press").
    static func undouble(_ s: String) -> String {
        let c = Array(s)
        let n = c.count
        if n >= 3 && c[n - 1] == c[n - 2] && !"lsz".contains(c[n - 1]) { return String(c.dropLast()) }
        return s
    }

    // MARK: Analysis

    /// Tokenize, drop single-letter non-digit tokens and stop words, then stem.
    public static func analyze(_ text: String, lang: Lang?) -> [String] {
        var out: [String] = []
        for t in rawTokens(text) {
            if t.count < 2 && !hasDigit(t) { continue }
            if isStopword(t, lang: lang) { continue }
            out.append(stem(t, lang: lang))
        }
        return out
    }
}
