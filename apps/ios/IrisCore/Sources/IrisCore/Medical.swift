import Foundation

/// Medical-diagnosis routing (docs/PLAN.md section 4), a port of apps/web/src/features/guide/medical.ts.
///
/// Questions that ask Iris to diagnose a condition, pick a medicine or a dose are not answered from the guide;
/// they get the "call 112" message instead. First-aid "how do I ..." questions ("dış kanama nasıl durdurulur?",
/// "how do I clean a wound?") are NOT caught: the guide's first-aid basics answer those, quoted.
///
/// Matching runs on the Turkish-aware search tokens (`SearchText.rawTokens`: ç->c, ı/İ->i, ş->s ...), so
/// "kırık mı" and "KIRIK MI" match the same. Deterministic and offline; heuristic by nature, tuned to err
/// towards routing to 112. Lists and rules must stay identical to the web reference.
public enum MedicalRouting {
    /// A pattern is a sequence of tokens; a token ending in "*" matches as a prefix, a lone "*" matches any token.
    typealias Pattern = [String]

    private static func p(_ s: String) -> Pattern { s.components(separatedBy: " ") }

    /// Phrases that on their own ask for a diagnosis, medicine choice or dose.
    static let direct: [Pattern] = [
        // Turkish
        "teshis*", "tani", "tanisi", "tani koy*", "hangi ilac*", "ne ilac*", "ilac* doz*", "doz*", "kac mg",
        "kac miligram", "kac tane hap", "kac tane ilac*", "kac hap", "antibiyotik*", "agri kesici",
        "agri kesiciler", "recete*", "ne hastali*", "hangi hastali*", "hastaligim*", "ameliyat* gerek*",
        "ilac* icmeli", "ilac* almali", "ilac* vermeli", "ilac* verebilir", "ilac* alabilir",
        // English
        "diagnos*", "what disease", "which disease", "what illness", "what medicine", "which medicine",
        "what medication", "which medication", "what drug", "which drug", "what pill*", "which pill*", "dosage",
        "dose", "doses", "how many mg", "how many milligrams", "how many pills", "how much medicine",
        "antibiotic*", "painkiller*", "prescri*", "need surgery",
        // Named medicines: any question naming one is a medicine/dose decision.
        "ibuprofen*", "paracetamol*", "parasetamol*", "acetaminophen*", "asetaminofen*", "aspirin*", "tylenol*",
        "advil*", "parol*", "majezik*", "nurofen*", "morphine*", "morfin*", "sedative*", "antihistamin*",
        "take pill*", "take * pill*", "take tablet*", "take * tablet*", "take medicine*", "take * medicine*",
        "take medication*", "take * medication*",
    ].map(p)

    /// Condition words. With a question form ("... mı/mi/mu/mü?" in Turkish, "is it / is this / am I ..." in
    /// English) they ask "is this condition X?", which is a diagnosis.
    static let conditionsTR: [Pattern] = [
        "kirik*", "kirilmis*", "kirildi*", "krizi*", "inme*", "felc*", "zehirlen*", "enfeksiyon*", "mikrop*",
        "iltihap*", "sepsis*", "tetanos*", "kanser*", "ic kanama*", "beyin sarsinti*", "travma*", "burkul*",
        "cikik*", "yaniginin derece*", "derece yanik*", "olecek",
    ].map(p)

    static let conditionsEN: [Pattern] = [
        "broken", "fractur*", "sprain*", "dislocat*", "infect*", "sepsis", "septic", "tetanus", "concussion",
        "stroke", "heart attack", "internal bleeding", "poison*", "cancer", "dying", "going to die", "degree burn",
    ].map(p)

    /// "do I have ...", "does my son have ..." asks for a diagnosis unless it is "do I have to/time/enough ...".
    static let haveOpeners: [Pattern] = ["do i have", "does he have", "does she have", "does my * have", "do we have"].map(p)
    static let haveNotDiagnosis: Set<String> = [
        "to", "time", "enough", "any", "a", "an", "the", "water", "food", "power", "electricity", "signal", "my",
        "our", "everything", "all", "some", "it",
    ]
    /// Diagnosis-type words after "do I have (a/an)": "do I have a concussion", "do I have sepsis".
    static let haveConditions: [String] = [
        "concussion", "fractur*", "infect*", "sepsis", "tetanus", "broken", "cancer", "disease*", "illness*",
        "condition", "stroke", "poison*", "internal", "hypotherm*", "shock", "symptom*", "pneumonia", "covid*",
        "flu", "fever",
    ]

    /// Turkish question particles after a condition word: "kırık mı", "enfeksiyon mu", "normal mi".
    static let trParticles: Set<String> = ["mi", "mu", "misin", "miyim", "midir", "mudur", "mudir", "miyiz"]

    /// English openers that turn a condition into a diagnosis question.
    static let enOpeners: [Pattern] = [
        "is it", "is this", "is that", "is my", "is his", "is her", "are my", "am i", "is he", "is she",
        "could it be", "could this be", "does it look", "do you think", "how do i know if", "how can i tell if",
    ].map(p)

    static func tokenMatches(_ tok: String, _ pat: String) -> Bool {
        if pat == "*" { return true }
        if pat.hasSuffix("*") { return tok.hasPrefix(String(pat.dropLast())) }
        return tok == pat
    }

    /// Index of the first occurrence of `pat` in `toks` at or after `from`, or nil.
    static func findPattern(_ toks: [String], _ pat: Pattern, from: Int = 0) -> Int? {
        guard !pat.isEmpty, from >= 0 else { return nil }
        var i = from
        outer: while i + pat.count <= toks.count {
            for j in 0..<pat.count where !tokenMatches(toks[i + j], pat[j]) {
                i += 1
                continue outer
            }
            return i
        }
        return nil
    }

    static func conditionPositions(_ toks: [String], _ conditions: [Pattern]) -> [(start: Int, end: Int)] {
        var out: [(start: Int, end: Int)] = []
        for pat in conditions {
            var at = findPattern(toks, pat)
            while let i = at {
                out.append((i, i + pat.count))
                at = findPattern(toks, pat, from: i + 1)
            }
        }
        return out
    }

    /// Questions longer than this (UTF-16 units, like the web's `MAX_QUESTION_CHARS`) are cut before the check.
    public static let maxQuestionChars = 500

    /// Web `cleanQuestion`: collapse every whitespace run to one space, trim, cut to `maxQuestionChars`.
    public static func cleanQuestion(_ q: String) -> String {
        let collapsed = q.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        let units = Array(collapsed.utf16)
        guard units.count > maxQuestionChars else { return collapsed }
        // Cut like JS slice; a split surrogate pair decodes to U+FFFD, which tokenizes as a separator.
        return String(decoding: units[0..<maxQuestionChars], as: UTF16.self)
    }

    /// The guide flow's check: `isMedicalDiagnosisQuestion(cleanQuestion(question))`, as web `retrieve` does.
    public static func routesTo112(_ question: String) -> Bool {
        isMedicalDiagnosisQuestion(cleanQuestion(question))
    }

    /// True when the question asks for a medical diagnosis, a medicine choice or a dose.
    /// Works for Turkish and English regardless of the selected guide language.
    public static func isMedicalDiagnosisQuestion(_ question: String) -> Bool {
        let toks = SearchText.rawTokens(question)
        if toks.isEmpty { return false }

        if direct.contains(where: { findPattern(toks, $0) != nil }) { return true }

        for opener in haveOpeners {
            guard let at = findPattern(toks, opener) else { continue }
            let after = at + opener.count
            if after < toks.count, !haveNotDiagnosis.contains(toks[after]) { return true }
            // "do I have a/an ..." -> look at the next couple of words for a condition
            let tail = toks[min(after, toks.count)..<min(toks.count, after + 3)]
            if tail.contains(where: { tok in haveConditions.contains { tokenMatches(tok, $0) } }) { return true }
        }

        // Turkish: condition word followed (within two tokens) by a question particle: "kolum kırık mı",
        // "kırılmış olabilir mi".
        for c in conditionPositions(toks, conditionsTR) {
            var k = c.end
            while k < min(toks.count, c.end + 3) {
                if trParticles.contains(toks[k]) { return true }
                k += 1
            }
        }

        // English: an opener before a condition word: "is my arm broken", "could it be a stroke", "am I dying".
        let conds = conditionPositions(toks, conditionsEN)
        if !conds.isEmpty {
            for opener in enOpeners {
                guard let at = findPattern(toks, opener) else { continue }
                let after = at + opener.count
                if conds.contains(where: { $0.start >= after && $0.start - after <= 4 }) { return true }
            }
        }
        return false
    }
}
