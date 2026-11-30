import Foundation
import IrisCore

/*
 * Prepare guidance comes only from the stored guide pack (guides/<lang>/pack.json).
 * The go-bag checklist is a list of short quotes, each tied to a passage id. At load time every
 * quote is checked to be an exact substring of that passage; anything not found is dropped.
 * So the checklist never shows an item the guide does not contain, and every item cites its
 * passage and source. The same quote lists are used by the Android app.
 */

/// A passage with its source resolved, ready to quote.
struct CitedPassage: Identifiable, Equatable {
    let id: String
    let section: String
    let text: String
    let publisher: String
    let title: String
    let url: String
    let date: String
}

/// One checklist item: `label` is an exact quote from `passageId`.
struct GoBagItem: Identifiable, Equatable {
    let id: String
    let label: String
    let passageId: String
}

struct GoBagGroup: Identifiable, Equatable {
    let passage: CitedPassage
    let items: [GoBagItem]
    var id: String { passage.id }
}

/// Guide passages that back each part of the plan screen.
enum PlanTopic: CaseIterable {
    case overview, members, meeting, assembly, outOfArea, inCity, communication, bagWhy, bagWhere, bagCare
}

struct PrepareContent: Equatable {
    let lang: Lang
    let packVersion: String
    let goBag: [GoBagGroup]
    let tips: [PlanTopic: [CitedPassage]]
    let sources: [GuideSource]

    var allItemIds: Set<String> { Set(goBag.flatMap { $0.items.map(\.id) }) }
    var itemCount: Int { goBag.reduce(0) { $0 + $1.items.count } }
    func tips(_ topic: PlanTopic) -> [CitedPassage] { tips[topic] ?? [] }

    /// Loads and verifies the bundled pack for `lang`; nil when the pack is missing or unreadable.
    static func load(lang: Lang) -> PrepareContent? {
        guard let data = BundledResources.data(BundledResources.guidePackPath(lang: lang.rawValue)),
              let pack = try? GuidePack.decode(data) else { return nil }
        return build(pack)
    }

    static func build(_ pack: GuidePack) -> PrepareContent {
        let sources = Dictionary(pack.sources.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let passages = Dictionary(pack.passages.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

        func cite(_ id: String) -> CitedPassage? {
            guard let p = passages[id] else { return nil }
            let s = sources[p.sourceId]
            return CitedPassage(id: p.id, section: p.section, text: p.text,
                                publisher: s?.publisher ?? "", title: s?.title ?? "",
                                url: s?.url ?? "", date: s?.date ?? "")
        }

        let groups: [GoBagGroup] = (goBagQuotes[pack.lang] ?? []).compactMap { entry in
            guard let passage = cite(entry.passageId) else { return nil }
            var seen = Set<String>()
            let items: [GoBagItem] = entry.quotes.compactMap { quote in
                guard seen.insert(quote).inserted, passage.text.contains(quote) else { return nil }
                return GoBagItem(id: itemId(entry.passageId, quote), label: quote, passageId: entry.passageId)
            }
            return items.isEmpty ? nil : GoBagGroup(passage: passage, items: items)
        }
        var tips: [PlanTopic: [CitedPassage]] = [:]
        for (topic, ids) in tipIds[pack.lang] ?? [:] {
            tips[topic] = ids.compactMap(cite)
        }
        return PrepareContent(lang: pack.lang, packVersion: pack.version, goBag: groups, tips: tips,
                              sources: pack.sources)
    }

    /// Stable id: the passage id plus Java's `String.hashCode` of the quote in hex
    /// (identical to the Android app's ids).
    static func itemId(_ passageId: String, _ quote: String) -> String {
        var h: Int32 = 0
        for unit in quote.utf16 { h = h &* 31 &+ Int32(unit) }
        return passageId + ":" + String(UInt32(bitPattern: h), radix: 16)
    }

    // MARK: - Quote tables (exact substrings of guides/<lang>/pack.json passages)

    private struct QuoteEntry {
        let passageId: String
        let quotes: [String]
    }

    private static let goBagQuotes: [Lang: [QuoteEntry]] = [
        .tr: [
            QuoteEntry(passageId: "tr-afad-039", quotes: [
                "dayanıklı (çabuk bozulmayan) gıdalar",
                "Konserve",
                "kuru meyveler",
                "meyve suyu",
                "Her bir aile üyesi düşünülerek yeterli içme suyu alınmalı",
            ]),
            QuoteEntry(passageId: "tr-afad-040", quotes: [
                "Kimlik kartları (nüfus cüzdanı, ehliyet vb.)",
                "Tapu, sigorta, ruhsat belgeleri",
                "Zorunlu Deprem Poliçesi",
                "Diplomalar",
                "Pasaport, banka cüzdanı vb.",
                "evcil hayvan sağlık karnesi",
            ]),
            QuoteEntry(passageId: "tr-afad-041", quotes: [
                "İç çamaşırı",
                "Çorap",
                "Yağmurluk",
                "İklime uygun giysiler",
                "Sabun ve Dezenfektanlar",
                "Diş fırçası ve macunu",
                "Islak mendil",
                "Tuvalet kâğıdı",
                "Hijyenik ped",
            ]),
            QuoteEntry(passageId: "tr-afad-042", quotes: [
                "İlk yardım çantası",
                "Uyku tulumu veya battaniye",
                "Çakı, düdük, küçük makas",
                "Kâğıt, kalem",
                "Pilli radyo, el feneri ve yedek piller",
            ]),
            QuoteEntry(passageId: "tr-afad-044", quotes: [
                "Önemli evrakı su geçirmez bir poşet içinde Afet ve Acil Durum Çantası’na yerleştirin.",
                "Afet ve Acil Durum Bilgi Kartı Hazırlayın",
            ]),
            QuoteEntry(passageId: "tr-afad-043", quotes: [
                "Engelli bireylerin özel ihtiyaçlarıyla alakalı çantanızın içine eklemeniz gerekenleri de unutmamalısınız.",
            ]),
        ],
        .en: [
            QuoteEntry(passageId: "en-ready-039", quotes: [
                "Water (one gallon per person per day for several days, for drinking and sanitation)",
                "Food (at least a several-day supply of non-perishable food)",
                "Battery-powered or hand crank radio and a NOAA Weather Radio with tone alert",
                "Flashlight",
                "First aid kit",
                "Extra batteries",
                "Whistle (to signal for help)",
                "Dust mask (to help filter contaminated air)",
            ]),
            QuoteEntry(passageId: "en-ready-040", quotes: [
                "Plastic sheeting, scissors and duct tape (to shelter in place)",
                "Moist towelettes, garbage bags and plastic ties (for personal sanitation)",
                "Wrench or pliers (to turn off utilities)",
                "Manual can opener (for food)",
                "Local maps",
                "Cell phone with chargers and a backup battery",
            ]),
            QuoteEntry(passageId: "en-ready-041", quotes: [
                "Prescription medications",
                "Prescription eyeglasses and contact lens solution",
                "Infant formula, bottles, diapers, wipes and diaper rash cream",
                "Pet food and extra water for your pet",
                "Important family documents such as copies of insurance policies, identification and bank account records saved electronically or in a waterproof, portable container",
            ]),
            QuoteEntry(passageId: "en-ready-042", quotes: [
                "Sleeping bag or warm blanket for each person",
                "Complete change of clothing appropriate for your climate and sturdy shoes",
                "Fire extinguisher",
                "Matches in a waterproof container",
                "Feminine supplies and personal hygiene items",
                "Paper and pencil",
            ]),
        ],
    ]

    private static let tipIds: [Lang: [PlanTopic: [String]]] = [
        .tr: [
            .overview: ["tr-afad-047", "tr-afad-045"],
            .members: ["tr-afad-048"],
            .meeting: ["tr-afad-046"],
            .assembly: ["tr-afad-051", "tr-afad-052"],
            .outOfArea: ["tr-afad-054"],
            .inCity: ["tr-afad-055"],
            .communication: ["tr-afad-053"],
            .bagWhy: ["tr-afad-037"],
            .bagWhere: ["tr-afad-038"],
            .bagCare: ["tr-afad-043"],
        ],
        .en: [
            .overview: ["en-ready-015", "en-ready-046"],
            .members: ["en-ready-047"],
            .meeting: ["en-ready-045"],
            .outOfArea: ["en-ready-016"],
            .communication: ["en-ready-048", "en-ready-050"],
            .bagWhy: ["en-ready-038"],
            .bagWhere: ["en-ready-044"],
            .bagCare: ["en-ready-043"],
        ],
    ]
}
