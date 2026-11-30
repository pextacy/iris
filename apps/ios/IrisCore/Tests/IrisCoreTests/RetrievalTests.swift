import XCTest
@testable import IrisCore

/// BM25 retrieval over the real guide packs in guides/<lang>/pack.json.
final class RetrievalTests: XCTestCase {
    var tr: GuidePack!
    var en: GuidePack!
    var trIndex: BM25Index!
    var enIndex: BM25Index!
    var threshold = BM25Index.defaultThreshold
    var topK = BM25Index.defaultTopK

    override func setUpWithError() throws {
        tr = try Fixtures.pack(.tr)
        en = try Fixtures.pack(.en)
        trIndex = BM25Index(pack: tr)
        enIndex = BM25Index(pack: en)
        let rc = try Fixtures.remoteConfig()
        threshold = rc["retrieval_threshold"]?.numberValue ?? threshold
        topK = Int(rc["retrieval_top_k"]?.numberValue ?? Double(topK))
    }

    // MARK: Packs

    func testPacksAreWellFormed() {
        for pack in [tr!, en!] {
            XCTAssertEqual(pack.problems(), [], "\(pack.lang) pack problems")
            XCTAssertFalse(pack.passages.isEmpty)
            XCTAssertFalse(pack.sources.isEmpty)
            XCTAssertEqual(Set(pack.passages.map(\.id)).count, pack.passages.count, "duplicate passage ids in \(pack.lang)")
            for p in pack.passages {
                XCTAssertLessThanOrEqual(p.text.count, 600, p.id)
                XCTAssertNotNil(pack.source(for: p), "\(p.id) has unknown source \(p.sourceId)")
            }
        }
        XCTAssertEqual(tr.lang, .tr)
        XCTAssertEqual(en.lang, .en)
    }

    func testRemoteConfigDefaultsMatchCore() throws {
        let rc = try Fixtures.remoteConfig()
        XCTAssertEqual(rc["retrieval_top_k"]?.numberValue, Double(BM25Index.defaultTopK))
        XCTAssertEqual(rc["retrieval_threshold"]?.numberValue, BM25Index.defaultThreshold)
        XCTAssertEqual(rc["retrieval_min_matched_terms"]?.numberValue, Double(BM25Index.defaultMinMatchedTerms))
        XCTAssertEqual(rc["retrieval_min_coverage"]?.numberValue, BM25Index.defaultMinCoverage)
        XCTAssertEqual(rc["guides_version"]?.stringValue, tr.version)
        XCTAssertEqual(rc["guides_version"]?.stringValue, en.version)
    }

    // MARK: Search behaviour

    private func top(_ index: BM25Index, _ q: String) -> [RetrievalHit] {
        index.search(q, topK: topK, threshold: threshold)
    }

    func testTurkishQueriesFindRelevantPassages() {
        let cases: [(String, (Passage) -> Bool)] = [
            ("burun kanaması nasıl durdurulur", { $0.id == "tr-kizilay-013" }),
            ("Deprem sırasında bina içindeysem ne yapmalıyım?", { $0.section.hasPrefix("Deprem sırasında") }),
            ("ARTÇI DEPREM olur mu", { $0.section.lowercased().contains("artçı") || $0.text.lowercased().contains("artçı") }),
            ("deprem çantasına ne koymalıyım", { $0.section.hasPrefix("Deprem çantası") }),
        ]
        for (q, isRelevant) in cases {
            let hits = top(trIndex, q)
            XCTAssertFalse(hits.isEmpty, "no hits for \(q)")
            XCTAssertTrue(hits.prefix(topK).contains { isRelevant($0.passage) }, "\(q) -> \(hits.map(\.passage.id))")
        }
    }

    func testEnglishQueriesFindRelevantPassages() {
        let cases: [(String, (Passage) -> Bool)] = [
            ("I smell gas, what should I do?", { $0.id == "en-cdc-008" }),
            ("Are there aftershocks after an earthquake", { $0.id == "en-cdc-002" }),
            ("should I go into a damaged building", { $0.id == "en-cdc-014" }),
            ("wheelchair during earthquake", { $0.id == "en-ready-007" }),
        ]
        for (q, isRelevant) in cases {
            let hits = top(enIndex, q)
            XCTAssertFalse(hits.isEmpty, "no hits for \(q)")
            XCTAssertTrue(hits.contains { isRelevant($0.passage) }, "\(q) -> \(hits.map(\.passage.id))")
        }
    }

    func testHitsAreSortedCappedAndAboveThreshold() {
        for (index, q) in [(trIndex!, "deprem bina yangın su"), (enIndex!, "earthquake water fire building")] {
            let hits = index.search(q, topK: 3, threshold: 0)
            XCTAssertEqual(hits.count, 3, q)
            for (a, b) in zip(hits, hits.dropFirst()) {
                XCTAssertTrue(a.score > b.score || (a.score == b.score && a.passage.id < b.passage.id), q)
            }
            XCTAssertTrue(index.search(q, topK: 3, threshold: threshold).allSatisfy { $0.score >= threshold })
            XCTAssertEqual(index.search(q, topK: 1, threshold: 0).count, 1)
            XCTAssertTrue(index.search(q, topK: 0).isEmpty)
            for h in hits {
                XCTAssertNotNil(h.source, h.passage.id)
                XCTAssertFalse(h.matchedTerms.isEmpty, h.passage.id)
            }
        }
    }

    func testDeterministic() {
        let q = "deprem sırasında ne yapmalıyım"
        XCTAssertEqual(trIndex.search(q), BM25Index(pack: tr).search(q))
    }

    func testOffTopicAndEmptyQueriesReturnNothing() {
        for q in ["", "   ", "?!.,", "ve ile ama", "xyzzy qwerty", "Bitcoin fiyatı nedir?", "ne nedir nasıl"] {
            XCTAssertTrue(top(trIndex, q).isEmpty, "tr: \(q.debugDescription)")
        }
        for q in ["", "the and of", "xyzzy qwerty", "pizza"] {
            XCTAssertTrue(top(enIndex, q).isEmpty, "en: \(q.debugDescription)")
        }
    }

    func testTurkishFoldingMakesDottedAndDotlessIEquivalent() {
        let a = trIndex.search("ARTÇI", threshold: 0).map(\.passage.id)
        let b = trIndex.search("artci", threshold: 0).map(\.passage.id)
        XCTAssertFalse(a.isEmpty)
        XCTAssertEqual(a, b)
        XCTAssertEqual(SearchText.rawTokens("İSTANBUL'da Işık, ığdır!"), ["istanbul", "da", "isik", "igdir"])
        XCTAssertEqual(BM25Index.tokenize("Çağrı-Öztürk 112"), ["cagri", "ozturk", "112"])
    }

    func testBm25FormulaOnTinyCorpus() throws {
        let passages = [
            Passage(id: "a", sourceId: "s", section: "", text: "water water fire"),
            Passage(id: "b", sourceId: "s", section: "", text: "fire"),
        ]
        let idx = BM25Index(passages: passages)
        let hits = idx.search("water", topK: 3, threshold: 0)
        XCTAssertEqual(hits.map(\.passage.id), ["a"])
        // N=2, df=1 -> idf = ln(1 + 1.5/1.5) = ln 2; tf=2, dl=3, avgdl=2.
        let idf = log(2.0)
        let expected = idf * (2 * 2.2) / (2 + 1.2 * (1 - 0.75 + 0.75 * 3 / 2))
        XCTAssertEqual(try XCTUnwrap(hits.first).score, expected, accuracy: 1e-12)
        XCTAssertTrue(BM25Index(passages: []).search("water").isEmpty)
    }

    // MARK: Relevance guard corpus

    // Same lists (queries and expected hit ids) as tests/retrieval.test.ts and the Android RetrievalTest.kt:
    // all three platforms must return identical hits.
    static let onTopic: [(Lang, String, [String])] = [
        (.tr, "Gaz kokusu alırsam ne yapmalıyım?", ["tr-afad-026", "tr-afad-027", "tr-kizilay-001"]),
        (.tr, "Evde gaz kokusu var", ["tr-afad-026", "tr-afad-027", "tr-kizilay-001"]),
        (.tr, "Enkaz altında mahsur kaldım ne yapmalıyım", ["tr-afad-034", "tr-afad-033", "tr-afad-035"]),
        (.tr, "Göçük altında kaldım", ["tr-afad-034", "tr-afad-033", "tr-afad-035"]),
        (.tr, "Artçı depremler olacak mı?", ["tr-afad-036"]),
        (.tr, "Artçı sarsıntı", ["tr-afad-036", "tr-afad-003", "tr-afad-017"]),
        (.tr, "Deprem çantasına ne koymalıyım?", ["tr-afad-044", "tr-afad-037", "tr-afad-038"]),
        (.tr, "Deprem çantası nerede durmalı", ["tr-afad-038", "tr-afad-012", "tr-afad-037"]),
        (.tr, "Kanama nasıl durdurulur?", ["tr-kizilay-012", "tr-kizilay-007", "tr-kizilay-009"]),
        (.tr, "Yaralının kanaması durmuyor", ["tr-kizilay-008", "tr-kizilay-012", "tr-kizilay-007"]),
        (.tr, "Burun kanaması", ["tr-kizilay-013", "tr-kizilay-006", "tr-kizilay-005"]),
        (.tr, "Turnike ne zaman uygulanır", ["tr-kizilay-007", "tr-kizilay-005", "tr-afad-047"]),
        (.tr, "Kırık kemik ilk yardım", ["tr-kizilay-011", "tr-kizilay-008", "tr-kizilay-006"]),
        (.tr, "Şok belirtileri", ["tr-kizilay-009", "tr-kizilay-010", "tr-afad-048"]),
        (.tr, "Deprem anında araç kullanıyorsam", ["tr-afad-012", "tr-afad-013", "tr-afad-023"]),
        (.tr, "Toplanma alanı nedir", ["tr-afad-023", "tr-afad-051", "tr-afad-050"]),
        (.tr, "Yangın anında ne yapmalıyım", ["tr-afad-028", "tr-afad-029", "tr-afad-030"]),
        (.tr, "Kıyafetim tutuşursa", ["tr-afad-030", "tr-afad-033"]),
        (.tr, "Yangın söndürme tüpü nasıl kullanılır", ["tr-afad-031", "tr-afad-004", "tr-afad-028"]),
        (.tr, "Telefonla aramak yerine SMS", ["tr-afad-053", "tr-afad-056", "tr-afad-033"]),
        (.tr, "Aile afet planı nasıl hazırlanır", ["tr-afad-047", "tr-afad-045", "tr-afad-048"]),
        (.tr, "Çök kapan tutun", ["tr-afad-049", "tr-afad-008", "tr-afad-001"]),
        (.tr, "Asansördeyken deprem olursa", ["tr-afad-006", "tr-afad-004", "tr-afad-008"]),
        (.tr, "Binayı ne zaman terk etmeliyim", ["tr-afad-017", "tr-afad-026", "tr-afad-027"]),
        (.tr, "Eşyaları sabitlemek", ["tr-afad-058", "tr-afad-001", "tr-afad-006"]),
        (.tr, "Metrodayken deprem", ["tr-afad-015"]),
        (.tr, "Yanık tedavisi", ["tr-afad-030", "tr-afad-029"]),
        (.tr, "DEPREM CANTASINA NE KOYMALIYIM", ["tr-afad-044", "tr-afad-037", "tr-afad-038"]),
        (.tr, "Deprem sırasında bina içindeysem ne yapmalıyım?", ["tr-afad-001", "tr-afad-002", "tr-afad-010"]),
        (.tr, "burun kanaması nasıl durdurulur", ["tr-kizilay-013", "tr-kizilay-012", "tr-kizilay-007"]),
        (.en, "What should I do if I smell gas?", ["en-ready-019", "en-cdc-008", "en-ready-020"]),
        (.en, "gas leak", ["en-cdc-008", "en-ready-018", "en-cdc-001"]),
        (.en, "I am trapped under rubble", ["en-ready-010", "en-cdc-004", "en-cdc-019"]),
        (.en, "trapped under debris", ["en-ready-010", "en-ready-014", "en-cdc-004"]),
        (.en, "Will there be aftershocks?", ["en-ready-009", "en-cdc-002"]),
        (.en, "aftershock", ["en-ready-009", "en-cdc-002"]),
        (.en, "What goes in a go bag?", ["en-ready-042", "en-ready-040"]),
        (.en, "emergency kit checklist", ["en-ready-038", "en-ready-046", "en-ready-044"]),
        (.en, "How do I stop bleeding?", ["en-cdc-018", "en-cdc-017", "en-ready-029"]),
        (.en, "first aid bleeding", ["en-cdc-017", "en-cdc-018", "en-ready-023"]),
        (.en, "How to clean a wound", ["en-cdc-018", "en-cdc-020", "en-cdc-019"]),
        (.en, "drop cover hold on", ["en-ready-003", "en-ready-005", "en-ready-009"]),
        (.en, "I use a wheelchair, what do I do in an earthquake", ["en-ready-007", "en-ready-010", "en-ready-013"]),
        (.en, "tsunami warning after earthquake", ["en-cdc-003", "en-ready-011", "en-cdc-002"]),
        (.en, "carbon monoxide generator", ["en-cdc-010", "en-ready-051", "en-ready-033"]),
        (.en, "Is tap water safe to drink after an earthquake?", ["en-cdc-013", "en-ready-021", "en-cdc-001"]),
        (.en, "how to shut off the gas", ["en-ready-020", "en-ready-018", "en-ready-022"]),
        (.en, "my clothes are on fire", ["en-ready-029", "en-ready-025", "en-ready-024"]),
        (.en, "text or call after disaster", ["en-ready-013", "en-ready-048", "en-cdc-006"]),
        (.en, "signs of sepsis", ["en-cdc-022", "en-ready-015", "en-cdc-003"]),
        (.en, "power line down", ["en-ready-008", "en-cdc-015", "en-cdc-001"]),
        (.en, "is food in the fridge safe after power outage", ["en-cdc-012", "en-ready-052", "en-ready-013"]),
        (.en, "how to use fire extinguisher", ["en-ready-024", "en-cdc-009", "en-ready-042"]),
        (.en, "family emergency plan", ["en-ready-046", "en-ready-016", "en-ready-045"]),
        (.en, "Is my building safe to enter", ["en-cdc-014", "en-ready-008", "en-ready-031"]),
        (.en, "Are there aftershocks after an earthquake", ["en-cdc-002", "en-ready-009", "en-cdc-001"]),
        (.en, "should I go into a damaged building", ["en-ready-008", "en-cdc-014", "en-cdc-001"]),
        (.en, "wheelchair during earthquake", ["en-ready-007", "en-ready-015", "en-ready-001"]),
        (.en, "I am hurt", ["en-cdc-005", "en-ready-012"]),
    ]
    static let offTopic: [(Lang, String)] = [
        (.tr, "Yarın hava nasıl olacak?"),
        (.tr, "Bitcoin fiyatı"),
        (.tr, "Bitcoin fiyatı nedir?"),
        (.tr, "Futbol maçı skoru"),
        (.tr, "Ankara'da kebap nerede yenir"),
        (.tr, "Dolar kuru kaç lira"),
        (.tr, "En iyi pizza tarifi"),
        (.tr, "Galatasaray maçı ne zaman"),
        (.tr, "Sınav sonuçları açıklandı mı"),
        (.tr, "İstanbul'da kira fiyatları"),
        (.tr, "Bugün hangi film var"),
        (.tr, "Seçim sonuçları"),
        (.tr, "Telefonumun şarjı neden çabuk bitiyor"),
        (.tr, "Araba lastiği nasıl değiştirilir"),
        (.tr, "Kahve nasıl demlenir"),
        (.tr, "Yeni iPhone ne zaman çıkacak"),
        (.tr, "Aşk şiiri yaz"),
        (.tr, "Matematik ödevi"),
        (.tr, "Kedi maması önerisi"),
        (.en, "best pizza recipe"),
        (.en, "bitcoin price"),
        (.en, "What is the capital of France?"),
        (.en, "Will it rain tomorrow?"),
        (.en, "football score last night"),
        (.en, "how to bake bread"),
        (.en, "stock market today"),
        (.en, "write me a poem"),
        (.en, "who won the election"),
        (.en, "best phone to buy"),
        (.en, "how to change a car tire"),
        (.en, "movie times tonight"),
        (.en, "translate hello to spanish"),
        (.en, "how to lose weight fast"),
        (.en, "cheap flights to paris"),
        (.en, "fix my wifi router"),
        (.en, "dog food recommendation"),
        (.en, "learn python programming"),
        (.en, "best coffee shop nearby"),
    ]

    private func index(_ lang: Lang) -> BM25Index { lang == .tr ? trIndex : enIndex }

    func testCorpusIsLargeEnough() {
        XCTAssertGreaterThanOrEqual(Self.onTopic.count, 30)
        XCTAssertGreaterThanOrEqual(Self.offTopic.count, 20)
    }

    func testOnTopicCorpusHitsTheSamePassagesAsWebAndAndroid() throws {
        let rc = try Fixtures.remoteConfig()
        let minMatched = Int(rc["retrieval_min_matched_terms"]?.numberValue ?? -1)
        let minCoverage = rc["retrieval_min_coverage"]?.numberValue
        for (lang, q, expected) in Self.onTopic {
            let hits = index(lang).search(q, topK: topK, threshold: threshold, minMatchedTerms: minMatched, minCoverage: minCoverage)
            XCTAssertEqual(hits.map(\.passage.id), expected, "\(lang): \(q)")
            XCTAssertEqual(index(lang).search(q).map(\.passage.id), expected, "\(lang) defaults: \(q)")
            XCTAssertTrue(hits.allSatisfy { $0.score >= threshold }, q)
        }
    }

    func testOffTopicCorpusIsNotInTheGuide() {
        for (lang, q) in Self.offTopic {
            XCTAssertTrue(index(lang).search(q).isEmpty, "\(lang): \(q)")
            XCTAssertTrue(index(lang).search(q, threshold: 0).isEmpty, "\(lang) threshold 0: \(q)")
        }
    }

    func testGuardRejectsStrayWordMatches() {
        XCTAssertFalse(trIndex.search("Yarın hava nasıl olacak?", minMatchedTerms: 1).isEmpty)
        XCTAssertFalse(enIndex.search("best pizza recipe", minMatchedTerms: 1).isEmpty)
        XCTAssertTrue(trIndex.search("Yarın hava nasıl olacak?").isEmpty)
        XCTAssertTrue(enIndex.search("best pizza recipe").isEmpty)
        XCTAssertTrue(trIndex.search("Bitcoin fiyatı").isEmpty)
    }

    func testRelevanceGuardRule() {
        // Same cases as web/Android.
        func guardOK(_ m: Int, _ n: Int, _ mw: Double, _ qw: Double, _ minM: Int = 2, _ minC: Double = 0.5) -> Bool {
            BM25Index.passesRelevanceGuard(
                matchedCount: m, queryTermCount: n, matchedIdf: mw, queryIdf: qw, minMatchedTerms: minM, minCoverage: minC
            )
        }
        XCTAssertTrue(guardOK(2, 6, 1, 10))
        XCTAssertTrue(guardOK(1, 1, 1, 1))
        XCTAssertTrue(guardOK(1, 2, 1, 9))
        XCTAssertFalse(guardOK(1, 3, 1, 3))
        XCTAssertTrue(guardOK(1, 3, 4, 7))
        XCTAssertFalse(guardOK(1, 3, 4, 0))
        XCTAssertFalse(guardOK(0, 0, 0, 0))
        XCTAssertFalse(guardOK(0, 3, 0, 3, 0, 0))
        XCTAssertTrue(guardOK(1, 3, 1, 3, 1, 1))
        XCTAssertFalse(guardOK(2, 4, 2, 4, 3, 0.75))
        XCTAssertTrue(guardOK(3, 4, 3, 4, 3, 0.75))
        XCTAssertTrue(BM25Index.passesRelevanceGuard(matchedCount: 1, queryTermCount: 2, matchedIdf: 1, queryIdf: 9))

        let wheel = enIndex.search("wheelchair during earthquake").first { $0.passage.id == "en-ready-007" }
        XCTAssertEqual(wheel?.matchedTerms, ["wheelchair"])
        XCTAssertEqual(BM25Index.unknownTermIdf(passageCount: en.passages.count), log(1 + (Double(en.passages.count) + 0.5) / 0.5), accuracy: 1e-12)

        let q = "I am trapped under rubble"
        XCTAssertFalse(enIndex.search(q).isEmpty)
        XCTAssertTrue(enIndex.search(q, minCoverage: 0.51).isEmpty)
        XCTAssertEqual(enIndex.search(q), enIndex.search(q, minCoverage: .nan))
        XCTAssertFalse(enIndex.search("gas leak", minMatchedTerms: 3, minCoverage: 1).isEmpty)
        XCTAssertTrue(trIndex.search("Evde gaz kokusu var", minMatchedTerms: 3, minCoverage: 1).isEmpty)

        XCTAssertEqual(SearchText.analyze(q, lang: .en), ["trap", "rubble"])
        XCTAssertEqual(SearchText.analyze("What goes in a go bag?", lang: .en), ["bag"])
        XCTAssertEqual(SearchText.analyze("Turnike ne zaman uygulanır, var mı?", lang: .tr), ["turni", "uygul"])
        XCTAssertEqual(SearchText.analyze("Yarın hava nasıl olacak?", lang: .tr), ["yarin", "hava", "olaca"])
    }
}
