import Foundation
import IrisCore

/// Deterministic fallback when no AI model can run (no Apple Intelligence and no cloud).
///
/// It only pre-fills the review form from obvious keywords (Turkish and English); the user checks
/// every field before anything is encoded. It never guesses a name or a location.
enum KeywordExtractor {
    struct Result: Equatable {
        var state: StatusState?
        var people: Int?
        var injured: Int?
        var building: Int?
        var needs: Set<Need> = []

        var isEmpty: Bool {
            state == nil && people == nil && injured == nil && building == nil && needs.isEmpty
        }
    }

    static func extract(_ text: String) -> Result {
        // Turkish-aware ASCII folding + lowercase ("İyiyim" -> "iyiyim", "çöktü" -> "coktu").
        let folded = Fold.foldForSearch(text)
        let words = folded.split(whereSeparator: { !($0.isLetter || $0.isNumber || $0 == "'") }).map(String.init)
        let wordSet = Set(words)
        let joined = " " + words.joined(separator: " ") + " "

        func hasWord(_ list: [String]) -> Bool { list.contains { wordSet.contains($0) } }
        func hasPrefix(_ list: [String]) -> Bool { list.contains { p in words.contains { $0.hasPrefix(p) } } }
        func hasPhrase(_ list: [String]) -> Bool { list.contains { joined.contains(" \($0) ") } }

        var r = Result()

        // State, precedence T > I > H > S (same as spec/prompts/status_extract.json).
        let trapped = hasPrefix(["enkaz", "sikist", "mahsur"]) || hasWord(["trapped", "stuck", "rubble"])
            || hasPhrase(["altinda kaldim", "altinda kaldik", "cikamiyorum", "cikamiyoruz", "can't get out", "cannot get out"])
        let injured = hasPrefix(["yarali", "yaralan", "kaniyor", "kirildi"]) || hasWord(["injured", "hurt", "bleeding", "wounded"])
        let help = hasPrefix(["yardim", "imdat"]) || hasWord(["help", "sos"]) || hasPhrase(["need help"])
        let safe = hasPrefix(["iyiyim", "iyiyiz", "guvende", "saglamim", "saglamiz"]) || hasWord(["safe", "fine", "ok", "okay"])
            || hasPhrase(["i'm ok", "im ok", "i am ok", "we are ok", "we're ok", "i'm fine", "we are fine", "all good"])
        if trapped { r.state = .trapped }
        else if injured { r.state = .injured }
        else if help { r.state = .needHelp }
        else if safe { r.state = .safe }

        // Building.
        if hasPrefix(["coktu", "yikildi", "yikik"]) || hasWord(["collapsed"]) {
            r.building = 2
        } else if hasPrefix(["hasar", "catlak", "catladi"]) || hasWord(["damaged", "cracked", "cracks"]) {
            r.building = 1
        } else if hasPrefix(["disarida", "sokakta", "parkta", "bahcede", "toplanma"]) || hasWord(["outside", "outdoors"])
                    || hasPhrase(["in the street", "in the park"]) {
            r.building = 3
        } else if hasPhrase(["bina saglam", "binamiz saglam", "building ok", "building is ok", "building is fine"]) {
            r.building = 0
        }

        // Needs (trapped implies rescue).
        // Bare "su" is skipped: folded "şu" ("this") is also "su".
        if hasWord(["suya", "suyu", "suyumuz", "water"]) || hasPhrase(["su lazim", "su yok", "su ihtiyaci", "su gerek", "su bitti"]) {
            r.needs.insert(.water)
        }
        if hasPrefix(["yemek", "yiyecek", "ekmek", "gida"]) || hasWord(["food", "hungry"]) { r.needs.insert(.food) }
        if hasPrefix(["ilac", "insulin", "medicine", "medication"]) { r.needs.insert(.medicine) }
        if hasPrefix(["cadir", "battaniye", "barinak", "shelter", "tent", "blanket"]) { r.needs.insert(.shelter) }
        if hasPrefix(["sarj", "powerbank", "charger", "charging"]) || hasPhrase(["power bank", "battery low", "sarjim bitiyor"]) {
            r.needs.insert(.charging)
        }
        if hasPrefix(["kurtarma", "rescue"]) || trapped { r.needs.insert(.rescue) }

        // Simple counts: "2 kisi" / "2 people" (others with me), "1 yarali" / "1 injured".
        r.people = firstCount(in: words, before: ["kisi", "kisiyle", "people", "persons", "person", "others"])
        r.injured = firstCount(in: words, before: ["yarali", "injured", "hurt"])
        if r.state == nil && (r.injured ?? 0) > 0 { r.state = .injured }
        return r
    }

    /// A single digit 0-9 directly followed by one of the given words.
    private static func firstCount(in words: [String], before units: [String]) -> Int? {
        guard words.count > 1 else { return nil }
        for i in 0..<(words.count - 1) {
            if let n = Int(words[i]), (0...9).contains(n), units.contains(where: { words[i + 1].hasPrefix($0) }) {
                // "3 kisiyiz" = "we are 3", i.e. 2 others with the writer.
                if words[i + 1].hasPrefix("kisiyiz") { return max(0, n - 1) }
                return n
            }
        }
        return nil
    }
}
