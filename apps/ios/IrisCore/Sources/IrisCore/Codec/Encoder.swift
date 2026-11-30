/// Status code encoder (spec/codec/schema.json#/codec/encoder).
/// Field order: I1 | state | P | J | B | N | G | T | U | C. Validation order (first error wins):
/// state, people, injured, building, needs, geohash, t, name.
public enum StatusEncoder {
    /// Encode typed fields. Never throws; returns a `CodecError` on invalid values.
    public static func encode(_ f: StatusFields) -> Result<String, CodecError> {
        do {
            var parts = ["I\(CodecConstants.version)", f.state.rawValue]
            if let p = try digit(f.people, 9, "people") { parts.append("P\(p)") }
            if let j = try digit(f.injured, 9, "injured") { parts.append("J\(j)") }
            if let b = try digit(f.building, 3, "building") { parts.append("B\(b)") }
            let needs = Need.canonical(f.needs)
            if !needs.isEmpty { parts.append("N" + needs.map(\.rawValue).joined()) }
            if let g = try geohashField(f.geohash) { parts.append("G\(g)") }
            parts.append("T" + (try timeField(f.t)))
            if let n = f.name { let v = Fold.foldName(n); if !v.isEmpty { parts.append("U\(v)") } }
            return .success(withCrc(parts.joined(separator: "|")))
        } catch let e as CodecError {
            return .failure(e)
        } catch {
            return .failure(CodecError(.malformed, field: "code", "\(error)"))
        }
    }

    /// Encode untrusted, loosely typed fields (e.g. a parsed JSON object), with the exact type rules of
    /// the reference encoder: numbers must be integers (strings rejected), state must be uppercase, etc.
    public static func encode(raw: JSONValue) -> Result<String, CodecError> {
        guard case let .object(o) = raw else { return .failure(CodecError(.malformed, field: "code", "fields must be an object")) }
        func absent(_ v: JSONValue?) -> Bool { v == nil || v == .null }
        do {
            guard let s = o["state"]?.stringValue, let state = StatusState(rawValue: s) else {
                throw CodecError(.badState, field: "state", "state must be one of S H T I U")
            }
            var parts = ["I\(CodecConstants.version)", state.rawValue]
            for (key, tag, max) in [("people", "P", 9), ("injured", "J", 9), ("building", "B", 3)] {
                let v = o[key]
                if absent(v) { continue }
                guard let n = v?.numberValue, n.rounded() == n, n >= 0, n <= Double(max) else {
                    throw CodecError(.outOfRange, field: key, "\(key) must be an integer 0-\(max)")
                }
                parts.append("\(tag)\(Int(n))")
            }
            var needs: [Need] = []
            if !absent(o["needs"]) {
                guard let arr = o["needs"]?.arrayValue else { throw CodecError(.badNeeds, field: "needs", "needs must be an array") }
                for item in arr {
                    guard let str = item.stringValue, let n = Need(rawValue: str) else {
                        throw CodecError(.badNeeds, field: "needs", "unknown need")
                    }
                    needs.append(n)
                }
            }
            needs = Need.canonical(needs)
            if !needs.isEmpty { parts.append("N" + needs.map(\.rawValue).joined()) }
            if !absent(o["geohash"]) && o["geohash"] != .string("") {
                guard let g = o["geohash"]?.stringValue else {
                    throw CodecError(.badGeohash, field: "geohash", "geohash must be >= 7 geohash chars")
                }
                if let v = try geohashField(g) { parts.append("G\(v)") }
            }
            if absent(o["t"]) || o["t"] == .string("") { throw CodecError(.missingField, field: "t", "t is required") }
            guard let t = o["t"]?.stringValue else { throw CodecError(.badTime, field: "t", "t must be an ISO string") }
            parts.append("T" + (try timeField(t)))
            if !absent(o["name"]) {
                guard let n = o["name"]?.stringValue else { throw CodecError(.badName, field: "name", "name must be a string") }
                let v = Fold.foldName(n)
                if !v.isEmpty { parts.append("U\(v)") }
            }
            return .success(withCrc(parts.joined(separator: "|")))
        } catch let e as CodecError {
            return .failure(e)
        } catch {
            return .failure(CodecError(.malformed, field: "code", "\(error)"))
        }
    }

    /// Append `|C<crc2>` to a prefix. Low-level: does not validate the prefix.
    public static func withCrc(_ prefix: String) -> String {
        "\(prefix)|C\(CRC.crcChars(prefix))"
    }

    private static func digit(_ v: Int?, _ max: Int, _ field: String) throws -> Int? {
        guard let v else { return nil }
        guard v >= 0 && v <= max else { throw CodecError(.outOfRange, field: field, "\(field) must be an integer 0-\(max)") }
        return v
    }

    private static func geohashField(_ g: String?) throws -> String? {
        guard let g, !g.isEmpty else { return nil }
        guard g.unicodeScalars.count >= CodecConstants.geohashPrecision, Geohash.isValid(g) else {
            throw CodecError(.badGeohash, field: "geohash", "geohash must be >= 7 geohash chars")
        }
        return String(CRC.asciiLower(g).prefix(CodecConstants.geohashPrecision))
    }

    private static func timeField(_ t: String) throws -> String {
        if t.isEmpty { throw CodecError(.missingField, field: "t", "t is required") }
        guard let m = CodecTime.parseIsoToUtcMinute(t) else {
            throw CodecError(.badTime, field: "t", "t must be ISO 8601 with Z or offset, 2000-2099 UTC")
        }
        return CodecTime.formatT(m)
    }
}
