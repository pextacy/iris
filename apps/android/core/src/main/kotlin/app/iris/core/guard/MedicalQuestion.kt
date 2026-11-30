package app.iris.core.guard

import app.iris.core.retrieval.SearchText

/**
 * Medical-diagnosis routing (docs/PLAN.md section 4). Port of apps/web/src/features/guide/medical.ts; results
 * must match the TypeScript module on the same input.
 *
 * Questions that ask Iris to diagnose a condition, pick a medicine or a dose are not answered from the guide;
 * they get the "call 112" message instead, before any retrieval-driven model call. First-aid "how do I ..."
 * questions ("dış kanama nasıl durdurulur?", "how do I clean a wound?") are NOT caught: the guide's first-aid
 * basics answer those, quoted.
 *
 * Matching runs on core's Turkish-aware raw tokens (ç->c, ı/İ->i, ş->s ...), so "kırık mı" and "KIRIK MI"
 * match the same. Deterministic and offline; heuristic by nature, tuned to err towards routing to 112.
 */
object MedicalQuestion {

    /** A pattern is a sequence of tokens; a token ending in "*" matches as a prefix, "*" alone matches any. */
    private fun p(s: String): List<String> = s.split(" ")

    /** Phrases that on their own ask for a diagnosis, medicine choice or dose. */
    private val DIRECT: List<List<String>> = listOf(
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
    ).map(::p)

    /** Turkish condition words; followed by a question particle they ask "is this condition X?". */
    private val CONDITIONS_TR: List<List<String>> = listOf(
        "kirik*", "kirilmis*", "kirildi*", "krizi*", "inme*", "felc*", "zehirlen*", "enfeksiyon*", "mikrop*",
        "iltihap*", "sepsis*", "tetanos*", "kanser*", "ic kanama*", "beyin sarsinti*", "travma*", "burkul*",
        "cikik*", "yaniginin derece*", "derece yanik*", "olecek",
    ).map(::p)

    /** English condition words; after an opener ("is it", "am I", ...) they ask for a diagnosis. */
    private val CONDITIONS_EN: List<List<String>> = listOf(
        "broken", "fractur*", "sprain*", "dislocat*", "infect*", "sepsis", "septic", "tetanus", "concussion",
        "stroke", "heart attack", "internal bleeding", "poison*", "cancer", "dying", "going to die", "degree burn",
    ).map(::p)

    /** "do I have ...", "does my son have ..." asks for a diagnosis unless it is "do I have to/time/enough ...". */
    private val HAVE_OPENERS: List<List<String>> =
        listOf("do i have", "does he have", "does she have", "does my * have", "do we have").map(::p)

    private val HAVE_NOT_DIAGNOSIS: Set<String> = setOf(
        "to", "time", "enough", "any", "a", "an", "the", "water", "food", "power", "electricity", "signal", "my",
        "our", "everything", "all", "some", "it",
    )

    /** Diagnosis-type words after "do I have (a/an)": "do I have a concussion", "do I have sepsis". */
    private val HAVE_CONDITIONS: List<String> = listOf(
        "concussion", "fractur*", "infect*", "sepsis", "tetanus", "broken", "cancer", "disease*", "illness*",
        "condition", "stroke", "poison*", "internal", "hypotherm*", "shock", "symptom*", "pneumonia", "covid*",
        "flu", "fever",
    )

    /** Turkish question particles after a condition word: "kırık mı", "enfeksiyon mu", "normal mi". */
    private val TR_PARTICLES: Set<String> =
        setOf("mi", "mu", "misin", "miyim", "midir", "mudur", "mudir", "miyiz")

    /** English openers that turn a condition into a diagnosis question. */
    private val EN_OPENERS: List<List<String>> = listOf(
        "is it", "is this", "is that", "is my", "is his", "is her", "are my", "am i", "is he", "is she",
        "could it be", "could this be", "does it look", "do you think", "how do i know if", "how can i tell if",
    ).map(::p)

    private fun tokenMatches(tok: String, pat: String): Boolean = when {
        pat == "*" -> true
        pat.endsWith("*") -> tok.startsWith(pat.dropLast(1))
        else -> tok == pat
    }

    /** Index of the first occurrence of [pat] in [toks] at or after [from], or -1. */
    private fun findPattern(toks: List<String>, pat: List<String>, from: Int = 0): Int {
        var i = from
        while (i + pat.size <= toks.size) {
            if (pat.indices.all { j -> tokenMatches(toks[i + j], pat[j]) }) return i
            i++
        }
        return -1
    }

    private fun conditionPositions(toks: List<String>, conditions: List<List<String>>): List<IntRange> {
        val out = ArrayList<IntRange>()
        for (pat in conditions) {
            var i = findPattern(toks, pat)
            while (i != -1) {
                out.add(i until i + pat.size)
                i = findPattern(toks, pat, i + 1)
            }
        }
        return out
    }

    /**
     * True when [question] asks for a medical diagnosis, a medicine choice or a dose.
     * Works for Turkish and English regardless of the selected guide language.
     */
    fun isMedicalDiagnosisQuestion(question: String): Boolean {
        val toks = SearchText.rawTokens(question)
        if (toks.isEmpty()) return false

        if (DIRECT.any { findPattern(toks, it) != -1 }) return true

        for (opener in HAVE_OPENERS) {
            val at = findPattern(toks, opener)
            if (at == -1) continue
            val after = at + opener.size
            val next = toks.getOrNull(after)
            if (next != null && next !in HAVE_NOT_DIAGNOSIS) return true
            // "do I have a/an ..." -> look at the next couple of words for a condition
            val tail = toks.subList(after, minOf(toks.size, after + 3))
            if (tail.any { tok -> HAVE_CONDITIONS.any { c -> tokenMatches(tok, c) } }) return true
        }

        // Turkish: condition word followed (within two tokens) by a question particle: "kolum kırık mı",
        // "kırılmış olabilir mi".
        for (range in conditionPositions(toks, CONDITIONS_TR)) {
            val end = range.last + 1
            for (k in end until minOf(toks.size, end + 3)) {
                if (toks[k] in TR_PARTICLES) return true
            }
        }

        // English: an opener before a condition word: "is my arm broken", "could it be a stroke", "am I dying".
        val conds = conditionPositions(toks, CONDITIONS_EN)
        if (conds.isNotEmpty()) {
            for (opener in EN_OPENERS) {
                val at = findPattern(toks, opener)
                if (at == -1) continue
                val after = at + opener.size
                if (conds.any { it.first >= after && it.first - after <= 4 }) return true
            }
        }
        return false
    }
}
