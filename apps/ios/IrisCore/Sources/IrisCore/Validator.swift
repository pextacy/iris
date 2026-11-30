import Foundation

/// Validation of untrusted status fields (mirrors packages/core/src/validator.ts).
public enum StatusValidator {
    public struct ValidationError: Equatable, Sendable {
        /// Field path, e.g. "people", "needs[2]", "t".
        public let field: String
        /// Machine code aligned with codec errors (OUT_OF_RANGE, BAD_STATE, ...).
        public let code: String
        public let message: String
    }

    public struct ValidationResult: Equatable, Sendable {
        public let ok: Bool
        /// Present when ok: normalised fields ready for the encoder.
        public let fields: StatusFields?
        public let errors: [ValidationError]
    }

    private enum IntParse { case absent, invalid, value(Int) }

    private static func isAbsent(_ v: JSONValue?) -> Bool { v == nil || v == .null }

    /// JSON integer, or a string holding only 1-3 decimal digits (small models sometimes quote numbers).
    private static func toInt(_ v: JSONValue?) -> IntParse {
        guard let v, v != .null else { return .absent }
        switch v {
        case let .number(n):
            return n.isFinite && n.rounded() == n ? .value(n.magnitude > 1e9 ? 1_000_000_000 : Int(n)) : .invalid
        case let .string(raw):
            let s = AnswerGuard.jsTrim(raw)
            if s.isEmpty || s.lowercased() == "null" { return .absent }
            let u = Array(s.utf8)
            guard (1...3).contains(u.count), u.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }), let n = Int(s) else { return .invalid }
            return .value(n)
        default:
            return .invalid
        }
    }

    /// Validate untrusted input (typically model JSON for spec/prompts/status_extract.json) into StatusFields.
    /// state in S H T I U (trimmed, case-insensitive); people/injured 0-9 or null; building 0-3 or null
    /// (digit strings accepted, never clamped); needs array (or a string such as "WF") of W F M X C E,
    /// deduped and canonical; any `geohash` in `raw` is ignored, pass `geohash` for a user-added location;
    /// t ISO 8601, defaults to `now`; name folded with foldName. Unknown keys ignored. Never throws.
    public static func validate(_ raw: JSONValue, now: String? = nil, geohash: String? = nil) -> ValidationResult {
        var errors: [ValidationError] = []
        func err(_ f: String, _ c: String, _ m: String) { errors.append(ValidationError(field: f, code: c, message: m)) }

        guard case let .object(r) = raw else {
            return ValidationResult(ok: false, fields: nil, errors: [ValidationError(field: "", code: "MALFORMED", message: "status must be a JSON object")])
        }

        // state
        var state: StatusState?
        if isAbsent(r["state"]) {
            err("state", "MISSING_FIELD", "state is required")
        } else if let s = r["state"]?.stringValue, let st = StatusState(rawValue: AnswerGuard.jsTrim(s).uppercased()) {
            state = st
        } else {
            err("state", "BAD_STATE", "state must be one of S H T I U")
        }

        // people / injured / building
        func intField(_ key: String, _ max: Int) -> Int? {
            switch toInt(r[key]) {
            case .absent: return nil
            case let .value(n) where n >= 0 && n <= max: return n
            default:
                err(key, "OUT_OF_RANGE", "\(key) must be an integer 0-\(max) or null")
                return nil
            }
        }
        let people = intField("people", 9)
        let injured = intField("injured", 9)
        let building = intField("building", 3)

        // needs
        var needs: [Need] = []
        if !isAbsent(r["needs"]) {
            var list: [JSONValue]?
            if let a = r["needs"]?.arrayValue {
                list = a
            } else if let s = r["needs"]?.stringValue {
                list = s.unicodeScalars
                    .filter { !(AnswerGuard.isJSWhitespace(UInt16(truncatingIfNeeded: $0.value)) && $0.value <= 0xFFFF) && $0 != "," }
                    .map { .string(String(Character($0))) }
            }
            if let list {
                var seen = Set<Need>()
                for (i, item) in list.enumerated() {
                    if let s = item.stringValue, let n = Need(rawValue: AnswerGuard.jsTrim(s).uppercased()) {
                        seen.insert(n)
                    } else {
                        err("needs[\(i)]", "BAD_NEEDS", "unknown need")
                    }
                }
                needs = Need.canonical(seen)
            } else {
                err("needs", "BAD_NEEDS", "needs must be an array of W F M X C E")
            }
        }

        // geohash: app-provided only
        var gh: String?
        if let g = geohash, !g.isEmpty {
            if g.unicodeScalars.count >= CodecConstants.geohashPrecision && Geohash.isValid(g) {
                gh = String(CRC.asciiLower(g).prefix(CodecConstants.geohashPrecision))
            } else {
                err("geohash", "BAD_GEOHASH", "geohash must be at least 7 geohash characters")
            }
        }

        // t
        var t: String?
        let rawT = r["t"]
        if !isAbsent(rawT) && rawT != .string("") {
            if let s = rawT?.stringValue, let m = CodecTime.parseIsoToUtcMinute(AnswerGuard.jsTrim(s)) {
                t = CodecTime.toIso(m)
            } else {
                err("t", "BAD_TIME", "t must be ISO 8601 with Z or an offset, years 2000-2099 UTC")
            }
        } else if let now, !now.isEmpty {
            if let m = CodecTime.parseIsoToUtcMinute(now) {
                t = CodecTime.toIso(m)
            } else {
                err("t", "BAD_TIME", "now must be ISO 8601 with Z or an offset, years 2000-2099 UTC")
            }
        } else {
            err("t", "MISSING_FIELD", "t is required")
        }

        // name
        var name: String?
        if !isAbsent(r["name"]) {
            if let s = r["name"]?.stringValue {
                let folded = Fold.foldName(s)
                if !folded.isEmpty { name = folded }
            } else {
                err("name", "BAD_NAME", "name must be a string or null")
            }
        }

        guard errors.isEmpty, let state, let t else { return ValidationResult(ok: false, fields: nil, errors: errors) }
        let fields = StatusFields(state: state, people: people, injured: injured, building: building,
                                  needs: needs, geohash: gh, t: t, name: name)
        return ValidationResult(ok: true, fields: fields, errors: [])
    }

    /// Validate and also take `t` from a Date (composer send time).
    public static func validate(_ raw: JSONValue, now: Date, geohash: String? = nil) -> ValidationResult {
        validate(raw, now: CodecTime.isoMinute(from: now), geohash: geohash)
    }
}

/// Tolerant JSON extraction from model output (mirrors parseModelJson in packages/core/src/validator.ts).
public enum ModelJSON {
    static let maxParseChars = 200_000

    static func tryParse(_ s: String) -> JSONValue? {
        guard let data = s.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else { return nil }
        return JSONValue(any: obj)
    }

    private static func isContainer(_ v: JSONValue) -> Bool {
        switch v {
        case .array, .object: return true
        default: return false
        }
    }

    /// Index just past the bracket matching the one at `start`, honouring string literals; -1 if unbalanced.
    static func balancedEnd(_ u: [UInt16], _ start: Int) -> Int {
        var stack: [UInt16] = []
        var inString = false, escaped = false
        var i = start
        while i < u.count {
            let ch = u[i]
            defer { i += 1 }
            if inString {
                if escaped { escaped = false } else if ch == 0x5C { escaped = true } else if ch == 0x22 { inString = false }
                continue
            }
            switch ch {
            case 0x22: inString = true
            case 0x7B: stack.append(0x7D)
            case 0x5B: stack.append(0x5D)
            case 0x7D, 0x5D:
                if stack.popLast() != ch { return -1 }
                if stack.isEmpty { return i + 1 }
            default: break
            }
        }
        return -1
    }

    static func extractFirstJson(_ text: String) -> JSONValue? {
        let u = Array(text.utf16)
        for i in u.indices where u[i] == 0x7B || u[i] == 0x5B {
            let end = balancedEnd(u, i)
            if end == -1 { continue }
            if let v = tryParse(String(decoding: u[i..<end], as: UTF16.self)), isContainer(v) { return v }
        }
        return nil
    }

    /// Parse model output as JSON: (1) whole text (BOM/whitespace trimmed); (2) each ``` fenced block;
    /// (3) first balanced {...}/[...] that parses. Bare scalars only in step 1. Never evaluates code.
    public static func parse(_ text: String) -> Result<JSONValue, CodecError> {
        var s = text
        if s.hasPrefix("\u{FEFF}") { s.removeFirst() }
        s = AnswerGuard.jsTrim(s)
        if s.isEmpty { return .failure(CodecError(.malformed, "empty model output")) }
        if s.utf16.count > maxParseChars { s = String(decoding: Array(s.utf16.prefix(maxParseChars)), as: UTF16.self) }
        if let whole = tryParse(s) { return .success(whole) }

        if let re = try? NSRegularExpression(pattern: "```[ \\t]*([A-Za-z0-9_-]*)[ \\t]*\\r?\\n?([\\s\\S]*?)```") {
            let ns = s as NSString
            for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
                let r = m.range(at: 2)
                let body = r.location == NSNotFound ? "" : AnswerGuard.jsTrim(ns.substring(with: r))
                if body.isEmpty { continue }
                if let direct = tryParse(body), isContainer(direct) { return .success(direct) }
                if let inner = extractFirstJson(body) { return .success(inner) }
            }
        }
        if let found = extractFirstJson(s) { return .success(found) }
        return .failure(CodecError(.malformed, "no JSON object found in model output"))
    }
}
