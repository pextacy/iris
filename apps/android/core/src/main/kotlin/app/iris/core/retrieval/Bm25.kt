package app.iris.core.retrieval

import kotlin.math.floor
import kotlin.math.ln

/**
 * Deterministic BM25 retrieval over guide passages. Port of packages/core/src/retrieval.ts: same analysis,
 * same scoring order, same tie-break, so Android ranks passages exactly like web and iOS.
 */
object Bm25 {
    /** BM25 parameters fixed by the spec. */
    const val K1 = 1.2
    const val B = 0.75

    /** Defaults mirror spec/remote-config.json (retrieval_top_k, retrieval_threshold). */
    const val DEFAULT_TOP_K = 3
    const val DEFAULT_THRESHOLD = 1.5

    /**
     * Relevance guard defaults, mirroring spec/remote-config.json (retrieval_min_matched_terms,
     * retrieval_min_coverage). A hit is kept only if its score >= threshold AND it passes [passesRelevanceGuard]
     * (>= minMatchedTerms distinct matched query terms, or >= minCoverage of the query terms by count or idf).
     */
    const val DEFAULT_MIN_MATCHED_TERMS = 2
    const val DEFAULT_MIN_COVERAGE = 0.5

    /** Tokenizer: Turkish-aware folding + lowercase, non [a-z0-9] are separators. No stemming/stop words. */
    fun tokenize(text: String): List<String> = SearchText.rawTokens(text)

    /**
     * Index/query analysis: tokenize, drop single-letter tokens (digits are kept) and stop words
     * (the [lang] list, or both when null), then light stemming by [lang].
     */
    fun analyze(text: String, lang: Lang?): List<String> {
        val out = ArrayList<String>()
        for (t in SearchText.rawTokens(text)) {
            if (t.length < 2 && t.none { it in '0'..'9' }) continue
            if (SearchText.isStopword(t, lang)) continue
            out.add(SearchText.stem(t, lang))
        }
        return out
    }

    /** Builds an index over a guide pack. [lang] overrides pack.lang. Section + text are indexed. */
    fun buildIndex(pack: GuidePack, lang: Lang? = null): Bm25Index =
        build(pack.passages, lang ?: pack.language, pack)

    /** Builds an index over a bare passage list ([lang] is needed for stemming). */
    fun buildIndex(passages: List<Passage>, lang: Lang? = null): Bm25Index = build(passages, lang, null)

    private fun build(passages: List<Passage>, lang: Lang?, pack: GuidePack?): Bm25Index {
        val docTokens = ArrayList<List<String>>(passages.size)
        val tf = ArrayList<Map<String, Int>>(passages.size)
        val df = LinkedHashMap<String, Int>()
        val postings = LinkedHashMap<String, MutableList<Int>>()
        var total = 0L

        passages.forEachIndexed { i, p ->
            val toks = analyze("${p.section}\n${p.text}", lang)
            docTokens.add(toks)
            total += toks.size
            val m = LinkedHashMap<String, Int>()
            for (t in toks) m[t] = (m[t] ?: 0) + 1
            tf.add(m)
            for (t in m.keys) {
                df[t] = (df[t] ?: 0) + 1
                postings.getOrPut(t) { ArrayList() }.add(i)
            }
        }

        val n = passages.size
        val idf = HashMap<String, Double>(df.size * 2)
        for ((t, d) in df) idf[t] = ln(1.0 + (n - d + 0.5) / (d + 0.5))

        val sourcesById = LinkedHashMap<String, GuideSource>()
        pack?.sources?.forEach { sourcesById[it.id] = it }

        return Bm25Index(
            passages = passages,
            docTokens = docTokens,
            df = df,
            avgdl = if (n > 0) total.toDouble() / n else 0.0,
            pack = pack,
            lang = lang,
            tf = tf,
            idf = idf,
            postings = postings,
            sourcesById = sourcesById,
        )
    }

    /**
     * BM25 search (idf = ln(1 + (N - df + 0.5) / (df + 0.5))). Query terms are analysed like passages and
     * de-duplicated. Returns up to [topK] hits with score >= [threshold] that pass [passesRelevanceGuard], sorted
     * by score desc then passage id asc. An empty result means "not in the guide" (the caller shows the
     * NOT_IN_GUIDE text).
     *
     * [topK] null or non-finite -> 3; [threshold] null or non-finite -> 1.5; [minMatchedTerms] null or non-finite
     * -> 2 (floored, negative -> 0); [minCoverage] null or non-finite -> 0.5 (Remote Config supplies all four).
     */
    fun search(
        index: Bm25Index,
        query: String,
        topK: Number? = null,
        threshold: Double? = null,
        minMatchedTerms: Number? = null,
        minCoverage: Double? = null,
    ): List<RetrievalHit> {
        val k = sanitizeTopK(topK)
        val minScore = if (threshold != null && threshold.isFinite()) threshold else DEFAULT_THRESHOLD
        val minMatched = sanitizeMinMatched(minMatchedTerms)
        val minCov = if (minCoverage != null && minCoverage.isFinite()) minCoverage else DEFAULT_MIN_COVERAGE
        if (k == 0 || index.passages.isEmpty()) return emptyList()

        val queryTerms = LinkedHashSet(analyze(query, index.lang))
        val terms = queryTerms.filter { index.postings.containsKey(it) }
        if (terms.isEmpty()) return emptyList()
        val queryIdf = queryTermsIdf(index, queryTerms)

        val scores = LinkedHashMap<Int, Double>()
        val matched = HashMap<Int, MutableList<String>>()
        val avgdl = if (index.avgdl != 0.0) index.avgdl else 1.0

        for (term in terms) {
            val idf = index.idf.getValue(term)
            for (i in index.postings.getValue(term)) {
                val f = index.tf[i].getValue(term).toDouble()
                val dl = index.docTokens[i].size.toDouble()
                val s = (idf * (f * (K1 + 1))) / (f + K1 * (1 - B + (B * dl) / avgdl))
                scores[i] = (scores[i] ?: 0.0) + s
                matched.getOrPut(i) { ArrayList() }.add(term)
            }
        }

        val hits = ArrayList<RetrievalHit>()
        for ((i, score) in scores) {
            if (score < minScore) continue
            val m = matched.getValue(i)
            if (!passesRelevanceGuard(m.size, queryTerms.size, sumIdf(index, m), queryIdf, minMatched, minCov)) continue
            val passage = index.passages[i]
            hits.add(
                RetrievalHit(
                    passage = passage,
                    score = score,
                    source = index.sourcesById[passage.sourceId],
                    matchedTerms = matched.getValue(i).toList(),
                )
            )
        }
        hits.sortWith(compareByDescending<RetrievalHit> { it.score }.thenBy { it.passage.id })
        return if (hits.size > k) hits.subList(0, k).toList() else hits
    }

    /**
     * Relevance guard (identical on web, Android, iOS; port of passesRelevanceGuard in packages/core). A hit
     * matched [matchedCount] of the [queryTermCount] distinct analysed query terms (unknown terms included);
     * [matchedIdf] is the idf sum of the matched terms, [queryIdf] the sum over all query terms (unknown terms
     * weigh [unknownTermIdf]). Relevant when matchedCount >= 1 and: matchedCount >= [minMatchedTerms], OR
     * matchedCount / queryTermCount >= [minCoverage], OR matchedIdf / queryIdf >= [minCoverage].
     */
    fun passesRelevanceGuard(
        matchedCount: Int,
        queryTermCount: Int,
        matchedIdf: Double,
        queryIdf: Double,
        minMatchedTerms: Int = DEFAULT_MIN_MATCHED_TERMS,
        minCoverage: Double = DEFAULT_MIN_COVERAGE,
    ): Boolean {
        if (matchedCount < 1 || queryTermCount < 1) return false
        if (matchedCount >= minMatchedTerms) return true
        if (matchedCount.toDouble() / queryTermCount.toDouble() >= minCoverage) return true
        return queryIdf > 0.0 && matchedIdf / queryIdf >= minCoverage
    }

    /** Weight of a query term the index has never seen: idf with df = 0, ln(1 + (N + 0.5) / 0.5). */
    fun unknownTermIdf(index: Bm25Index): Double = ln(1.0 + (index.passages.size + 0.5) / 0.5)

    /** Sum of idf over distinct query terms in query order; unknown terms weigh [unknownTermIdf]. */
    private fun queryTermsIdf(index: Bm25Index, terms: Collection<String>): Double {
        val unknown = unknownTermIdf(index)
        var sum = 0.0
        for (t in terms) sum += index.idf[t] ?: unknown
        return sum
    }

    private fun sumIdf(index: Bm25Index, terms: List<String>): Double {
        var sum = 0.0
        for (t in terms) sum += index.idf.getValue(t)
        return sum
    }

    private fun sanitizeMinMatched(n: Number?): Int {
        if (n == null) return DEFAULT_MIN_MATCHED_TERMS
        val d = n.toDouble()
        if (!d.isFinite()) return DEFAULT_MIN_MATCHED_TERMS
        return maxOf(0.0, floor(d)).toInt()
    }

    private fun sanitizeTopK(k: Number?): Int {
        if (k == null) return DEFAULT_TOP_K
        val d = k.toDouble()
        if (!d.isFinite()) return DEFAULT_TOP_K
        return maxOf(0.0, floor(d)).toInt()
    }
}

/** Precomputed BM25 index (immutable). Build with [Bm25.buildIndex]. */
class Bm25Index internal constructor(
    val passages: List<Passage>,
    /** Analysed terms per passage (same order as passages). */
    val docTokens: List<List<String>>,
    /** Document frequency per term. */
    val df: Map<String, Int>,
    val avgdl: Double,
    val pack: GuidePack?,
    /** Language used for stop words and stemming; null = both stop lists, no stemming. */
    val lang: Lang?,
    /** Term frequencies per passage (same order as passages). */
    val tf: List<Map<String, Int>>,
    val idf: Map<String, Double>,
    /** term -> ascending indexes of passages containing it. */
    val postings: Map<String, List<Int>>,
    val sourcesById: Map<String, GuideSource>,
)

/** One retrieval hit: passage, BM25 score, its source record, and the analysed query terms that matched. */
data class RetrievalHit(
    val passage: Passage,
    val score: Double,
    val source: GuideSource? = null,
    val matchedTerms: List<String> = emptyList(),
)
