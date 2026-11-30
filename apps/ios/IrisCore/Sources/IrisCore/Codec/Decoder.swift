/// Status code decoder (spec/codec/schema.json#/codec/decoder). Works on Unicode scalars.
public enum StatusDecoder {
    private static let pipe: Unicode.Scalar = "|"

    private static func isSepSpace(_ u: Unicode.Scalar) -> Bool {
        switch u.value {
        case 0x20, 0x09, 0x0D, 0x0A, 0x00A0: return true
        default: return false
        }
    }

    private static func isAlnum(_ u: Unicode.Scalar?) -> Bool {
        guard let u else { return false }
        switch u.value {
        case 0x30...0x39, 0x41...0x5A, 0x61...0x7A: return true
        default: return false
        }
    }

    private static func isDigit(_ u: Unicode.Scalar?) -> Bool {
        guard let u else { return false }
        return u.value >= 0x30 && u.value <= 0x39
    }

    private static func isB32(_ u: Unicode.Scalar?) -> Bool {
        guard let u else { return false }
        switch u.value {
        case 0x41...0x5A, 0x61...0x7A, 0x32...0x37: return true
        default: return false
        }
    }

    /// Step 1: whitespace runs (space, tab, CR, LF, NBSP) touching a `|` are removed.
    public static func normalizeSeparators(_ text: String) -> String {
        var out: [Unicode.Scalar] = []
        var skipping = false
        for u in text.unicodeScalars {
            if u == pipe {
                while let last = out.last, isSepSpace(last) { out.removeLast() }
                out.append(u)
                skipping = true
            } else if skipping && isSepSpace(u) {
                continue
            } else {
                skipping = false
                out.append(u)
            }
        }
        var v = String.UnicodeScalarView()
        v.append(contentsOf: out)
        return String(v)
    }

    struct Candidate {
        let version: String
        /// Text between the version digits and `|C` (empty or starting with `|`).
        let body: [Unicode.Scalar]
        let crc: String
    }

    private static func str(_ s: ArraySlice<Unicode.Scalar>) -> String {
        var v = String.UnicodeScalarView()
        v.append(contentsOf: s)
        return String(v)
    }

    static func findCandidates(_ text: String) -> [Candidate] {
        let s = Array(text.unicodeScalars)
        func at(_ i: Int) -> Unicode.Scalar? { i >= 0 && i < s.count ? s[i] : nil }
        var out: [Candidate] = []
        var i = 0
        while i < s.count {
            defer { i += 1 }
            guard s[i] == "I" || s[i] == "i" else { continue }
            if i > 0 && isAlnum(s[i - 1]) { continue }
            var k = i + 1
            while k < s.count && k - (i + 1) < 3 && isDigit(s[k]) { k += 1 }
            guard k != i + 1, at(k) == pipe else { continue }
            var j = k
            while j < s.count {
                let c = s[j]
                if c == "\n" || c == "\r" { break }
                if c == pipe, at(j + 1) == "C" || at(j + 1) == "c", isB32(at(j + 2)), isB32(at(j + 3)), !isAlnum(at(j + 4)) {
                    out.append(Candidate(version: str(s[(i + 1)..<k]), body: Array(s[k..<j]), crc: str(s[(j + 2)..<(j + 4)])))
                    break
                }
                j += 1
            }
        }
        return out
    }

    private static func nameValid(_ v: String) -> Bool {
        let u = Array(v.unicodeScalars)
        guard (1...CodecConstants.nameMax).contains(u.count) else { return false }
        guard u.allSatisfy(Fold.isNameChar), u.first != " ", u.last != " " else { return false }
        for idx in 1..<max(u.count, 1) where u[idx] == " " && u[idx - 1] == " " { return false }
        return true
    }

    static func decodeCandidate(_ c: Candidate) -> Result<DecodedStatus, CodecError> {
        func fail(_ code: CodecErrorCode, _ msg: String) -> Result<DecodedStatus, CodecError> { .failure(CodecError(code, msg)) }
        if c.version != "1" { return fail(.unknownVersion, "unsupported codec version I\(c.version)") }
        if !c.body.allSatisfy({ $0.value >= 0x20 && $0.value <= 0x7E }) { return fail(.malformed, "non-ASCII character inside code") }
        let body = str(c.body[...])
        let prefix = "I\(c.version)\(body)"
        if CRC.crcChars(prefix) != CRC.asciiUpper(c.crc) { return fail(.badCrc, "checksum mismatch") }

        let parts: [String] = body.isEmpty ? [] : body.dropFirst().split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        guard let stateRaw = parts.first else { return fail(.missingField, "state is missing") }
        guard stateRaw.count == 1, let state = StatusState(rawValue: CRC.asciiUpper(stateRaw)) else {
            return fail(.badState, "bad state \"\(stateRaw)\"")
        }
        var fields = StatusFields(state: state, t: "")
        var last = -1
        var haveT = false
        for part in parts.dropFirst() {
            guard let first = part.first else { return fail(.malformed, "empty field") }
            let tag = Character(CRC.asciiUpper(String(first)))
            guard let idx = CodecConstants.fieldOrder.firstIndex(of: tag) else { return fail(.malformed, "unknown field tag \(first)") }
            if idx <= last { return fail(.malformed, "field \(tag) out of order or repeated") }
            last = idx
            let v = String(part.dropFirst())
            switch tag {
            case "P", "J":
                guard v.count == 1, let d = Int(v), (0...9).contains(d), v.allSatisfy(\.isASCII) else { return fail(.outOfRange, "\(tag) must be 0-9") }
                if tag == "P" { fields.people = d } else { fields.injured = d }
            case "B":
                guard v.count == 1, let d = Int(v), (0...3).contains(d) else { return fail(.outOfRange, "B must be 0-3") }
                fields.building = d
            case "N":
                let letters = CRC.asciiUpper(v)
                if letters.isEmpty { return fail(.badNeeds, "empty needs") }
                var seen = Set<Need>()
                for l in letters {
                    guard let n = Need(rawValue: String(l)), !seen.contains(n) else { return fail(.badNeeds, "bad or repeated need \(l)") }
                    seen.insert(n)
                }
                fields.needs = Need.canonical(seen)
            case "G":
                let g = CRC.asciiLower(v)
                guard g.unicodeScalars.count == CodecConstants.geohashPrecision, Geohash.isValid(g) else {
                    return fail(.badGeohash, "G must be 7 geohash chars")
                }
                fields.geohash = g
            case "T":
                guard let m = CodecTime.parseT(v) else { return fail(.badTime, "T must be a valid yyMMddHHmm UTC time") }
                fields.t = CodecTime.toIso(m)
                haveT = true
            case "U":
                guard nameValid(v) else { return fail(.badName, "U must be 1-12 chars of [A-Za-z0-9 .-]") }
                fields.name = v
            default:
                return fail(.malformed, "unknown field tag \(first)")
            }
        }
        if !haveT { return fail(.missingField, "T is required") }
        switch StatusEncoder.encode(fields) {
        case let .success(code): return .success(DecodedStatus(fields: fields, code: code))
        case let .failure(e): return .failure(CodecError(e.code, e.message))
        }
    }

    /// Decode the first valid status code found in `text` (a whole SMS, lowercase, with whitespace/newlines
    /// around `|`, ...). If candidates exist but none is valid, returns the leftmost candidate's error.
    /// No candidate -> NOT_FOUND.
    public static func decode(_ text: String) -> Result<DecodedStatus, CodecError> {
        var first: CodecError?
        for c in findCandidates(normalizeSeparators(text)) {
            switch decodeCandidate(c) {
            case let .success(d): return .success(d)
            case let .failure(e): if first == nil { first = e }
            }
        }
        return .failure(first ?? CodecError(.notFound, "no status code found"))
    }

    /// Decode every valid status code in `text`, left to right (invalid candidates skipped).
    public static func decodeAll(_ text: String) -> [DecodedStatus] {
        findCandidates(normalizeSeparators(text)).compactMap { c in
            if case let .success(d) = decodeCandidate(c) { return d }
            return nil
        }
    }
}

/// Convenience facade over the codec.
public enum StatusCodec {
    public static func encode(_ fields: StatusFields) -> Result<String, CodecError> { StatusEncoder.encode(fields) }
    public static func encode(raw: JSONValue) -> Result<String, CodecError> { StatusEncoder.encode(raw: raw) }
    public static func decode(_ text: String) -> Result<DecodedStatus, CodecError> { StatusDecoder.decode(text) }
    public static func decodeAll(_ text: String) -> [DecodedStatus] { StatusDecoder.decodeAll(text) }
}
