import XCTest
@testable import IrisCore

/// Answer guard: a (mocked) model answer passes only if it quotes >= 20 chars of a retrieved passage.
final class AnswerGuardTests: XCTestCase {
    let p1 = Passage(id: "p1", sourceId: "s", section: "Gas", text: "If you smell gas or see a broken line, leave the building at once.")
    let p2 = Passage(id: "p2", sourceId: "s", section: "Water", text: "Store at least one gallon of water per person per day.")

    var hits: [RetrievalHit] { [RetrievalHit(passage: p1, score: 3), RetrievalHit(passage: p2, score: 2), RetrievalHit(passage: p1, score: 1)] }

    func testNotInGuideStrings() {
        XCTAssertEqual(AnswerGuard.notInGuideText(.tr), "Bu rehberde yok \u{2014} 112'yi arayın")
        XCTAssertEqual(AnswerGuard.notInGuideText(.en), "Not in the guide \u{2014} call 112")
        XCTAssertTrue(AnswerGuard.isNotInGuide("  Not in the guide \u{2014}   call 112 "))
        XCTAssertFalse(AnswerGuard.isNotInGuide("Not in the guide"))
    }

    func testQuotedAnswerPasses() {
        let r = AnswerGuard.check(answer: "  Advice: leave the building at once. Stay safe.  ", hits: hits)
        XCTAssertTrue(r.quoted)
        XCTAssertEqual(r.answer, "Advice: leave the building at once. Stay safe.")
        XCTAssertEqual(r.fallbackPassages.map(\.id), ["p1", "p2"], "deduped, hit order")
    }

    func testQuoteMatchesAcrossWhitespaceDifferences() {
        let r = AnswerGuard.check(answer: "Store at least one\n  gallon   of water", hits: hits)
        XCTAssertTrue(r.quoted)
    }

    func testParaphraseIsRejected() {
        let r = AnswerGuard.check(answer: "You should get out of the house quickly if there is a gas odour.", hits: hits)
        XCTAssertFalse(r.quoted)
        XCTAssertNil(r.answer)
        XCTAssertEqual(r.fallbackPassages.map(\.id), ["p1", "p2"])
    }

    func testQuoteShorterThan20CharsIsRejected() {
        // "leave the building" is 18 chars; anything beyond it in the answer differs.
        let r = AnswerGuard.check(answer: "Please leave the building!", hits: hits)
        XCTAssertFalse(r.quoted)
        XCTAssertNil(r.answer)
    }

    func testExactly20CharsPasses() {
        let quote = String("If you smell gas or see".prefix(20)) // "If you smell gas or "
        XCTAssertEqual(quote.utf16.count, 20)
        XCTAssertTrue(AnswerGuard.check(answer: "x " + quote + "y", hits: hits).quoted)
    }

    func testMinQuoteCanOnlyRaise() {
        let answer = "x If you smell gas or y"
        XCTAssertTrue(AnswerGuard.check(answer: answer, hits: hits, minQuote: 5).quoted)
        XCTAssertFalse(AnswerGuard.check(answer: answer, hits: hits, minQuote: 40).quoted)
    }

    func testPunctuationOnlyWindowsDoNotCount() {
        let p = Passage(id: "x", sourceId: "s", section: "", text: String(repeating: ".", count: 30) + " real words here")
        let r = AnswerGuard.check(answer: String(repeating: ".", count: 25), hits: [RetrievalHit(passage: p, score: 1)])
        XCTAssertFalse(r.quoted)
    }

    func testNoHitsMeansNotInGuide() {
        let r = AnswerGuard.check(answer: "If you smell gas or see a broken line", hits: [])
        XCTAssertNil(r.answer)
        XCTAssertFalse(r.quoted)
        XCTAssertTrue(r.fallbackPassages.isEmpty)
    }

    func testEmptyAnswerFallsBackToPassages() {
        let r = AnswerGuard.check(answer: "   ", hits: hits)
        XCTAssertNil(r.answer)
        XCTAssertEqual(r.fallbackPassages.count, 2)
    }

    func testNotInGuideAnswerPassesThroughUnquoted() {
        let r = AnswerGuard.check(answer: "Bu rehberde yok \u{2014}  112'yi arayın", hits: hits)
        XCTAssertEqual(r.answer, "Bu rehberde yok \u{2014} 112'yi arayın")
        XCTAssertFalse(r.quoted)
    }

    /// End to end over a real pack: retrieve, mock a model that copies a sentence, guard accepts; a model that
    /// invents text is rejected and the passages are shown instead.
    func testWithRealPackRetrieval() throws {
        let pack = try Fixtures.pack(.en)
        let hits = BM25Index(pack: pack).search("I smell gas, what should I do?")
        let first = try XCTUnwrap(hits.first)
        let sentence = String(first.passage.text.prefix(60))
        XCTAssertTrue(AnswerGuard.check(answer: sentence, hits: hits).quoted)
        let invented = AnswerGuard.check(answer: "Open all windows and light a candle to see better.", hits: hits)
        XCTAssertNil(invented.answer)
        XCTAssertEqual(invented.fallbackPassages.first?.id, first.passage.id)
    }
}
