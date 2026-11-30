/// Codec constants (spec/codec/schema.json#/codec).
public enum CodecConstants {
    public static let version = 1
    /// Tagged fields after the state, in mandatory order. `C` (CRC) is always last.
    public static let fieldOrder: [Character] = ["P", "J", "B", "N", "G", "T", "U"]
    public static let nameMax = 12
    public static let geohashPrecision = 7
    public static let codeMaxLength = 60
    /// RFC 4648 base32 alphabet (the 2 CRC chars).
    public static let base32Alphabet: [Character] = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
    /// Standard geohash alphabet.
    public static let geohashAlphabet: [Character] = Array("0123456789bcdefghjkmnpqrstuvwxyz")
}

public enum CRC {
    /// CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no reflection, xorout 0. Check: "123456789" -> 0x29B1.
    /// Each Unicode scalar contributes its low byte (input is expected to be ASCII).
    public static func crc16CcittFalse(_ ascii: String) -> UInt16 {
        var crc: UInt16 = 0xFFFF
        for s in ascii.unicodeScalars {
            crc ^= UInt16(UInt8(truncatingIfNeeded: s.value)) << 8
            for _ in 0..<8 {
                crc = (crc & 0x8000) != 0 ? (crc << 1) ^ 0x1021 : crc << 1
            }
        }
        return crc
    }

    /// ASCII-only uppercase (a-z -> A-Z); every other scalar is unchanged.
    public static func asciiUpper(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            if u.value >= 0x61 && u.value <= 0x7A {
                out.append(Unicode.Scalar(u.value - 0x20)!)
            } else {
                out.append(u)
            }
        }
        return String(out)
    }

    /// ASCII-only lowercase (A-Z -> a-z); every other scalar is unchanged.
    public static func asciiLower(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            if u.value >= 0x41 && u.value <= 0x5A {
                out.append(Unicode.Scalar(u.value + 0x20)!)
            } else {
                out.append(u)
            }
        }
        return String(out)
    }

    /// The 2 CRC chars for a code prefix (everything before `|C`).
    /// v = crc16(asciiUpper(prefix)) >> 6; chars = ALPHA[(v >> 5) & 31] + ALPHA[v & 31].
    public static func crcChars(_ prefix: String) -> String {
        let v = Int(crc16CcittFalse(asciiUpper(prefix)) >> 6)
        let a = CodecConstants.base32Alphabet
        return String([a[(v >> 5) & 31], a[v & 31]])
    }
}
