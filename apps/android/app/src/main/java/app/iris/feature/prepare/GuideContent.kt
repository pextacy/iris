package app.iris.feature.prepare

import android.util.Log
import kotlinx.serialization.Serializable

/*
 * Prepare content comes only from the stored guide pack (guides/<lang>/pack.json). The go-bag checklist is a
 * list of short quotes, each pointing at a passage id; at load time every quote is checked to be an exact
 * substring of that passage, and anything that is not found is dropped. So the checklist never shows an item
 * the guide does not contain, and every item cites its passage and source.
 */

@Serializable
internal data class PackSource(
    val id: String,
    val publisher: String = "",
    val title: String = "",
    val url: String = "",
    val date: String = "",
    val licence: String = "",
)

@Serializable
internal data class PackPassage(
    val id: String,
    val sourceId: String,
    val section: String = "",
    val text: String,
)

@Serializable
internal data class GuidePackFile(
    val lang: String,
    val version: String = "",
    val sources: List<PackSource> = emptyList(),
    val passages: List<PackPassage> = emptyList(),
)

/** A passage with its source resolved, ready to quote. */
data class CitedPassage(
    val id: String,
    val section: String,
    val text: String,
    val publisher: String,
    val title: String,
    val url: String,
    val date: String,
)

/** One checklist item: [label] is an exact quote from passage [passage]. */
data class GoBagItem(val id: String, val label: String)

data class GoBagGroup(val passage: CitedPassage, val items: List<GoBagItem>)

/** Guide passages that back each part of the plan screen. */
enum class PlanTopic { OVERVIEW, MEMBERS, MEETING, ASSEMBLY, OUT_OF_AREA, IN_CITY, COMMUNICATION, BAG_WHY, BAG_WHERE, BAG_CARE }

data class PrepareContent(
    val lang: String,
    val packVersion: String,
    val goBag: List<GoBagGroup>,
    val tips: Map<PlanTopic, List<CitedPassage>>,
) {
    val allItemIds: Set<String> = goBag.flatMapTo(mutableSetOf()) { g -> g.items.map { it.id } }
    fun tips(topic: PlanTopic): List<CitedPassage> = tips[topic].orEmpty()
}

internal object GuideContent {
    private const val TAG = "IrisPrepare"

    /** Go-bag quotes per language: passage id to exact substrings of that passage's text. */
    private val goBagQuotes: Map<String, List<Pair<String, List<String>>>> = mapOf(
        "tr" to listOf(
            "tr-afad-039" to listOf(
                "dayanıklı (çabuk bozulmayan) gıdalar",
                "Konserve",
                "kuru meyveler",
                "meyve suyu",
                "Her bir aile üyesi düşünülerek yeterli içme suyu alınmalı",
            ),
            "tr-afad-040" to listOf(
                "Kimlik kartları (nüfus cüzdanı, ehliyet vb.)",
                "Tapu, sigorta, ruhsat belgeleri",
                "Zorunlu Deprem Poliçesi",
                "Diplomalar",
                "Pasaport, banka cüzdanı vb.",
                "evcil hayvan sağlık karnesi",
            ),
            "tr-afad-041" to listOf(
                "İç çamaşırı",
                "Çorap",
                "Yağmurluk",
                "İklime uygun giysiler",
                "Sabun ve Dezenfektanlar",
                "Diş fırçası ve macunu",
                "Islak mendil",
                "Tuvalet kâğıdı",
                "Hijyenik ped",
            ),
            "tr-afad-042" to listOf(
                "İlk yardım çantası",
                "Uyku tulumu veya battaniye",
                "Çakı, düdük, küçük makas",
                "Kâğıt, kalem",
                "Pilli radyo, el feneri ve yedek piller",
            ),
            "tr-afad-044" to listOf(
                "Önemli evrakı su geçirmez bir poşet içinde Afet ve Acil Durum Çantası’na yerleştirin.",
                "Afet ve Acil Durum Bilgi Kartı Hazırlayın",
            ),
            "tr-afad-043" to listOf(
                "Engelli bireylerin özel ihtiyaçlarıyla alakalı çantanızın içine eklemeniz gerekenleri de unutmamalısınız.",
            ),
        ),
        "en" to listOf(
            "en-ready-039" to listOf(
                "Water (one gallon per person per day for several days, for drinking and sanitation)",
                "Food (at least a several-day supply of non-perishable food)",
                "Battery-powered or hand crank radio and a NOAA Weather Radio with tone alert",
                "Flashlight",
                "First aid kit",
                "Extra batteries",
                "Whistle (to signal for help)",
                "Dust mask (to help filter contaminated air)",
            ),
            "en-ready-040" to listOf(
                "Plastic sheeting, scissors and duct tape (to shelter in place)",
                "Moist towelettes, garbage bags and plastic ties (for personal sanitation)",
                "Wrench or pliers (to turn off utilities)",
                "Manual can opener (for food)",
                "Local maps",
                "Cell phone with chargers and a backup battery",
            ),
            "en-ready-041" to listOf(
                "Prescription medications",
                "Prescription eyeglasses and contact lens solution",
                "Infant formula, bottles, diapers, wipes and diaper rash cream",
                "Pet food and extra water for your pet",
                "Important family documents such as copies of insurance policies, identification and bank account records saved electronically or in a waterproof, portable container",
            ),
            "en-ready-042" to listOf(
                "Sleeping bag or warm blanket for each person",
                "Complete change of clothing appropriate for your climate and sturdy shoes",
                "Fire extinguisher",
                "Matches in a waterproof container",
                "Feminine supplies and personal hygiene items",
                "Paper and pencil",
            ),
        ),
    )

    private val tipIds: Map<String, Map<PlanTopic, List<String>>> = mapOf(
        "tr" to mapOf(
            PlanTopic.OVERVIEW to listOf("tr-afad-047", "tr-afad-045"),
            PlanTopic.MEMBERS to listOf("tr-afad-048"),
            PlanTopic.MEETING to listOf("tr-afad-046"),
            PlanTopic.ASSEMBLY to listOf("tr-afad-051", "tr-afad-052"),
            PlanTopic.OUT_OF_AREA to listOf("tr-afad-054"),
            PlanTopic.IN_CITY to listOf("tr-afad-055"),
            PlanTopic.COMMUNICATION to listOf("tr-afad-053"),
            PlanTopic.BAG_WHY to listOf("tr-afad-037"),
            PlanTopic.BAG_WHERE to listOf("tr-afad-038"),
            PlanTopic.BAG_CARE to listOf("tr-afad-043"),
        ),
        "en" to mapOf(
            PlanTopic.OVERVIEW to listOf("en-ready-015", "en-ready-046"),
            PlanTopic.MEMBERS to listOf("en-ready-047"),
            PlanTopic.MEETING to listOf("en-ready-045"),
            PlanTopic.OUT_OF_AREA to listOf("en-ready-016"),
            PlanTopic.COMMUNICATION to listOf("en-ready-048", "en-ready-050"),
            PlanTopic.BAG_WHY to listOf("en-ready-038"),
            PlanTopic.BAG_WHERE to listOf("en-ready-044"),
            PlanTopic.BAG_CARE to listOf("en-ready-043"),
        ),
    )

    /** Packs Iris ships. Anything else falls back to English. */
    fun packLang(appLanguage: String): String = if (appLanguage.lowercase().startsWith("tr")) "tr" else "en"

    /** Parses a pack and builds the verified content, or null if the pack is missing or unreadable. */
    fun build(packJson: String?): PrepareContent? {
        if (packJson.isNullOrBlank()) return null
        val pack = try {
            PrepareStore.json.decodeFromString(GuidePackFile.serializer(), packJson)
        } catch (t: Throwable) {
            Log.w(TAG, "Guide pack unreadable", t)
            return null
        }
        val sources = pack.sources.associateBy { it.id }
        val passages = pack.passages.associateBy { it.id }
        fun cite(id: String): CitedPassage? {
            val p = passages[id] ?: return null
            val s = sources[p.sourceId]
            return CitedPassage(
                id = p.id,
                section = p.section,
                text = p.text,
                publisher = s?.publisher.orEmpty(),
                title = s?.title.orEmpty(),
                url = s?.url.orEmpty(),
                date = s?.date.orEmpty(),
            )
        }

        val groups = goBagQuotes[pack.lang].orEmpty().mapNotNull { (passageId, quotes) ->
            val passage = cite(passageId) ?: return@mapNotNull null
            val items = quotes.distinct().mapNotNull { quote ->
                if (passage.text.contains(quote)) GoBagItem(id = itemId(passageId, quote), label = quote)
                else {
                    Log.w(TAG, "Go-bag quote not found in $passageId, dropped: $quote")
                    null
                }
            }
            if (items.isEmpty()) null else GoBagGroup(passage, items)
        }
        val tips = tipIds[pack.lang].orEmpty().mapValues { (_, ids) -> ids.mapNotNull(::cite) }
        return PrepareContent(lang = pack.lang, packVersion = pack.version, goBag = groups, tips = tips)
    }

    /** Stable id across app runs: the passage id plus a hash of the quote. */
    private fun itemId(passageId: String, quote: String): String =
        "$passageId:" + Integer.toHexString(quote.hashCode())
}
