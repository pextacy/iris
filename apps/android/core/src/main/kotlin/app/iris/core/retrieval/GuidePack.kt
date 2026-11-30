package app.iris.core.retrieval

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Guide / UI languages. Mirrors `Lang` in packages/core/src/types.ts. */
enum class Lang(val code: String) {
    TR("tr"),
    EN("en");

    companion object {
        /** "tr", "tr-TR", "EN" ... -> Lang; null when unsupported. */
        fun fromCode(code: String?): Lang? {
            val c = code?.trim()?.substringBefore('-')?.substringBefore('_')?.lowercase() ?: return null
            return entries.firstOrNull { it.code == c }
        }
    }
}

/** guides/<lang>/pack.json `sources[]`. */
@Serializable
data class GuideSource(
    val id: String,
    val publisher: String = "",
    val title: String = "",
    val url: String = "",
    /** Publication or retrieval date, ISO `YYYY-MM-DD`. */
    val date: String = "",
    val licence: String = "",
)

/** guides/<lang>/pack.json `passages[]`. Text is at most 600 characters. */
@Serializable
data class Passage(
    val id: String,
    val sourceId: String,
    val section: String = "",
    val text: String,
)

/** guides/<lang>/pack.json. */
@Serializable
data class GuidePack(
    val lang: String,
    val version: String = "",
    val sources: List<GuideSource> = emptyList(),
    val passages: List<Passage> = emptyList(),
) {
    val language: Lang? get() = Lang.fromCode(lang)

    fun sourceFor(passage: Passage): GuideSource? = sources.firstOrNull { it.id == passage.sourceId }

    companion object {
        private val json = Json { ignoreUnknownKeys = true; isLenient = false }

        /** Parses pack.json. Returns null (never throws) when the text is not a valid pack. */
        fun parseOrNull(text: String?): GuidePack? {
            if (text.isNullOrBlank()) return null
            return try {
                json.decodeFromString(serializer(), text)
            } catch (_: Exception) {
                null
            }
        }
    }
}
