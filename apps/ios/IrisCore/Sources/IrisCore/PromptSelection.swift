import Foundation

/// Where a prompt template came from.
public enum PromptOrigin: String, Equatable, Sendable {
    case bundled
    case remote
}

/// Pure rules for accepting a Remote Config prompt template (`prompt_<id>`, JSON in the spec/prompts format).
/// Mirrors apps/android `PromptSelection`.
///
/// A remote template replaces the bundled one only when ALL of these hold:
///  - `prompts_version` is a dotted number strictly newer than the bundled template's `version`;
///  - the remote JSON decodes as a `PromptTemplate` whose `id` equals the requested id;
///  - `system` and `user_template` are non-blank, and `system` has no `{{data:...}}` placeholder;
///  - `user_template` keeps at least one `{{data:...}}` fence and uses only placeholders the bundled template uses
///    (so untrusted text stays fenced and rendering never misses a variable);
///  - `output_schema` is identical to the bundled one (callers validate replies against the same schema).
/// Anything else falls back to the bundled file.
public enum PromptSelection {
    private static let placeholder = try! NSRegularExpression(pattern: "\\{\\{\\s*(data:)?\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}")
    private static let numericVersion = try! NSRegularExpression(pattern: "^\\d+(\\.\\d+)*$")

    private static func isNumeric(_ s: String) -> Bool {
        numericVersion.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil
    }

    /// Compares dotted numeric versions ("2" > "1.9", "1.10" > "1.9", "1.0" == "1").
    /// Returns nil when either side is not a dotted number, so a malformed version is never "newer".
    public static func compareVersions(_ a: String, _ b: String) -> Int? {
        let x = a.trimmingCharacters(in: .whitespaces)
        let y = b.trimmingCharacters(in: .whitespaces)
        guard isNumeric(x), isNumeric(y) else { return nil }
        func parts(_ s: String) -> [String] {
            s.split(separator: ".").map { part in
                let t = part.drop(while: { $0 == "0" })
                return t.isEmpty ? "0" : String(t)
            }
        }
        let xs = parts(x), ys = parts(y)
        for i in 0..<max(xs.count, ys.count) {
            let p = i < xs.count ? xs[i] : "0"
            let q = i < ys.count ? ys[i] : "0"
            // Length first, then digits: unbounded integers never overflow.
            if p.count != q.count { return p.count < q.count ? -1 : 1 }
            if p != q { return p < q ? -1 : 1 }
        }
        return 0
    }

    public static func isNewer(_ remote: String, than bundled: String) -> Bool {
        (compareVersions(remote, bundled) ?? 0) > 0
    }

    struct Placeholders {
        var data: Set<String> = []
        var plain: Set<String> = []
    }

    static func placeholders(_ text: String) -> Placeholders {
        var out = Placeholders()
        let ns = text as NSString
        for m in placeholder.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            let name = ns.substring(with: m.range(at: 2))
            if m.range(at: 1).location != NSNotFound { out.data.insert(name) } else { out.plain.insert(name) }
        }
        return out
    }

    /// Decodes a spec/prompts JSON text, or nil.
    public static func template(_ text: String?) -> PromptTemplate? {
        guard let text, let data = text.data(using: .utf8) else { return nil }
        return try? PromptTemplate.decode(data)
    }

    /// True when `remote` is a valid replacement for `bundled` for prompt `id` (version not considered).
    public static func isValidReplacement(id: String, remote: PromptTemplate, bundled: PromptTemplate) -> Bool {
        guard remote.id == id else { return false }
        let system = remote.system.trimmingCharacters(in: .whitespacesAndNewlines)
        let user = remote.userTemplate.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !system.isEmpty, !user.isEmpty else { return false }
        let remoteSystem = placeholders(remote.system)
        guard remoteSystem.data.isEmpty else { return false }
        let remoteUser = placeholders(remote.userTemplate)
        guard !remoteUser.data.isEmpty else { return false }
        let bundledSystem = placeholders(bundled.system)
        let bundledUser = placeholders(bundled.userTemplate)
        guard remoteUser.data.isSubset(of: bundledUser.data) else { return false }
        let allowedPlain = bundledUser.plain.union(bundledSystem.plain)
        guard remoteUser.plain.union(remoteSystem.plain).isSubset(of: allowedPlain) else { return false }
        return remote.outputSchema == bundled.outputSchema
    }

    /// Picks the template for `id`. The remote one wins only when `remotePromptsVersion` is newer than the
    /// bundled template's version and `isValidReplacement` holds; otherwise the bundled one is returned.
    public static func select(
        id: String,
        remotePromptsVersion: String,
        remoteText: String?,
        bundled: PromptTemplate?
    ) -> (template: PromptTemplate?, origin: PromptOrigin) {
        guard let bundled else { return (nil, .bundled) }
        guard isNewer(remotePromptsVersion, than: bundled.version),
              let remote = template(remoteText),
              isValidReplacement(id: id, remote: remote, bundled: bundled)
        else { return (bundled, .bundled) }
        return (remote, .remote)
    }
}
