/// ASCII folding (spec/codec/schema.json#/codec/folding). Operates on Unicode scalars, no normalisation.
public enum Fold {
    /// Mirrors spec/codec/schema.json#/codec/folding/table exactly (112 entries).
    public static let table: [UInt32: String] = [
        // Turkish
        0x00E7: "c", 0x00C7: "C", 0x011F: "g", 0x011E: "G", 0x0131: "i", 0x0130: "I",
        0x00F6: "o", 0x00D6: "O", 0x015F: "s", 0x015E: "S", 0x00FC: "u", 0x00DC: "U",
        0x00E2: "a", 0x00C2: "A", 0x00EE: "i", 0x00CE: "I", 0x00FB: "u", 0x00DB: "U",
        // Kurdish / Azerbaijani
        0x00EA: "e", 0x00CA: "E", 0x0259: "e", 0x018F: "E",
        // Common Latin
        0x00E0: "a", 0x00E1: "a", 0x00E4: "a", 0x00E3: "a", 0x00E5: "a", 0x0101: "a",
        0x00C0: "A", 0x00C1: "A", 0x00C4: "A", 0x00C3: "A", 0x00C5: "A", 0x0100: "A",
        0x00E8: "e", 0x00E9: "e", 0x00EB: "e", 0x0113: "e",
        0x00C8: "E", 0x00C9: "E", 0x00CB: "E", 0x0112: "E",
        0x00EC: "i", 0x00ED: "i", 0x00EF: "i", 0x012B: "i",
        0x00CC: "I", 0x00CD: "I", 0x00CF: "I", 0x012A: "I",
        0x00F2: "o", 0x00F3: "o", 0x00F4: "o", 0x00F5: "o", 0x00F8: "o", 0x014D: "o",
        0x00D2: "O", 0x00D3: "O", 0x00D4: "O", 0x00D5: "O", 0x00D8: "O", 0x014C: "O",
        0x00F9: "u", 0x00FA: "u", 0x016B: "u", 0x00D9: "U", 0x00DA: "U", 0x016A: "U",
        0x00F1: "n", 0x00D1: "N", 0x00FD: "y", 0x00FF: "y", 0x00DD: "Y",
        0x00DF: "ss", 0x00E6: "ae", 0x00C6: "AE", 0x0153: "oe", 0x0152: "OE", 0x0142: "l", 0x0141: "L",
        0x015B: "s", 0x015A: "S", 0x017A: "z", 0x0179: "Z", 0x017C: "z", 0x017B: "Z",
        0x0107: "c", 0x0106: "C", 0x0144: "n", 0x0143: "N",
        0x010D: "c", 0x010C: "C", 0x0161: "s", 0x0160: "S", 0x017E: "z", 0x017D: "Z",
        // Punctuation / spaces
        0x00A0: " ", 0x2007: " ", 0x202F: " ", 0x0009: " ",
        0x2018: "'", 0x2019: "'", 0x201A: "'", 0x2032: "'",
        0x201C: "\"", 0x201D: "\"", 0x201E: "\"",
        0x2013: "-", 0x2014: "-", 0x2212: "-",
        0x2026: "...", 0x00B7: ".",
    ]

    /// Fold arbitrary text to SMS-safe ASCII. Per scalar: table hit -> replacement; else kept if
    /// 0x20-0x7E or LF; everything else (CR, controls, combining marks, emoji, other non-ASCII) dropped.
    public static func foldAscii(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        for u in text.unicodeScalars {
            if let mapped = table[u.value] {
                out.append(contentsOf: mapped.unicodeScalars)
            } else if (u.value >= 0x20 && u.value <= 0x7E) || u.value == 0x0A {
                out.append(u)
            }
        }
        return String(out)
    }

    static func isNameChar(_ u: Unicode.Scalar) -> Bool {
        switch u.value {
        case 0x41...0x5A, 0x61...0x7A, 0x30...0x39, 0x20, 0x2E, 0x2D: return true
        default: return false
        }
    }

    /// Fold a display name into the `U` field value:
    /// foldAscii, LF -> space, drop chars outside [A-Za-z0-9 .-], collapse space runs + trim,
    /// first 12 chars, trim trailing spaces. May return "" (field then omitted).
    public static func foldName(_ raw: String) -> String {
        var kept: [Unicode.Scalar] = []
        for u in foldAscii(raw).unicodeScalars {
            let c: Unicode.Scalar = u.value == 0x0A ? " " : u
            if isNameChar(c) {
                if c == " " && (kept.isEmpty || kept.last == " ") { continue } // collapse + trim leading
                kept.append(c)
            }
        }
        while kept.last == " " { kept.removeLast() }
        var head = Array(kept.prefix(CodecConstants.nameMax))
        while head.last == " " { head.removeLast() }
        var out = String.UnicodeScalarView()
        out.append(contentsOf: head)
        return String(out)
    }

    /// ASCII-lowercase(foldAscii(text)). Turkish-aware: I, İ, ı and i all become i.
    public static func foldForSearch(_ text: String) -> String {
        CRC.asciiLower(foldAscii(text))
    }
}
