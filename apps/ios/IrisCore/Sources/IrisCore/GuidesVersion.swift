import Foundation

/// Result of comparing the guide pack stored on the phone with Remote Config `guides_version`
/// (mirrors apps/android `GuidesVersionCheck`).
public enum GuidesVersionStatus: Equatable, Sendable {
    /// Bundled pack or remote version unknown (pack not loaded, key blank). No notice.
    case unknown
    /// The phone has the announced pack.
    case current(String)
    /// The announced version differs from the pack on this phone. Non-blocking: answers keep quoting the
    /// bundled pack (with its own source and date); the notice only says another pack version exists.
    case differs(bundled: String, latest: String)

    public var differs: Bool {
        if case .differs = self { return true }
        return false
    }
}

public enum GuidesVersionCheck {
    /// Compares versions after trimming; blank or missing sides give `.unknown`.
    public static func compare(bundled: String?, remote: String?) -> GuidesVersionStatus {
        let b = (bundled ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let r = (remote ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if b.isEmpty || r.isEmpty { return .unknown }
        return b == r ? .current(b) : .differs(bundled: b, latest: r)
    }

    /// One status for several bundled packs (e.g. tr and en): the first pack that differs, else `.current`
    /// when the known packs match, else `.unknown`.
    public static func compareAll(bundled: [String?], remote: String?) -> GuidesVersionStatus {
        let results = bundled.map { compare(bundled: $0, remote: remote) }
        if let d = results.first(where: \.differs) { return d }
        if let c = results.first(where: { if case .current = $0 { return true } else { return false } }) { return c }
        return .unknown
    }
}
