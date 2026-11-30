import Foundation

/// Prompt template as stored in spec/prompts/<id>.json (also served via Remote Config).
public struct PromptTemplate: Codable, Equatable, Sendable {
    public let id: String
    public let version: String
    public let system: String
    public let userTemplate: String
    /// OpenAPI-style schema subset (type, nullable, properties, required, enum, items, min/max...).
    public let outputSchema: JSONValue?

    enum CodingKeys: String, CodingKey {
        case id, version, system
        case userTemplate = "user_template"
        case outputSchema = "output_schema"
    }

    public init(id: String, version: String, system: String, userTemplate: String, outputSchema: JSONValue? = nil) {
        self.id = id
        self.version = version
        self.system = system
        self.userTemplate = userTemplate
        self.outputSchema = outputSchema
    }

    public static func decode(_ data: Data) throws -> PromptTemplate {
        try JSONDecoder().decode(PromptTemplate.self, from: data)
    }
}

public struct PromptRenderError: Error, Equatable, Sendable, CustomStringConvertible {
    public let message: String
    public var description: String { message }
}

/// Prompt rendering with fenced untrusted data (mirrors packages/core/src/prompts.ts).
public enum Prompts {
    public static let dataFenceOpen = "<<<DATA name="
    public static let dataFenceClose = "<<<END DATA>>>"

    private static func regex(_ p: String) -> NSRegularExpression {
        try! NSRegularExpression(pattern: p)
    }

    private static let crlf = regex("\\r\\n?")
    private static let controlChars = regex("[\\x{0000}-\\x{0008}\\x{000B}-\\x{001F}\\x{007F}\\x{202A}-\\x{202E}\\x{2066}-\\x{2069}]")
    private static let ltLookalikes = regex("[\\x{FF1C}\\x{FE64}\\x{2039}\\x{2329}\\x{27E8}\\x{3008}\\x{276E}\\x{02C2}]")
    private static let zeroWidthBetweenLt = regex("<[\\x{200B}-\\x{200D}\\x{2060}\\x{FEFF}]+(?=<)")
    private static let newlines = regex("\\n+")
    private static let unsafeNameChar = regex("[^A-Za-z0-9_-]")
    private static let placeholder = regex("\\{\\{\\s*(data:)?\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}")
    private static let idStrip = regex("[\\[\\]\\s]")
    private static let innerNewline = regex("\\s*\\n\\s*")

    private static func replace(_ re: NSRegularExpression, _ s: String, _ with: String) -> String {
        re.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length),
                                    withTemplate: NSRegularExpression.escapedTemplate(for: with))
    }

    /// Normalise newlines, drop control/bidi chars, fold `<` look-alikes, break every `<<<` run.
    static func neutralise(_ value: String) -> String {
        var s = replace(crlf, value, "\n")
        s = replace(controlChars, s, "")
        s = replace(ltLookalikes, s, "<")
        s = replace(zeroWidthBetweenLt, s, "<")
        // Literal (UTF-16) search like the TS reference: Swift's Character-based `contains` misses "<<<" when a
        // combining mark follows the last "<" (e.g. "<<<\u{0301}END DATA>>>").
        while (s as NSString).range(of: "<<<", options: .literal).location != NSNotFound {
            s = s.replacingOccurrences(of: "<<<", with: "< < <", options: .literal)
        }
        return s
    }

    static func safeName(_ name: String) -> String {
        let replaced = replace(unsafeNameChar, name, "_")
        let n = String(decoding: Array(replaced.utf16.prefix(40)), as: UTF16.self)
        return n.isEmpty ? "data" : n
    }

    /// `<<<DATA name=<name>>>>\n<value>\n<<<END DATA>>>`; the value can never open or close a fence.
    public static func fenceData(name: String, value: String) -> String {
        "\(dataFenceOpen)\(safeName(name))>>>\n\(neutralise(value))\n\(dataFenceClose)"
    }

    static func plainValue(_ value: String) -> String {
        replace(newlines, neutralise(value), " ")
    }

    /// Render a template: `{{name}}` -> neutralised one-line value; `{{data:name}}` -> fenced data
    /// (user template only; in `system` it throws). Missing variables throw. Single pass.
    public static func render(_ template: PromptTemplate, vars: [String: String]) throws -> (system: String, user: String) {
        func fill(_ text: String, inSystem: Bool) throws -> String {
            let ns = text as NSString
            var out = ""
            var last = 0
            for m in placeholder.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
                out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
                let isData = m.range(at: 1).location != NSNotFound
                let name = ns.substring(with: m.range(at: 2))
                guard let value = vars[name] else {
                    throw PromptRenderError(message: "renderPrompt(\(template.id)): missing variable \"\(name)\"")
                }
                if isData {
                    if inSystem {
                        throw PromptRenderError(message: "renderPrompt(\(template.id)): data variable \"\(name)\" not allowed in system")
                    }
                    out += fenceData(name: name, value: value)
                } else {
                    out += plainValue(value)
                }
                last = m.range.location + m.range.length
            }
            out += ns.substring(from: last)
            return out
        }
        return (try fill(template.system, inSystem: true), try fill(template.userTemplate, inSystem: false))
    }

    /// guide_answer `{{data:passages}}`: one passage per line as `[id] text` (inner newlines collapsed).
    public static func formatPassages(_ passages: [Passage]) -> String {
        passages.map { p in
            "[\(replace(idStrip, p.id, ""))] \(AnswerGuard.jsTrim(replace(innerNewline, p.text, " ")))"
        }.joined(separator: "\n")
    }
}
