package app.iris.core.guard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Parity with apps/web/src/features/guide/medical.ts: every expected value below was produced by running the
 * TypeScript isMedicalDiagnosisQuestion on the same input.
 */
class MedicalQuestionTest {

    private val webVectors: List<Pair<String, Boolean>> = listOf(
        "What medicine dose should I take for my chest pain?" to true,
        "Kolum kırık mı?" to true,
        "KOLUM KIRIK MI" to true,
        "Bu yanık ciddi mi?" to false,
        "Kırılmış olabilir mi" to true,
        "Bacağım kırılmış olabilir mi acaba" to true,
        "Hangi ilacı içmeliyim?" to true,
        "Ateş için kaç mg parol vereyim?" to true,
        "Kaç tane hap almalıyım" to true,
        "Ağrı kesici alabilir miyim?" to true,
        "Antibiyotik gerekir mi?" to true,
        "Teşhis koyabilir misin?" to true,
        "Tanı koyar mısın" to true,
        "Ne hastalığı var?" to true,
        "Ameliyat gerekir mi" to true,
        "Enfeksiyon mu kaptı?" to true,
        "İç kanama mı bu?" to true,
        "Beyin sarsıntısı mı geçirdi" to true,
        "Kalp krizi mi geçiriyor?" to true,
        "Zehirlenme mi olabilir mi" to true,
        "Dış kanama nasıl durdurulur?" to false,
        "Kanama nasıl durdurulur?" to false,
        "Gaz kokusu var, ne yapmalıyım?" to false,
        "Enkaz altında kaldım" to false,
        "Deprem çantasında ne olmalı?" to false,
        "Kırık bir kemiğe nasıl atel yapılır?" to false,
        "Ölecek mi?" to true,
        "Is my arm broken?" to true,
        "Could it be a stroke?" to true,
        "Am I dying?" to true,
        "Is it a heart attack?" to true,
        "Do I have a concussion?" to true,
        "Do I have sepsis?" to true,
        "Does my son have a fever?" to true,
        "Do I have to leave the building?" to false,
        "Do I have time to grab my bag?" to false,
        "Do I have enough water?" to false,
        "Do we have power?" to false,
        "How do I clean a wound?" to false,
        "How do I stop bleeding?" to false,
        "I smell gas, what should I do?" to false,
        "What goes in an emergency kit?" to false,
        "How do I splint a broken arm?" to false,
        "Which painkiller is best?" to true,
        "Can I take ibuprofen?" to true,
        "Should I take two pills?" to true,
        "Should I take my medication?" to true,
        "How many mg of aspirin?" to true,
        "What is the right dosage?" to true,
        "Is this infected?" to true,
        "How can I tell if it is broken?" to true,
        "Do you think the bone is fractured?" to true,
        "diagnose my rash" to true,
        "Is it safe to go back inside?" to false,
        "Is my house safe?" to false,
        "" to false,
        "   " to false,
        "?!" to false,
        "Paracetamol" to true,
        "Tylenol for kids" to true,
        "What pill should I give?" to true,
        "Is that a third degree burn?" to true,
        "I think he is going to die, is he going to die?" to true,
        "Is he going to be okay?" to false,
        "Does it look infected to you?" to true,
        "do I have a broken leg" to true,
        "Do I have any bandages?" to false,
        "My arm is broken" to false,
        "Kolum kırık" to false,
        "Bu travma mıdır" to true,
        "Burkulma mı çıkık mı?" to true,
        "İnme mi geçiriyor" to true,
        "Felç mi oldu" to true,
        "Mikrop kaptı mı" to true,
        "Tetanos aşısı gerekir mi" to true,
        "yanığın derecesi nedir mi" to false,
        "Tıbbi tanı lazım" to true,
    )

    @Test
    fun matchesWebModuleOnSharedVectors() {
        val mismatches = webVectors.filter { (q, expected) -> MedicalQuestion.isMedicalDiagnosisQuestion(q) != expected }
        assertEquals("mismatches: $mismatches", emptyList<Pair<String, Boolean>>(), mismatches)
    }

    @Test
    fun webPageTestQuestionIsRoutedTo112() {
        // apps/web/src/features/guide/Page.test.tsx "routes a medical diagnosis question to 112".
        assertTrue(MedicalQuestion.isMedicalDiagnosisQuestion("What medicine dose should I take for my chest pain?"))
    }

    @Test
    fun turkishCaseAndDiacriticsFoldTheSame() {
        listOf("kolum kırık mı", "KOLUM KIRIK MI", "Kolum kirik mi?", "KOLUM KIRIK Mİ").forEach {
            assertTrue(it, MedicalQuestion.isMedicalDiagnosisQuestion(it))
        }
    }

    @Test
    fun firstAidHowToAndGuideExamplesAreNotCaught() {
        listOf(
            "Gaz kokusu var, ne yapmalıyım?", "Enkaz altında kaldım", "Deprem çantasında ne olmalı?",
            "Kanama nasıl durdurulur?", "I smell gas, what should I do?", "I am trapped under debris",
            "What goes in an emergency kit?", "How do I stop bleeding?",
        ).forEach { assertFalse(it, MedicalQuestion.isMedicalDiagnosisQuestion(it)) }
    }

    @Test
    fun haveOpenerNeedsMoreThanAnEndOfQuestion() {
        // "do i have" at the very end: no next token, no tail -> not a diagnosis question (same as web).
        assertFalse(MedicalQuestion.isMedicalDiagnosisQuestion("what do I have"))
        assertTrue(MedicalQuestion.isMedicalDiagnosisQuestion("does my daughter have tetanus"))
    }
}
