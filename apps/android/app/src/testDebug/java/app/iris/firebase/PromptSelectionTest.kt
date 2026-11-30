package app.iris.firebase

import app.iris.SpecFiles
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class PromptSelectionTest {
    private val bundled = SpecFiles.prompt("guide_answer")

    /** The bundled template with some fields replaced (version bumped by default). */
    private fun remoteWith(vararg fields: Pair<String, Any?>): String {
        val o = (Json.parseToJsonElement(bundled) as JsonObject).toMutableMap()
        o["version"] = JsonPrimitive("2")
        for ((k, v) in fields) {
            when (v) {
                null -> o.remove(k)
                is String -> o[k] = JsonPrimitive(v)
                is kotlinx.serialization.json.JsonElement -> o[k] = v
                else -> error("bad field")
            }
        }
        return JsonObject(o).toString()
    }

    @Test
    fun compareVersions() {
        assertEquals(1, PromptSelection.compareVersions("2", "1"))
        assertEquals(-1, PromptSelection.compareVersions("1", "2"))
        assertEquals(0, PromptSelection.compareVersions("1", "1.0"))
        assertEquals(0, PromptSelection.compareVersions(" 01 ", "1"))
        assertEquals(1, PromptSelection.compareVersions("1.10", "1.9"))
        assertEquals(1, PromptSelection.compareVersions("2026.11.20", "2026.11.18"))
        assertEquals(1, PromptSelection.compareVersions("99999999999999999999", "1"))
        assertNull(PromptSelection.compareVersions("2a", "1"))
        assertNull(PromptSelection.compareVersions("", "1"))
        assertNull(PromptSelection.compareVersions("1.", "1"))
        assertTrue(PromptSelection.isNewer("2", "1"))
        assertFalse(PromptSelection.isNewer("1", "1"))
        assertFalse(PromptSelection.isNewer("0.9", "1"))
        assertFalse(PromptSelection.isNewer("v2", "1"))
    }

    @Test
    fun newerValidRemoteTemplateIsUsed() {
        val remote = remoteWith("system" to "New system text. Only quote the passages.")
        val (text, origin) = PromptSelection.select("guide_answer", "2", remote, bundled)
        assertEquals(PromptOrigin.REMOTE, origin)
        assertEquals(remote, text)
    }

    @Test
    fun notNewerVersionKeepsBundled() {
        val remote = remoteWith("system" to "New system text.")
        for (v in listOf("1", "0", "1.0", "", "abc")) {
            val (text, origin) = PromptSelection.select("guide_answer", v, remote, bundled)
            assertEquals(v, PromptOrigin.BUNDLED, origin)
            assertSame(bundled, text)
        }
    }

    @Test
    fun invalidRemoteTemplatesFallBackToBundled() {
        val schema = (Json.parseToJsonElement(bundled) as JsonObject)["output_schema"] as JsonObject
        val changedSchema = JsonObject(schema.toMutableMap().apply { put("type", JsonPrimitive("array")) })
        val bad = listOf(
            "not json",
            "[]",
            "",
            remoteWith("id" to "triage"),
            remoteWith("id" to null),
            remoteWith("system" to ""),
            remoteWith("system" to null),
            remoteWith("system" to "Read {{data:question}}"),
            // No DATA fence: untrusted text would be pasted in plain.
            remoteWith("user_template" to "Question: {{question}}"),
            remoteWith("user_template" to "Passages: {{passages}} and {{question}}"),
            // Placeholder the app never fills.
            remoteWith("user_template" to "{{data:question}} {{data:secret}}"),
            remoteWith("user_template" to "{{data:question}} {{unknown}}"),
            remoteWith("output_schema" to null),
            remoteWith("output_schema" to changedSchema),
        )
        for (r in bad) {
            val (text, origin) = PromptSelection.select("guide_answer", "2", r, bundled)
            assertEquals(r, PromptOrigin.BUNDLED, origin)
            assertSame(bundled, text)
        }
        // A missing remote key or a missing bundled asset never yields the remote text.
        assertEquals(PromptOrigin.BUNDLED, PromptSelection.select("guide_answer", "2", null, bundled).second)
        assertEquals(null to PromptOrigin.BUNDLED, PromptSelection.select("guide_answer", "2", remoteWith(), null))
    }

    @Test
    fun everyBundledPromptValidatesAgainstItself() {
        for (id in AiTask.entries.map { it.promptId }) {
            val text = SpecFiles.prompt(id)
            assertTrue(id, PromptSelection.isValidReplacement(id, text, text))
        }
    }

    @Test
    fun repositoryRoutesAndReportsStatus() {
        var version = "1"
        val remoteText = remoteWith("system" to "Remote system.")
        val repo = PromptRepository(
            promptsVersion = { version },
            remote = { key -> if (key == "prompt_guide_answer") remoteText else null },
            bundled = { id -> runCatching { SpecFiles.prompt(id) }.getOrNull() },
        )
        assertEquals(bundled, repo.read("guide_answer"))
        assertEquals(PromptOrigin.BUNDLED, repo.status().origin)
        assertEquals("1", repo.status().activeVersion)

        version = "2"
        assertEquals(remoteText, repo.read("guide_answer"))
        val st = repo.refreshStatus()
        assertEquals(PromptOrigin.REMOTE, st.origin)
        assertEquals("2", st.activeVersion)
        assertEquals(setOf("guide_answer"), st.remoteIds)
        // Other prompts have no remote key: bundled.
        assertEquals(SpecFiles.prompt("triage"), repo.read("triage"))
        assertNull(repo.read("does_not_exist"))
    }
}
