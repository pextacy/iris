package app.iris.firebase

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Where a prompt template came from. */
enum class PromptOrigin { BUNDLED, REMOTE }

/** Which version of the prompt templates is in use, for Settings. */
data class PromptsStatus(
    /** Highest `version` among the bundled spec/prompts files read so far ("-" when none were read). */
    val bundledVersion: String,
    /** Remote Config `prompts_version`. */
    val remoteVersion: String,
    /** Prompt ids currently served from Remote Config (empty = all bundled). */
    val remoteIds: Set<String>,
) {
    /** The version the app is actually using. */
    val activeVersion: String get() = if (remoteIds.isNotEmpty()) remoteVersion else bundledVersion
    val origin: PromptOrigin get() = if (remoteIds.isNotEmpty()) PromptOrigin.REMOTE else PromptOrigin.BUNDLED
}

/**
 * Pure rules for accepting a Remote Config prompt template (`prompt_<id>`, JSON in the spec/prompts format).
 *
 * A remote template replaces the bundled one only when ALL of these hold:
 *  - `prompts_version` is a dotted number strictly newer than the bundled template's `version`;
 *  - the remote JSON parses to an object whose `id` equals the requested id;
 *  - `system` and `user_template` are non-blank strings, `system` has no `{{data:...}}` placeholder;
 *  - `user_template` keeps at least one `{{data:...}}` fence and uses only placeholders the bundled template uses
 *    (so untrusted text stays fenced and rendering never misses a variable);
 *  - `output_schema` is identical to the bundled one (callers validate replies against the bundled schema).
 * Anything else falls back to the bundled asset.
 */
object PromptSelection {
    private val json = Json { ignoreUnknownKeys = true }
    private val PLACEHOLDER = Regex("\\{\\{\\s*(data:)?\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}")
    private val NUMERIC_VERSION = Regex("^\\d+(\\.\\d+)*$")

    /**
     * Compares dotted numeric versions ("2" > "1.9", "1.10" > "1.9", "1.0" == "1").
     * Returns null when either side is not a dotted number, so a malformed version is never "newer".
     */
    fun compareVersions(a: String, b: String): Int? {
        val x = a.trim()
        val y = b.trim()
        if (!NUMERIC_VERSION.matches(x) || !NUMERIC_VERSION.matches(y)) return null
        val xs = x.split('.').map { it.trimStart('0').ifEmpty { "0" } }
        val ys = y.split('.').map { it.trimStart('0').ifEmpty { "0" } }
        for (i in 0 until maxOf(xs.size, ys.size)) {
            val p = xs.getOrElse(i) { "0" }
            val q = ys.getOrElse(i) { "0" }
            // Compare as unbounded integers (length first, then digits) so huge numbers never overflow.
            val c = if (p.length != q.length) p.length.compareTo(q.length) else p.compareTo(q)
            if (c != 0) return c.coerceIn(-1, 1)
        }
        return 0
    }

    fun isNewer(remote: String, bundled: String): Boolean = (compareVersions(remote, bundled) ?: 0) > 0

    private fun parseObject(text: String?): JsonObject? {
        if (text.isNullOrBlank()) return null
        return try {
            json.parseToJsonElement(text) as? JsonObject
        } catch (_: Exception) {
            null
        }
    }

    private fun JsonObject.str(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private data class Placeholders(val data: Set<String>, val plain: Set<String>)

    private fun placeholders(text: String): Placeholders {
        val data = HashSet<String>()
        val plain = HashSet<String>()
        PLACEHOLDER.findAll(text).forEach { m ->
            if (m.groupValues[1].isNotEmpty()) data += m.groupValues[2] else plain += m.groupValues[2]
        }
        return Placeholders(data, plain)
    }

    /** `version` of a spec/prompts JSON text, or null. */
    fun versionOf(text: String?): String? = parseObject(text)?.str("version")

    /** True when [remoteText] is a valid replacement for [bundledText] (see class doc, version excluded). */
    fun isValidReplacement(id: String, remoteText: String?, bundledText: String?): Boolean {
        val remote = parseObject(remoteText) ?: return false
        val bundled = parseObject(bundledText) ?: return false
        if (remote.str("id") != id) return false
        val system = remote.str("system")?.takeIf { it.isNotBlank() } ?: return false
        val user = remote.str("user_template")?.takeIf { it.isNotBlank() } ?: return false
        if (placeholders(system).data.isNotEmpty()) return false

        val remoteUser = placeholders(user)
        if (remoteUser.data.isEmpty()) return false
        val bundledSystem = placeholders(bundled.str("system").orEmpty())
        val bundledUser = placeholders(bundled.str("user_template").orEmpty())
        if (!bundledUser.data.containsAll(remoteUser.data)) return false
        if (!(bundledUser.plain + bundledSystem.plain).containsAll(remoteUser.plain + placeholders(system).plain)) {
            return false
        }

        val remoteSchema: JsonElement = remote["output_schema"] ?: return false
        val bundledSchema: JsonElement = bundled["output_schema"] ?: return false
        return remoteSchema == bundledSchema
    }

    /**
     * Picks the template text for [id]. [remoteText] wins only when [remotePromptsVersion] is newer than the
     * bundled template's version and [isValidReplacement] holds; otherwise [bundledText] is returned.
     */
    fun select(
        id: String,
        remotePromptsVersion: String,
        remoteText: String?,
        bundledText: String?,
    ): Pair<String?, PromptOrigin> {
        val bundledVersion = versionOf(bundledText) ?: return bundledText to PromptOrigin.BUNDLED
        if (remoteText.isNullOrBlank() || !isNewer(remotePromptsVersion, bundledVersion)) {
            return bundledText to PromptOrigin.BUNDLED
        }
        return if (isValidReplacement(id, remoteText, bundledText)) remoteText to PromptOrigin.REMOTE
        else bundledText to PromptOrigin.BUNDLED
    }
}

/**
 * Prompt templates: Remote Config `prompt_<id>` when `prompts_version` is newer and the template validates,
 * otherwise the packaged spec/prompts/<id>.json. Works offline (Remote Config keeps its last activated values,
 * and the bundled asset is always there).
 */
class PromptRepository(
    private val promptsVersion: () -> String,
    private val remote: (key: String) -> String?,
    private val bundled: (id: String) -> String?,
) {
    private val lock = Any()
    private val remoteIds = HashSet<String>()
    private var bundledVersion: String? = null

    /** spec/prompts/<id>.json text to use, or null when even the bundled asset is missing. */
    fun read(id: String): String? {
        val bundledText = bundled(id)
        val (text, origin) = PromptSelection.select(id, promptsVersion(), remote("$KEY_PREFIX$id"), bundledText)
        synchronized(lock) {
            if (origin == PromptOrigin.REMOTE) remoteIds += id else remoteIds -= id
            PromptSelection.versionOf(bundledText)?.let { v ->
                val cur = bundledVersion
                if (cur == null || PromptSelection.isNewer(v, cur)) bundledVersion = v
            }
        }
        return text
    }

    /** Checks every known prompt once (used by Settings) and returns the status. */
    fun refreshStatus(ids: Collection<String> = AiTask.entries.map { it.promptId }.distinct()): PromptsStatus {
        ids.forEach { read(it) }
        return status()
    }

    fun status(): PromptsStatus = synchronized(lock) {
        PromptsStatus(bundledVersion ?: "-", promptsVersion(), remoteIds.toSet())
    }

    companion object {
        const val KEY_PREFIX = "prompt_"
    }
}
