import Foundation

/// A retrieval hit: passage, BM25 score, its source, and the analysed query terms it matched.
public struct RetrievalHit: Equatable, Sendable {
    public let passage: Passage
    public let score: Double
    public let source: GuideSource?
    public let matchedTerms: [String]

    public init(passage: Passage, score: Double, source: GuideSource? = nil, matchedTerms: [String] = []) {
        self.passage = passage
        self.score = score
        self.source = source
        self.matchedTerms = matchedTerms
    }
}

/// Deterministic BM25 retrieval over guide passages (mirrors packages/core/src/retrieval.ts).
public struct BM25Index: Sendable {
    public static let k1 = 1.2
    public static let b = 0.75
    /// Defaults mirror spec/remote-config.json (retrieval_top_k, retrieval_threshold).
    public static let defaultTopK = 3
    public static let defaultThreshold = 1.5
    /// Relevance guard defaults, mirroring spec/remote-config.json (retrieval_min_matched_terms,
    /// retrieval_min_coverage). A hit is kept only if its score >= threshold AND it passes `passesRelevanceGuard`
    /// (>= minMatchedTerms distinct matched query terms, or >= minCoverage of the query terms by count or idf).
    public static let defaultMinMatchedTerms = 2
    public static let defaultMinCoverage = 0.5

    public let passages: [Passage]
    /// Language for stop words and stemming; nil = both stop lists, no stemming.
    public let lang: Lang?
    public let docLengths: [Int]
    public let tf: [[String: Int]]
    public let df: [String: Int]
    public let idf: [String: Double]
    /// term -> ascending passage indexes.
    public let postings: [String: [Int]]
    public let avgdl: Double
    public let sourcesById: [String: GuideSource]

    /// Index a pack (lang from the pack unless overridden). Section + text are indexed.
    public init(pack: GuidePack, lang: Lang? = nil) {
        self.init(passages: pack.passages, lang: lang ?? pack.lang, sources: pack.sources)
    }

    /// Index a bare passage list (pass `lang` to get stemming).
    public init(passages: [Passage], lang: Lang? = nil, sources: [GuideSource] = []) {
        self.passages = passages
        self.lang = lang
        var docLengths: [Int] = []
        var tf: [[String: Int]] = []
        var df: [String: Int] = [:]
        var postings: [String: [Int]] = [:]
        var total = 0
        for (i, p) in passages.enumerated() {
            let toks = SearchText.analyze("\(p.section)\n\(p.text)", lang: lang)
            docLengths.append(toks.count)
            total += toks.count
            var m: [String: Int] = [:]
            var order: [String] = []
            for t in toks {
                if m[t] == nil { order.append(t) }
                m[t, default: 0] += 1
            }
            tf.append(m)
            for t in order {
                df[t, default: 0] += 1
                postings[t, default: []].append(i)
            }
        }
        let n = Double(passages.count)
        var idf: [String: Double] = [:]
        for (t, d) in df {
            let dd = Double(d)
            idf[t] = log(1 + (n - dd + 0.5) / (dd + 0.5))
        }
        self.docLengths = docLengths
        self.tf = tf
        self.df = df
        self.idf = idf
        self.postings = postings
        self.avgdl = passages.isEmpty ? 0 : Double(total) / n
        var byId: [String: GuideSource] = [:]
        for s in sources { byId[s.id] = s }
        self.sourcesById = byId
    }

    /// BM25 search (idf = ln(1 + (N - df + 0.5) / (df + 0.5))). Query terms are analysed like passages and
    /// de-duplicated. Returns up to `topK` hits with score >= `threshold` that pass `passesRelevanceGuard`,
    /// sorted by score desc then id asc. Empty result means "not in the guide".
    /// nil (or non-finite) parameters fall back to the defaults: topK 3, threshold 1.5, minMatchedTerms 2
    /// (negative -> 0), minCoverage 0.5.
    public func search(
        _ query: String,
        topK: Int? = nil,
        threshold: Double? = nil,
        minMatchedTerms: Int? = nil,
        minCoverage: Double? = nil
    ) -> [RetrievalHit] {
        let k = max(0, topK ?? Self.defaultTopK)
        let thr = (threshold?.isFinite ?? false) ? threshold! : Self.defaultThreshold
        let minMatched = max(0, minMatchedTerms ?? Self.defaultMinMatchedTerms)
        let minCov = (minCoverage?.isFinite ?? false) ? minCoverage! : Self.defaultMinCoverage
        if k == 0 || passages.isEmpty { return [] }

        var seen = Set<String>()
        var queryTerms: [String] = []
        for t in SearchText.analyze(query, lang: lang) where seen.insert(t).inserted { queryTerms.append(t) }
        let terms = queryTerms.filter { postings[$0] != nil }
        if terms.isEmpty { return [] }
        let unknown = Self.unknownTermIdf(passageCount: passages.count)
        var queryIdf = 0.0
        for t in queryTerms { queryIdf += idf[t] ?? unknown }

        var scores: [Int: Double] = [:]
        var matched: [Int: [String]] = [:]
        let avg = avgdl == 0 ? 1 : avgdl
        for term in terms {
            let w = idf[term]!
            for i in postings[term]! {
                let f = Double(tf[i][term]!)
                let dl = Double(docLengths[i])
                let s = (w * (f * (Self.k1 + 1))) / (f + Self.k1 * (1 - Self.b + (Self.b * dl) / avg))
                scores[i, default: 0] += s
                matched[i, default: []].append(term)
            }
        }
        var hits: [RetrievalHit] = []
        for (i, score) in scores where score >= thr {
            let m = matched[i]!
            var matchedIdf = 0.0
            for t in m { matchedIdf += idf[t]! }
            guard Self.passesRelevanceGuard(
                matchedCount: m.count, queryTermCount: queryTerms.count, matchedIdf: matchedIdf, queryIdf: queryIdf,
                minMatchedTerms: minMatched, minCoverage: minCov
            ) else { continue }
            let p = passages[i]
            hits.append(RetrievalHit(passage: p, score: score, source: sourcesById[p.sourceId], matchedTerms: matched[i]!))
        }
        hits.sort { a, b in
            if a.score != b.score { return a.score > b.score }
            return a.passage.id.utf16.lexicographicallyPrecedes(b.passage.id.utf16)
        }
        return Array(hits.prefix(k))
    }

    /// Relevance guard (identical on web, Android, iOS; port of passesRelevanceGuard in packages/core). A hit
    /// matched `matchedCount` of the `queryTermCount` distinct analysed query terms (unknown terms included);
    /// `matchedIdf` is the idf sum of the matched terms, `queryIdf` the sum over all query terms (unknown terms
    /// weigh `unknownTermIdf`). Relevant when matchedCount >= 1 and: matchedCount >= minMatchedTerms, OR
    /// matchedCount / queryTermCount >= minCoverage, OR matchedIdf / queryIdf >= minCoverage.
    public static func passesRelevanceGuard(
        matchedCount: Int,
        queryTermCount: Int,
        matchedIdf: Double,
        queryIdf: Double,
        minMatchedTerms: Int = defaultMinMatchedTerms,
        minCoverage: Double = defaultMinCoverage
    ) -> Bool {
        if matchedCount < 1 || queryTermCount < 1 { return false }
        if matchedCount >= minMatchedTerms { return true }
        if Double(matchedCount) / Double(queryTermCount) >= minCoverage { return true }
        return queryIdf > 0 && matchedIdf / queryIdf >= minCoverage
    }

    /// Weight of a query term the index has never seen: idf with df = 0, ln(1 + (N + 0.5) / 0.5).
    public static func unknownTermIdf(passageCount: Int) -> Double {
        log(1 + (Double(passageCount) + 0.5) / 0.5)
    }

    /// Tokenizer exposed for callers/tests: fold + lowercase + split on non [a-z0-9]. No stop words/stemming.
    public static func tokenize(_ text: String) -> [String] { SearchText.rawTokens(text) }
}
