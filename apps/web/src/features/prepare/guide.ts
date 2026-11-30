/**
 * Guide-pack lookups for Prepare mode. Every checklist item and every plan hint cites a stored passage
 * by id, and its visible text is an exact quote of that passage. Nothing is invented: an item whose
 * passage is missing, or whose quote is no longer in the passage text (e.g. after a pack update), is
 * dropped at runtime instead of being shown with unsourced wording.
 */
import type { GuidePack, GuideSource, Lang, Passage } from "@iris/core";
import trPack from "@guides/tr/pack.json";
import enPack from "@guides/en/pack.json";

export const PREPARE_PACKS: Readonly<Record<Lang, GuidePack>> = {
  tr: trPack as GuidePack,
  en: enPack as GuidePack,
};

const passageCache = new Map<Lang, Map<string, Passage>>();
const sourceCache = new Map<Lang, Map<string, GuideSource>>();

export function getPassage(lang: Lang, id: string): Passage | undefined {
  let m = passageCache.get(lang);
  if (!m) {
    m = new Map(PREPARE_PACKS[lang].passages.map((p) => [p.id, p]));
    passageCache.set(lang, m);
  }
  return m.get(id);
}

export function getPackSource(lang: Lang, sourceId: string): GuideSource | undefined {
  let m = sourceCache.get(lang);
  if (!m) {
    m = new Map(PREPARE_PACKS[lang].sources.map((s) => [s.id, s]));
    sourceCache.set(lang, m);
  }
  return m.get(sourceId);
}

export type GoBagCategory = "waterFood" | "documents" | "clothing" | "hygiene" | "tools" | "health" | "special" | "upkeep";

export const GO_BAG_CATEGORIES: readonly GoBagCategory[] = [
  "waterFood",
  "documents",
  "clothing",
  "hygiene",
  "tools",
  "health",
  "special",
  "upkeep",
];

interface GoBagDef {
  id: string;
  category: GoBagCategory;
  passageId: string;
  /** Exact substring of the passage text; shown as the item label. */
  quote: string;
}

/** Curated selection; the wording always comes from the pack (checked in buildGoBag). */
const GO_BAG_DEFS: Readonly<Record<Lang, readonly GoBagDef[]>> = {
  tr: [
    { id: "tr-water", category: "waterFood", passageId: "tr-afad-039", quote: "Her bir aile üyesi düşünülerek yeterli içme suyu alınmalı" },
    { id: "tr-food", category: "waterFood", passageId: "tr-afad-039", quote: "dayanıklı (çabuk bozulmayan) gıdalar (Konserve, kuru meyveler, tahin–pekmez, meyve suyu, vb.)" },
    { id: "tr-id", category: "documents", passageId: "tr-afad-040", quote: "Kimlik kartları (nüfus cüzdanı, ehliyet vb.)" },
    { id: "tr-deeds", category: "documents", passageId: "tr-afad-040", quote: "Tapu, sigorta, ruhsat belgeleri" },
    { id: "tr-dask", category: "documents", passageId: "tr-afad-040", quote: "Zorunlu Deprem Poliçesi" },
    { id: "tr-diploma", category: "documents", passageId: "tr-afad-040", quote: "Diplomalar" },
    { id: "tr-passport", category: "documents", passageId: "tr-afad-040", quote: "Pasaport, banka cüzdanı vb." },
    { id: "tr-waterproof", category: "documents", passageId: "tr-afad-044", quote: "Önemli evrakı su geçirmez bir poşet içinde" },
    { id: "tr-infocard", category: "documents", passageId: "tr-afad-044", quote: "Afet ve Acil Durum Bilgi Kartı Hazırlayın" },
    { id: "tr-underwear", category: "clothing", passageId: "tr-afad-041", quote: "İç çamaşırı" },
    { id: "tr-socks", category: "clothing", passageId: "tr-afad-041", quote: "Çorap" },
    { id: "tr-raincoat", category: "clothing", passageId: "tr-afad-041", quote: "Yağmurluk" },
    { id: "tr-clothes", category: "clothing", passageId: "tr-afad-041", quote: "İklime uygun giysiler" },
    { id: "tr-soap", category: "hygiene", passageId: "tr-afad-041", quote: "Sabun ve Dezenfektanlar" },
    { id: "tr-toothbrush", category: "hygiene", passageId: "tr-afad-041", quote: "Diş fırçası ve macunu" },
    { id: "tr-wipes", category: "hygiene", passageId: "tr-afad-041", quote: "Islak mendil" },
    { id: "tr-toiletpaper", category: "hygiene", passageId: "tr-afad-041", quote: "Tuvalet kâğıdı" },
    { id: "tr-pads", category: "hygiene", passageId: "tr-afad-041", quote: "Hijyenik ped" },
    { id: "tr-blanket", category: "tools", passageId: "tr-afad-042", quote: "Uyku tulumu veya battaniye" },
    { id: "tr-knife", category: "tools", passageId: "tr-afad-042", quote: "Çakı, düdük, küçük makas" },
    { id: "tr-paper", category: "tools", passageId: "tr-afad-042", quote: "Kâğıt, kalem" },
    { id: "tr-radio", category: "tools", passageId: "tr-afad-042", quote: "Pilli radyo, el feneri ve yedek piller" },
    { id: "tr-firstaid", category: "health", passageId: "tr-afad-042", quote: "İlk yardım çantası" },
    { id: "tr-dependents", category: "special", passageId: "tr-afad-037", quote: "Çanta, sorumlu olduğunuz kişi/kişiler (bebekler, yaşlılar, engelliler) ve varsa evcil hayvanlarınız için gerekli ihtiyaçları da içermelidir." },
    { id: "tr-disability", category: "special", passageId: "tr-afad-043", quote: "Engelli bireylerin özel ihtiyaçlarıyla alakalı çantanızın içine eklemeniz gerekenleri de unutmamalısınız." },
    { id: "tr-place", category: "upkeep", passageId: "tr-afad-038", quote: "çantanızı kolay ulaşacağınız bir yerde saklamanız çok önemlidir" },
    { id: "tr-check", category: "upkeep", passageId: "tr-afad-043", quote: "İçinde bulunan yiyecek ve içecekleri düzenli olarak kontrol edip" },
  ],
  en: [
    { id: "en-water", category: "waterFood", passageId: "en-ready-039", quote: "Water (one gallon per person per day for several days, for drinking and sanitation)" },
    { id: "en-food", category: "waterFood", passageId: "en-ready-039", quote: "Food (at least a several-day supply of non-perishable food)" },
    { id: "en-canopener", category: "waterFood", passageId: "en-ready-040", quote: "Manual can opener (for food)" },
    { id: "en-documents", category: "documents", passageId: "en-ready-041", quote: "Important family documents such as copies of insurance policies, identification and bank account records saved electronically or in a waterproof, portable container" },
    { id: "en-paper", category: "documents", passageId: "en-ready-042", quote: "Paper and pencil" },
    { id: "en-maps", category: "documents", passageId: "en-ready-040", quote: "Local maps" },
    { id: "en-clothes", category: "clothing", passageId: "en-ready-042", quote: "Complete change of clothing appropriate for your climate and sturdy shoes" },
    { id: "en-sleeping", category: "clothing", passageId: "en-ready-042", quote: "Sleeping bag or warm blanket for each person" },
    { id: "en-towelettes", category: "hygiene", passageId: "en-ready-040", quote: "Moist towelettes, garbage bags and plastic ties (for personal sanitation)" },
    { id: "en-feminine", category: "hygiene", passageId: "en-ready-042", quote: "Feminine supplies and personal hygiene items" },
    { id: "en-radio", category: "tools", passageId: "en-ready-039", quote: "Battery-powered or hand crank radio and a NOAA Weather Radio with tone alert" },
    { id: "en-flashlight", category: "tools", passageId: "en-ready-039", quote: "Flashlight" },
    { id: "en-batteries", category: "tools", passageId: "en-ready-039", quote: "Extra batteries" },
    { id: "en-whistle", category: "tools", passageId: "en-ready-039", quote: "Whistle (to signal for help)" },
    { id: "en-dustmask", category: "tools", passageId: "en-ready-039", quote: "Dust mask (to help filter contaminated air)" },
    { id: "en-sheeting", category: "tools", passageId: "en-ready-040", quote: "Plastic sheeting, scissors and duct tape (to shelter in place)" },
    { id: "en-wrench", category: "tools", passageId: "en-ready-040", quote: "Wrench or pliers (to turn off utilities)" },
    { id: "en-phone", category: "tools", passageId: "en-ready-040", quote: "Cell phone with chargers and a backup battery" },
    { id: "en-extinguisher", category: "tools", passageId: "en-ready-042", quote: "Fire extinguisher" },
    { id: "en-matches", category: "tools", passageId: "en-ready-042", quote: "Matches in a waterproof container" },
    { id: "en-firstaid", category: "health", passageId: "en-ready-039", quote: "First aid kit" },
    { id: "en-meds", category: "health", passageId: "en-ready-041", quote: "Prescription medications" },
    { id: "en-glasses", category: "health", passageId: "en-ready-041", quote: "Prescription eyeglasses and contact lens solution" },
    { id: "en-infant", category: "special", passageId: "en-ready-041", quote: "Infant formula, bottles, diapers, wipes and diaper rash cream" },
    { id: "en-pet", category: "special", passageId: "en-ready-041", quote: "Pet food and extra water for your pet" },
    { id: "en-expired", category: "upkeep", passageId: "en-ready-043", quote: "Replace expired items as needed." },
    { id: "en-known", category: "upkeep", passageId: "en-ready-044", quote: "Make sure all family members know where the kit is kept." },
  ],
};

export interface GoBagItem {
  id: string;
  category: GoBagCategory;
  label: string;
  passage: Passage;
}

const goBagCache = new Map<Lang, { items: GoBagItem[]; dropped: string[] }>();

/** Items for a language whose quotes are verified against the bundled pack. */
export function buildGoBag(lang: Lang): { items: GoBagItem[]; dropped: string[] } {
  const cached = goBagCache.get(lang);
  if (cached) return cached;
  const items: GoBagItem[] = [];
  const dropped: string[] = [];
  for (const d of GO_BAG_DEFS[lang]) {
    const p = getPassage(lang, d.passageId);
    if (p && p.text.includes(d.quote)) items.push({ id: d.id, category: d.category, label: d.quote, passage: p });
    else dropped.push(d.id);
  }
  const out = { items, dropped };
  goBagCache.set(lang, out);
  return out;
}

/** Pack passages whose section is about the go-bag / supplies kit (for "read the full guide section"). */
export function goBagSectionPassages(lang: Lang): Passage[] {
  const re = lang === "tr" ? /çanta/i : /\bkit\b/i;
  return PREPARE_PACKS[lang].passages.filter((p) => re.test(p.section));
}

/** Plan wizard step hints: passage ids per step and language. Missing ids are skipped. */
export type PlanStep = "members" | "meeting" | "contacts" | "medical" | "review";

export const PLAN_STEP_PASSAGES: Readonly<Record<PlanStep, Readonly<Record<Lang, readonly string[]>>>> = {
  members: { tr: ["tr-afad-045"], en: ["en-ready-047"] },
  meeting: { tr: ["tr-afad-048", "tr-afad-051", "tr-afad-052"], en: ["en-ready-045"] },
  contacts: { tr: ["tr-afad-054", "tr-afad-055", "tr-afad-053"], en: ["en-ready-016", "en-ready-048", "en-ready-050"] },
  medical: { tr: ["tr-afad-043", "tr-afad-037"], en: ["en-ready-047", "en-ready-041"] },
  review: { tr: ["tr-afad-045", "tr-afad-047"], en: ["en-ready-046", "en-ready-043"] },
};

export function stepPassages(step: PlanStep, lang: Lang): Passage[] {
  return PLAN_STEP_PASSAGES[step][lang].map((id) => getPassage(lang, id)).filter((p): p is Passage => !!p);
}
