/// Standard Niemeyer geohash (spec/codec/schema.json#/codec/geohash).
public enum Geohash {
    public struct Box: Equatable, Sendable {
        /// Cell centre.
        public let lat: Double
        public let lon: Double
        /// Half-height / half-width of the cell in degrees.
        public let latErr: Double
        public let lonErr: Double
    }

    /// Encode lat/lon. Returns nil when out of range or not finite.
    public static func encode(lat: Double, lon: Double, precision: Int = CodecConstants.geohashPrecision) -> String? {
        guard lat.isFinite, lon.isFinite, lat >= -90, lat <= 90, lon >= -180, lon <= 180, precision > 0 else { return nil }
        var latMin = -90.0, latMax = 90.0, lonMin = -180.0, lonMax = 180.0
        var hash: [Character] = []
        var bit = 0, ch = 0
        var even = true
        while hash.count < precision {
            if even {
                let mid = (lonMin + lonMax) / 2
                if lon >= mid { ch = (ch << 1) | 1; lonMin = mid } else { ch <<= 1; lonMax = mid }
            } else {
                let mid = (latMin + latMax) / 2
                if lat >= mid { ch = (ch << 1) | 1; latMin = mid } else { ch <<= 1; latMax = mid }
            }
            even.toggle()
            bit += 1
            if bit == 5 {
                hash.append(CodecConstants.geohashAlphabet[ch])
                bit = 0
                ch = 0
            }
        }
        return String(hash)
    }

    static func index(of c: Character) -> Int? {
        CodecConstants.geohashAlphabet.firstIndex(of: c)
    }

    /// True if non-empty and only geohash alphabet chars (case-insensitive, ASCII).
    public static func isValid(_ hash: String) -> Bool {
        let lower = CRC.asciiLower(hash)
        guard !lower.isEmpty else { return false }
        return lower.unicodeScalars.allSatisfy { u in
            u.isASCII && index(of: Character(u)) != nil
        }
    }

    /// Decode a geohash to its cell centre and half-size errors. Nil on invalid chars.
    public static func decode(_ hash: String) -> Box? {
        guard isValid(hash) else { return nil }
        var latMin = -90.0, latMax = 90.0, lonMin = -180.0, lonMax = 180.0
        var even = true
        for c in CRC.asciiLower(hash) {
            let idx = index(of: c)!
            for b in stride(from: 4, through: 0, by: -1) {
                let on = (idx >> b) & 1 == 1
                if even {
                    let mid = (lonMin + lonMax) / 2
                    if on { lonMin = mid } else { lonMax = mid }
                } else {
                    let mid = (latMin + latMax) / 2
                    if on { latMin = mid } else { latMax = mid }
                }
                even.toggle()
            }
        }
        return Box(
            lat: (latMin + latMax) / 2,
            lon: (lonMin + lonMax) / 2,
            latErr: (latMax - latMin) / 2,
            lonErr: (lonMax - lonMin) / 2
        )
    }
}
