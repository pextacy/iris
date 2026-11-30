import Foundation

// Pure helpers for the announcement digest, translation and the translated composer line
// (mirrors apps/web/src/features/digest/logic.ts). No Firebase, no UI.
//
// Model output is never trusted: digest lines are cut to the schema limits, links are kept only when they
// appear verbatim in the announcement, numbers in a line that are not in the announcement flag the line as
// unverified, and translations must keep every Iris status code exactly.

private func regex(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
    try! NSRegularExpression(pattern: pattern, options: options)
}

private func fullRange(_ s: String) -> NSRange { NSRange(location: 0, length: (s as NSString).length) }

private func replacing(_ re: NSRegularExpression, in s: String, with template: String) -> String {
    re.stringByReplacingMatches(in: s, range: fullRange(s), withTemplate: template)
}

private func matches(_ re: NSRegularExpression, in s: String) -> [String] {
    let ns = s as NSString
    return re.matches(in: s, range: fullRange(s)).map { ns.substring(with: $0.range) }
}

// MARK: - Digest

public enum Digest {
    /// Announcement text sent to the model is cut at this many characters.
    public static let maxAnnouncementChars = 12_000
    public static let maxLines = 3
    public static let maxLineChars = 160
    public static let maxModelLinks = 3
    public static let maxLocalLinks = 10
    public static let maxSourceChars = 80

    public struct Link: Equatable, Hashable, Sendable {
        /// Exactly as written in the announcement.
        public let text: String
        /// Safe http(s) URL for opening.
        public let href: String
        public let host: String
    }

    public struct Line: Equatable, Sendable {
        public let text: String
        /// Numbers in this line that are not in the announcement. Non-empty means "check the original".
        public let unknownNumbers: [String]
        public var isVerified: Bool { unknownNumbers.isEmpty }
    }

    public struct Parsed: Equatable, Sendable {
        public let lines: [Line]
        /// Model links that appear verbatim in the announcement.
        public let links: [Link]
        /// Model links dropped because they are not in the announcement (or are unsafe).
        public let droppedLinks: Int
    }

    // MARK: Links

    private static let urlRE = regex("\\b(?:https?://|www\\.)[^\\s<>\"'`]+", .caseInsensitive)
    private static let trailing: Set<Character> = [".", ",", ";", ":", "!", "?", "'", "\"", "»", "”", "’", ")", "]", "}"]

    static func trimURL(_ raw: String) -> String {
        var s = raw
        while let last = s.last, trailing.contains(last) {
            if last == ")" {
                let opens = s.filter { $0 == "(" }.count
                let closes = s.filter { $0 == ")" }.count
                if opens >= closes { break }
            }
            s.removeLast()
        }
        return s
    }

    /// A URL as written turned into a safe http(s) link, or nil (other schemes, no dotted host, credentials).
    public static func safeLink(_ text: String) -> Link? {
        let candidate = text.lowercased().hasPrefix("www.") ? "https://\(text)" : text
        guard let comps = URLComponents(string: candidate),
              let scheme = comps.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = comps.host, !host.isEmpty, host.contains("."),
              comps.user == nil, comps.password == nil,
              let url = comps.url else { return nil }
        return Link(text: text, href: url.absoluteString, host: host.lowercased())
    }

    /// All distinct http(s)/www links in the text, in order of appearance (deterministic, works offline).
    public static func extractLinks(_ text: String, max: Int = maxLocalLinks) -> [Link] {
        var out: [Link] = []
        var seen = Set<String>()
        for raw in matches(urlRE, in: text) {
            guard let link = safeLink(trimURL(raw)), !seen.contains(link.href) else { continue }
            seen.insert(link.href)
            out.append(link)
            if out.count >= max { break }
        }
        return out
    }

    /// Model links first, then the remaining locally found links, without duplicates.
    public static func mergeLinks(_ model: [Link], _ local: [Link]) -> [Link] {
        let seen = Set(model.map(\.href))
        return model + local.filter { !seen.contains($0.href) }
    }

    // MARK: Numbers

    private static let digitJoin = regex("([0-9])[\\s./()\\-]+(?=[0-9])")
    private static let digitRun = regex("[0-9]{2,}")

    static func digitRuns(_ s: String) -> [String] {
        matches(digitRun, in: replacing(digitJoin, in: s, with: "$1"))
    }

    /// Numbers (2+ digits) in `line` that do not occur in the announcement (phone numbers, times, counts).
    public static func unknownNumbers(line: String, announcement: String) -> [String] {
        let haystack = digitRuns(announcement).joined(separator: "|")
        return digitRuns(line).filter { !haystack.contains($0) }
    }

    // MARK: Output

    private static let unsafeChars = regex("[\\x{0000}-\\x{001F}\\x{007F}\\x{200B}-\\x{200F}\\x{202A}-\\x{202E}\\x{2066}-\\x{2069}]")
    private static let spaces = regex("\\s+")
    private static let bullet = regex("^\\s*(?:[-*•·]|[0-9]+[.)])\\s+")

    static func cutLine(_ s: String) -> String {
        let clean = replacing(spaces, in: replacing(unsafeChars, in: s, with: " "), with: " ")
            .trimmingCharacters(in: .whitespaces)
        guard clean.count > maxLineChars else { return clean }
        let slice = String(clean.prefix(maxLineChars - 1))
        if let sp = slice.lastIndex(of: " "), slice.distance(from: slice.startIndex, to: sp) > Int(Double(maxLineChars) * 0.6) {
            return String(slice[..<sp]).trimmingCharacters(in: .whitespaces) + "…"
        }
        return slice.trimmingCharacters(in: .whitespaces) + "…"
    }

    /// Validates digest model output against spec/prompts/digest.json output_schema. Nil if unusable.
    public static func parseOutput(_ text: String, announcement: String) -> Parsed? {
        guard case let .success(json) = ModelJSON.parse(text), case let .object(obj) = json,
              case let .array(rawLines)? = obj["lines"] else { return nil }

        var lines: [Line] = []
        for case let .string(l) in rawLines {
            let t = cutLine(replacing(bullet, in: l, with: ""))
            guard !t.isEmpty else { continue }
            lines.append(Line(text: t, unknownNumbers: unknownNumbers(line: t, announcement: announcement)))
            if lines.count >= maxLines { break }
        }
        guard !lines.isEmpty else { return nil }

        var links: [Link] = []
        var dropped = 0
        var seen = Set<String>()
        if case let .array(rawLinks)? = obj["links"] {
            for case let .string(l) in rawLinks {
                let raw = l.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !raw.isEmpty else { continue }
                guard raw.count >= 4, announcement.contains(raw), let link = safeLink(raw) else {
                    dropped += 1
                    continue
                }
                if seen.contains(link.href) { continue }
                seen.insert(link.href)
                links.append(link)
                if links.count >= maxModelLinks { break }
            }
        }
        return Parsed(lines: lines, links: links, droppedLinks: dropped)
    }

    /// Prompt variables for spec/prompts/digest.json. The announcement goes into a fenced DATA block.
    public static func promptVars(announcement: String, source: String, lang: Lang) -> [String: String] {
        let src = String(source.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxSourceChars))
        return [
            "lang": Translation.promptName(lang),
            "source": src.isEmpty ? "not given" : src,
            "announcement": String(announcement.prefix(maxAnnouncementChars)),
        ]
    }
}

// MARK: - Translation

public enum Translation {
    /// Translation input is cut at this many characters (output schema allows 2000).
    public static let maxChars = 2_000

    public struct TargetLanguage: Equatable, Hashable, Sendable, Identifiable {
        public let code: String
        /// English name passed to the prompt.
        public let promptName: String
        /// Endonym shown in the picker.
        public let label: String
        public let rtl: Bool
        /// Written in Latin script, so an ASCII-folded SMS line stays readable.
        public let latin: Bool
        public var id: String { code }
    }

    /// Languages family members commonly use in Türkiye (same list as web).
    public static let targets: [TargetLanguage] = [
        .init(code: "tr", promptName: "Turkish", label: "Türkçe", rtl: false, latin: true),
        .init(code: "en", promptName: "English", label: "English", rtl: false, latin: true),
        .init(code: "ar", promptName: "Arabic", label: "العربية", rtl: true, latin: false),
        .init(code: "kmr", promptName: "Kurdish (Kurmanji, Latin script)", label: "Kurdî (Kurmancî)", rtl: false, latin: true),
        .init(code: "fa", promptName: "Persian", label: "فارسی", rtl: true, latin: false),
        .init(code: "ru", promptName: "Russian", label: "Русский", rtl: false, latin: false),
        .init(code: "uk", promptName: "Ukrainian", label: "Українська", rtl: false, latin: false),
        .init(code: "az", promptName: "Azerbaijani", label: "Azərbaycanca", rtl: false, latin: true),
        .init(code: "de", promptName: "German", label: "Deutsch", rtl: false, latin: true),
        .init(code: "fr", promptName: "French", label: "Français", rtl: false, latin: true),
        .init(code: "es", promptName: "Spanish", label: "Español", rtl: false, latin: true),
    ]

    /// Targets usable for the SMS line: Latin script (folding keeps them readable), excluding `lang`.
    public static func smsTargets(excluding lang: Lang) -> [TargetLanguage] {
        targets.filter { $0.latin && $0.code != lang.rawValue }
    }

    public static func target(code: String) -> TargetLanguage {
        targets.first { $0.code == code } ?? targets[1]
    }

    public static func promptName(_ lang: Lang) -> String { lang == .tr ? "Turkish" : "English" }

    /// Prompt variables for spec/prompts/translate.json. The text goes into a fenced DATA block.
    public static func promptVars(text: String, from source: Lang?, to target: TargetLanguage) -> [String: String] {
        [
            "source_lang": source.map(promptName) ?? "auto-detect",
            "target_lang": target.promptName,
            "text": String(text.prefix(maxChars)),
        ]
    }

    public struct Parsed: Equatable, Sendable {
        public let text: String
        /// Codes in the original that are missing or changed in the translation.
        public let missingCodes: [String]
    }

    private static let unsafeChars = regex("[\\x{0000}-\\x{0008}\\x{000B}\\x{000C}\\x{000E}-\\x{001F}\\x{007F}\\x{202A}-\\x{202E}\\x{2066}-\\x{2069}]")

    /// Canonical codes (uppercased) of every valid Iris status code in the text.
    public static func statusCodes(in text: String) -> [String] {
        StatusDecoder.decodeAll(text).map { $0.code.uppercased() }
    }

    /// Validates translate model output against spec/prompts/translate.json output_schema. Nil if unusable.
    public static func parseOutput(_ text: String, original: String) -> Parsed? {
        guard case let .success(json) = ModelJSON.parse(text), case let .object(obj) = json,
              case let .string(raw)? = obj["text"] else { return nil }
        let out = replacing(unsafeChars, in: raw, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !out.isEmpty else { return nil }
        let clipped = out.count > maxChars ? String(out.prefix(maxChars - 1)) + "…" : out
        let kept = Set(statusCodes(in: clipped))
        let missing = StatusDecoder.decodeAll(original).map(\.code).filter { !kept.contains($0.uppercased()) }
        return Parsed(text: clipped, missingCodes: missing)
    }
}

// MARK: - SMS with an optional translated line

/// Builds `<code> <human line>[ / <translated line>]` for one GSM-7 SMS. The code is never translated;
/// the translated line is ASCII-folded and dropped (never truncated) when it does not fit.
public enum StatusSMS {
    /// GSM-7 extension-table characters (two septets each).
    public static let extended: Set<Character> = ["^", "{", "}", "\\", "[", "]", "~", "|"]
    public static let separator = " / "

    public static func septets(_ text: String) -> Int {
        text.reduce(0) { $0 + (extended.contains($1) ? 2 : 1) }
    }

    /// foldAscii, collapse whitespace to single spaces, trim.
    public static func foldLine(_ text: String) -> String {
        Fold.foldAscii(text).split(whereSeparator: { $0 == " " || $0 == "\n" }).joined(separator: " ")
    }

    public enum DropReason: String, Equatable, Sendable {
        /// Nothing left after folding, or the same as the human line.
        case empty
        /// The translation contains a status code or a `|` (only the real code may carry one).
        case containsCode
        /// Folding to ASCII removed too much (non-Latin script).
        case notLatin
        /// Code + human line + translation is over one SMS.
        case tooLong
    }

    public struct Built: Equatable, Sendable {
        public let body: String
        /// The human line was shortened with "..." to fit.
        public let humanTruncated: Bool
        public let translationIncluded: Bool
        public let dropReason: DropReason?
    }

    /// Validates and folds a translated line. Returns the folded line or why it cannot be used.
    public static func foldTranslation(_ translated: String, humanLine: String) -> Result<String, DropReasonError> {
        if translated.contains("|") || !StatusDecoder.decodeAll(translated).isEmpty {
            return .failure(DropReasonError(reason: .containsCode))
        }
        let folded = foldLine(translated)
        let letters = translated.unicodeScalars.filter { CharacterSet.letters.contains($0) }.count
        let keptLetters = folded.unicodeScalars.filter { CharacterSet.letters.contains($0) }.count
        if letters > 0 && Double(keptLetters) < Double(letters) * 0.8 {
            return .failure(DropReasonError(reason: .notLatin))
        }
        guard !folded.isEmpty, folded.lowercased() != foldLine(humanLine).lowercased() else {
            return .failure(DropReasonError(reason: .empty))
        }
        return .success(folded)
    }

    public struct DropReasonError: Error, Equatable, Sendable {
        public let reason: DropReason
    }

    public static func build(code: String, humanLine: String, translatedLine: String? = nil, budget: Int = SMSBody.budget) -> Built {
        // `|` in the code costs two septets, so the budget for SMSBody (which counts characters) shrinks.
        let extra = septets(code) - code.count
        let base = SMSBody.build(code: code, humanLine: humanLine, budget: budget - extra)
        let foldedHuman = foldLine(humanLine)
        let full = foldedHuman.isEmpty ? code : code + " " + foldedHuman
        let truncated = base != full
        guard let translatedLine else {
            return Built(body: base, humanTruncated: truncated, translationIncluded: false, dropReason: nil)
        }
        switch foldTranslation(translatedLine, humanLine: humanLine) {
        case let .failure(e):
            return Built(body: base, humanTruncated: truncated, translationIncluded: false, dropReason: e.reason)
        case let .success(folded):
            let candidate = full + separator + folded
            guard !truncated, !foldedHuman.isEmpty, septets(candidate) <= budget else {
                return Built(body: base, humanTruncated: truncated, translationIncluded: false, dropReason: .tooLong)
            }
            return Built(body: candidate, humanTruncated: false, translationIncluded: true, dropReason: nil)
        }
    }
}
