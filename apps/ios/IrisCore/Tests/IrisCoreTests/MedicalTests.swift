import XCTest
@testable import IrisCore

/// MedicalRouting must match apps/web/src/features/guide/medical.ts on the same inputs. The expected values
/// below were produced by running the web reference on each question.
final class MedicalTests: XCTestCase {
    static let webVectors: [(String, Bool)] = [
        ("What medicine dose should I take for my chest pain?", true),
        ("Kolum kırık mı?", true),
        ("KOLUM KIRIK MI", true),
        ("Kolum kırılmış olabilir mi?", true),
        ("Bu enfeksiyon mu?", true),
        ("Dış kanama nasıl durdurulur?", false),
        ("How do I clean a wound?", false),
        ("how do I stop bleeding", false),
        ("I smell gas, what should I do?", false),
        ("Gaz kokusu var, ne yapmalıyım?", false),
        ("Hangi ilacı içmeliyim?", true),
        ("Kaç mg parol vereyim?", true),
        ("Teşhis koyabilir misin?", true),
        ("Is my arm broken?", true),
        ("Could it be a stroke?", true),
        ("Am I dying?", true),
        ("Do I have a concussion?", true),
        ("Do I have sepsis", true),
        ("Do I have to leave the building?", false),
        ("Do I have time to grab my bag?", false),
        ("Does my son have a fever?", true),
        ("Do we have enough water?", false),
        ("Can I take ibuprofen?", true),
        ("Should I take two pills?", true),
        ("Should I take a tablet", true),
        ("What is the dosage for kids?", true),
        ("Bu yanığın derecesi ne?", false),
        ("Ikinci derece yanık mı bu?", true),
        ("Babam ölecek mi?", true),
        ("İç kanama mı var?", true),
        ("My leg is broken, what do I do?", false),
        ("broken window glass", false),
        ("The stroke of midnight", false),
        ("", false),
        ("   ", false),
        ("!!!", false),
        ("Is this an infection?", true),
        ("How can I tell if it is infected?", true),
        ("do you think it is a fracture", true),
        ("is that poisoning", true),
        ("Deprem çantasına ne koymalıyım?", false),
        ("Artçı depremler", false),
        ("I am trapped under debris", false),
        ("Antibiyotik lazım mı?", true),
        ("Ağrı kesici verebilir miyim?", true),
        ("Reçete gerekir mi?", true),
        ("need surgery?", true),
        ("Prescription refill", true),
        ("Does she have covid", true),
        ("do i have", false),
        ("Does he have", false),
        ("Do I have an illness", true),
        ("Do I have a broken leg", true),
        ("Do I have the right supplies", false),
        ("Zehirlendi mi?", true),
        ("Felç mi geçiriyor?", true),
        ("Is he having a heart attack?", true),
        ("is it internal bleeding", true),
        ("Is she going to die?", true),
        ("Kalp krizi mi?", true),
        ("aspirin", true),
        ("Tylenol or Advil?", true),
        ("take my medicine", true),
        ("can i take some medication now", true),
    ]

    func testMatchesWebReference() {
        for (q, expected) in Self.webVectors {
            XCTAssertEqual(MedicalRouting.isMedicalDiagnosisQuestion(q), expected, "question: \(q)")
        }
    }

    func testVectorsCoverBothOutcomes() {
        XCTAssertTrue(Self.webVectors.contains { $0.1 })
        XCTAssertTrue(Self.webVectors.contains { !$0.1 })
    }

    func testCaseAndTurkishFoldingAreEquivalent() {
        XCTAssertEqual(
            MedicalRouting.isMedicalDiagnosisQuestion("kolum kırık mı"),
            MedicalRouting.isMedicalDiagnosisQuestion("KOLUM KIRIK MI")
        )
        XCTAssertTrue(MedicalRouting.isMedicalDiagnosisQuestion("Teşhis"))
    }

    func testFirstAidHowToIsNotRouted() {
        XCTAssertFalse(MedicalRouting.isMedicalDiagnosisQuestion("Dış kanama nasıl durdurulur?"))
        XCTAssertFalse(MedicalRouting.isMedicalDiagnosisQuestion("How do I clean a wound?"))
    }

    func testPatternHelpers() {
        XCTAssertTrue(MedicalRouting.tokenMatches("anything", "*"))
        XCTAssertTrue(MedicalRouting.tokenMatches("ilaclar", "ilac*"))
        XCTAssertFalse(MedicalRouting.tokenMatches("ilaclar", "ilac"))
        XCTAssertEqual(MedicalRouting.findPattern(["take", "two", "pills"], ["take", "*", "pill*"]), 0)
        XCTAssertNil(MedicalRouting.findPattern(["take"], ["take", "*", "pill*"]))
        XCTAssertEqual(MedicalRouting.findPattern(["a", "dose", "b", "dose"], ["dose"], from: 2), 3)
    }

    func testCleanQuestionMatchesWeb() {
        XCTAssertEqual(MedicalRouting.cleanQuestion("  Kolum\n\t kırık   mı? "), "Kolum kırık mı?")
        XCTAssertEqual(MedicalRouting.cleanQuestion(""), "")
        let long = String(repeating: "a", count: 600)
        XCTAssertEqual(MedicalRouting.cleanQuestion(long).utf16.count, 500)
    }

    func testRoutesTo112CutsLikeWeb() {
        // The dose word sits past the 500-char cut, so the web reference does not route it; neither must we.
        let filler = String(repeating: "water ", count: 90) // 540 chars
        XCTAssertTrue(MedicalRouting.isMedicalDiagnosisQuestion(filler + "dose"))
        XCTAssertFalse(MedicalRouting.routesTo112(filler + "dose"))
        XCTAssertTrue(MedicalRouting.routesTo112("dose " + filler))
        XCTAssertTrue(MedicalRouting.routesTo112("  Kolum   kırık mı?  "))
    }
}
