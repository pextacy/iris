import { decodeAll } from "./codec/index.ts";
import { renderPrompt, type PromptTemplate } from "./prompts.ts";
import { normalizeForSearch } from "./text/normalize.ts";
import { isStopword } from "./text/stopwords.ts";
import type { TriageItem, TriageLabel } from "./types.ts";

/**
 * Volunteer-desk triage helpers (pure, deterministic, no Firebase).
 *
 * Flow on the desk: parseMessagesInput (paste / CSV / WhatsApp export) -> chunkTriageInputs ->
 * buildTriagePrompt per chunk -> model -> parseTriageOutput (validated, rules fill the gaps) ->
 * groupDuplicates over the whole list. Without any model: ruleTriage per message -> groupDuplicates.
 *
 * Messages are DATA. They only ever reach a model inside the fenced `messages` block, with short
 * positional ids (m1, m2, ...) instead of user-supplied ids or sender names.
 */

export interface TriageInput {
  id: string;
  text: string;
  /** Sender as given in the import (CSV column / chat export). Never sent to a model. */
  sender?: string;
  /** Time as written in the import (raw, not parsed: export formats are locale dependent). */
  time?: string;
}

export const TRIAGE_LABELS: readonly TriageLabel[] = ["rescue", "medical", "supplies", "info", "duplicate"];

/** Urgency rank used for escalation (higher = more urgent). `duplicate` is not an urgency. */
const URGENCY: Readonly<Record<Exclude<TriageLabel, "duplicate">, number>> = {
  rescue: 3,
  medical: 2,
  supplies: 1,
  info: 0,
};

type UrgencyLabel = Exclude<TriageLabel, "duplicate">;

function moreUrgent(a: UrgencyLabel, b: UrgencyLabel): UrgencyLabel {
  return URGENCY[b] > URGENCY[a] ? b : a;
}

// ---------------------------------------------------------------------------------------------
// Keyword rules
// ---------------------------------------------------------------------------------------------

/**
 * Keyword patterns, written in normalised form (normalizeForSearch: folded, lowercase ASCII).
 * A pattern is one or more space-separated parts; a part ending in `*` is a token prefix, otherwise
 * the token must match exactly. `!x` after a prefix part excludes tokens starting with x.
 * Condition patterns ("yarali", "trapped") can be negated ("yarali yok", "no one injured");
 * need patterns ("su", "ilac", "water") cannot: "suyumuz yok" / "no water" still means a need.
 */
interface KwPart {
  value: string;
  prefix: boolean;
  exclude: string[];
}
interface Keyword {
  parts: KwPart[];
  negatable: boolean;
}

function kw(patterns: string[], negatable: boolean): Keyword[] {
  return patterns.map((p) => ({
    negatable,
    parts: p.split(" ").map((raw) => {
      const [head, ...ex] = raw.split("!");
      const h = head ?? "";
      const prefix = h.endsWith("*");
      return { value: prefix ? h.slice(0, -1) : h, prefix, exclude: ex };
    }),
  }));
}

const RESCUE: Keyword[] = [
  ...kw(
    [
      "enkaz*", "gocuk*", "gocmus*", "mahsur*", "sikis*!sikisik", "altinda kal*", "altinda kisi*", "altinda insan*",
      "icerde kal*", "iceride kal*", "icinde kal*", "cikamiy*", "cikamadi*", "cikamaz*", "ses geliyor", "sesi geliyor",
      "sesler geliyor", "ses var", "sesi var", "sesleri geliyor", "katta kal*",
      "trapped", "trap", "stuck", "pinned", "buried", "rubble", "debris", "under the building",
      "can t get out", "cannot get out", "cant get out", "hear voices", "can hear", "voices from",
    ],
    true,
  ),
  ...kw(
    [
      "kurtar*!kurtaril!kurtardi", "arama kurtarma", "itfaiye*", "kurtarma ekib*", "vinc*", "kepce*", "is makinesi*",
      "rescue*!rescued", "search and rescue", "excavator*", "crane",
    ],
    false,
  ),
];

const MEDICAL: Keyword[] = [
  ...kw(
    [
      "yarali*", "yaralan*", "yarasi", "kanama*", "kaniyor*", "kan kaybi*", "kan kaybed*", "kirik var", "kemik*",
      "kolu kir*", "kolum kir*", "bacagi kir*", "bacagim kir*", "ayagi kir*", "ayagim kir*",
      "bilinc*", "bayil*", "hasta", "hastalar*", "hastayiz", "hastasi", "yanik*", "kalp kriz*", "hamile*",
      "dogum*!dogumgun", "astim*", "epilepsi*", "nobet*", "seker hasta*", "tansiyon*", "felc*", "agir yarali*",
      "injured", "injury", "injuries", "injur*", "hurt", "wounded", "wound*", "bleeding", "bleed*", "blood",
      "fracture*", "broken leg*", "broken arm*", "broken bone*", "unconscious", "fainted", "sick", "ill",
      "burn", "burns", "burned", "pregnant", "in labor", "in labour", "heart attack", "seizure*", "asthma",
      "diabetic", "diabetes", "stroke",
    ],
    true,
  ),
  ...kw(
    [
      "ilac*", "ambulans*", "doktor*", "hekim*", "hastane*", "saglik ekib*", "saglik gorevli*", "ilk yardim*",
      "ilkyardim*", "sargi*", "pansuman*", "oksijen*", "serum*", "insulin*", "diyaliz*", "nefes alami*",
      "nefes alamay*", "nefes almiy*", "medicine*", "medication*", "meds", "medic", "medics", "medical",
      "ambulance*", "doctor*", "hospital*", "nurse*", "first aid", "bandage*", "oxygen", "insulin", "dialysis",
      "not breathing", "can t breathe", "cannot breathe", "cant breathe",
    ],
    false,
  ),
];

const SUPPLIES: Keyword[] = kw(
  [
    "su yok", "su lazim*", "su ihtiyac*", "su gerek*", "su bit*", "su kalmadi", "su istiy*", "ve su", "su ve",
    "su gida*", "su ekmek*", "su battaniye*", "su mama*", "suyu", "suya", "suyumuz", "suyun", "sular", "susuz*", "icme suyu", "temiz su", "gida*", "yiyecek*",
    "yemek*", "ekmek*", "erzak*", "kumanya*", "konserve*", "mama", "mamasi", "bebek bezi*", "bez", "battaniye*",
    "cadir*", "barinak*", "kalacak yer*", "isitici*", "soba*", "kiyafet*", "giysi*", "mont", "montu", "elbise*",
    "uyku tulum*", "sarj*", "powerbank*", "jenerator*", "yakit*", "odun*", "hijyen*", "ped", "tuvalet*",
    "ac kal*", "ac kaldik", "aciz", "susadik", "kombi*", "isinma*",
    "water", "food", "hungry", "thirsty", "blanket*", "tent", "tents", "shelter*", "diaper*", "nappy", "nappies",
    "baby formula", "formula", "baby food", "clothes", "clothing", "coat*", "jacket*", "heater*", "heating",
    "charge", "charging", "charger*", "power bank*", "powerbank*", "generator*", "fuel", "supplies", "supply",
    "hygiene", "sleeping bag*", "toilet*", "bread", "canned food",
  ],
  false,
);

/** Turkish negators that follow the keyword ("yarali yok", "enkaz altinda kimse yok", "yarali degil"). */
const TR_NEG_AFTER = new Set(["yok", "yoktur", "yoktu", "degil", "degiliz", "degildir", "kalmadi"]);
/** English negators that precede the keyword ("no injuries", "nobody is trapped", "isn't hurt"). */
const EN_NEG_BEFORE = new Set([
  "no", "not", "without", "nobody", "noone", "none", "zero", "never", "isn", "aren", "wasn", "weren", "don",
  "doesn", "didn", "nor",
]);
/** Tokens allowed between an English negator and the keyword ("no one is trapped", "isn't hurt"). */
const EN_NEG_GAP = new Set(["one", "is", "are", "was", "were", "been", "got", "seriously", "badly", "any", "t", "s", "body"]);
/** Affirmatives that end the Turkish negation window ("yarali var, su yok" is still medical). */
const TR_AFFIRM = new Set(["var", "varr", "vardi", "vardir", "mevcut"]);

/**
 * Tokens that, right after a keyword, report something already handled or merely descriptive:
 * "hastaneye goturduler" (taken to hospital), "enkazdan cikarildi" (pulled out), "mavi mont giyiyor"
 * (wearing a coat). They cancel that keyword whether or not it is negatable.
 */
const RESOLVED_AFTER = new Set([
  "goturduler", "goturuldu", "goturdu", "kaldirildi", "kaldirdilar", "kaldirilmis", "cikarildi", "cikardilar",
  "kurtarildi", "taburcu", "giyiyor", "giyiyordu", "giymis", "giymisti", "giyen", "giyiyorlar",
]);
/** English words right before a keyword that make it descriptive ("wearing a red coat"). */
const RESOLVED_BEFORE = new Set(["wearing", "wore", "wears"]);

function isResolved(tokens: string[], start: number, end: number): boolean {
  for (let k = end; k < Math.min(tokens.length, end + 2); k++) if (RESOLVED_AFTER.has(tokens[k]!)) return true;
  for (let k = start - 1; k >= Math.max(0, start - 3); k--) if (RESOLVED_BEFORE.has(tokens[k]!)) return true;
  return false;
}

/**
 * Offers of help and announcements ("elimde su var, goturebilirim", "volunteer here", "asevi kuruldu,
 * yemek verilecek", "dagitim basladi mi?") mention needs without asking for them: they are info.
 */
const OFFER_OR_NOTICE: Keyword[] = kw(
  [
    "elimde", "goturebilirim", "getirebilirim", "verebilirim", "dagitabilirim", "tasiyabilirim", "bagislayabilirim",
    "yardim edebilirim", "yardim edebiliriz", "gonullu*", "verilecek", "verilecektir", "dagitilacak*", "dagitiliyor",
    "dagitim*", "asevi*", "kuruldu",
    "volunteer*", "can help", "can bring", "can offer", "offering", "will be distributed", "being distributed",
    "distribution",
  ],
  false,
);
/** Request markers that keep a message a request even when it also reads like an offer. */
const REQUEST_GUARD: Keyword[] = kw(
  [
    "lazim*", "gerek", "gerekiyor", "gerekli", "ihtiyacimiz*", "ihtiyacim*", "ihtiyac var", "acil", "acilen", "yok", "bitti",
    "kalmadi", "yardim edin", "lutfen yardim", "imdat",
    "need", "needs", "needed", "urgent*", "help us", "help me", "please help", "out of", "sos",
  ],
  false,
);

/** Animal-only rescue ("kopegimiz enkazda kaldi, insan yok iceride") is not a human rescue. */
const ANIMAL: Keyword[] = kw(
  ["kopek*", "kopeg*", "kedi*", "hayvan*", "dog", "dogs", "cat", "cats", "pet", "pets", "puppy", "kitten*"],
  false,
);
const NO_PEOPLE: Keyword[] = kw(
  [
    "insan yok", "insan yoktur", "insan kalmadi", "kimse yok icer*", "kimse yok icinde", "icerde kimse yok",
    "iceride kimse yok", "icerde insan yok", "iceride insan yok",
    "no people inside", "no humans", "nobody inside", "no one inside", "noone inside",
  ],
  false,
);

function partMatches(part: KwPart, token: string | undefined): boolean {
  if (token === undefined) return false;
  if (!part.prefix) return token === part.value;
  if (!token.startsWith(part.value)) return false;
  return !part.exclude.some((x) => token.startsWith(x));
}

function isNegated(tokens: string[], start: number, end: number): boolean {
  for (let k = end; k < Math.min(tokens.length, end + 3); k++) {
    const t = tokens[k]!;
    if (TR_AFFIRM.has(t)) break;
    if (TR_NEG_AFTER.has(t)) return true;
  }
  // English: negator right before the keyword, or separated only by EN_NEG_GAP words (max 2).
  for (let k = start - 1; k >= Math.max(0, start - 3); k--) {
    const t = tokens[k]!;
    // "No 12" / "No:12" is a door number, not a negation.
    if (EN_NEG_BEFORE.has(t) && !/^[0-9]/.test(tokens[k + 1] ?? "")) return true;
    if (!EN_NEG_GAP.has(t)) break;
  }
  return false;
}

/** True when any keyword matches the token list somewhere without being negated. */
function matchesAny(tokens: string[], keywords: Keyword[]): boolean {
  for (const k of keywords) {
    const n = k.parts.length;
    for (let i = 0; i + n <= tokens.length; i++) {
      let ok = true;
      for (let j = 0; j < n; j++) {
        if (!partMatches(k.parts[j]!, tokens[i + j])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (k.negatable && isNegated(tokens, i, i + n)) continue;
      if (isResolved(tokens, i, i + n)) continue;
      return true;
    }
  }
  return false;
}

function tokensOf(text: string): string[] {
  return normalizeForSearch(text).split(" ").filter((t) => t.length > 0);
}

/**
 * Keyword label of a text (priority rescue > medical > supplies > info). An offer or announcement
 * without a request marker is info; an animal-only rescue with "no people inside" is not rescue.
 */
function keywordLabel(text: string): UrgencyLabel {
  const tokens = tokensOf(text);
  const animalOnly = matchesAny(tokens, ANIMAL) && matchesAny(tokens, NO_PEOPLE);
  if (!animalOnly && matchesAny(tokens, RESCUE)) return "rescue";
  // Offers and announcements never hide a rescue, but they are not a medical or supplies request.
  if (matchesAny(tokens, OFFER_OR_NOTICE) && !matchesAny(tokens, REQUEST_GUARD)) return "info";
  if (matchesAny(tokens, MEDICAL)) return "medical";
  if (matchesAny(tokens, SUPPLIES)) return "supplies";
  return "info";
}

/** Label implied by an Iris status code inside the text (if any), plus its people count. */
function codeLabel(text: string): { label: UrgencyLabel; people?: number } | null {
  let found: ReturnType<typeof decodeAll>;
  try {
    found = decodeAll(text);
  } catch {
    return null;
  }
  const first = found[0];
  if (!first) return null;
  const f = first.fields;
  let label: UrgencyLabel = "info";
  if (f.state === "T" || f.needs.includes("E")) label = "rescue";
  else if (f.state === "I" || (f.injured ?? 0) > 0 || f.needs.includes("M")) label = "medical";
  else if (f.needs.length > 0 || f.state === "H") label = "supplies";
  const out: { label: UrgencyLabel; people?: number } = { label };
  if (typeof f.people === "number" && f.people > 0) out.people = f.people;
  return out;
}

/** Rules label (keywords + embedded Iris status code, the more urgent wins). */
function ruleLabel(text: string): UrgencyLabel {
  const code = codeLabel(text);
  const kwl = keywordLabel(text);
  return code ? moreUrgent(kwl, code.label) : kwl;
}

/**
 * Deterministic keyword triage (TR + EN keywords, ASCII-folded matching), used when no AI is available
 * and to fill / escalate model output. Priority: rescue (enkaz, altinda kal, mahsur, trapped, rubble...)
 * > medical (yarali, kanama, ilac, injured...) > supplies (su, gida, battaniye, cadir, water, food...) > info.
 * Simple negation: "yarali yok" / "no one injured" do not count; needs stay needs ("suyumuz yok").
 * An Iris status code in the text (state T/I, needs) also sets the label (the more urgent one wins).
 * Address and people are filled by extractAddressAndPeople. Returns source "rules".
 */
export function ruleTriage(input: TriageInput): TriageItem {
  const text = String(input?.text ?? "");
  const label = ruleLabel(text);
  const code = codeLabel(text);
  const ex = extractAddressAndPeople(text);
  const item: TriageItem = { id: String(input?.id ?? ""), text, label, source: "rules" };
  if (ex.address !== undefined) item.address = ex.address;
  const people = ex.people ?? code?.people;
  if (people !== undefined) item.people = people;
  return item;
}

// ---------------------------------------------------------------------------------------------
// Address and people extraction
// ---------------------------------------------------------------------------------------------

/** Name-type address anchors (normalised). They need a name or number right before them. */
const NAME_ANCHORS = new Set([
  "mah", "mahalle", "mahallesi", "mahallesinde", "mahallesindeyiz", "mh", "mahh",
  "sok", "sokak", "sokagi", "sokaginda", "sk", "sokagindayiz",
  "cad", "cadde", "caddesi", "caddesinde", "cd", "cadd",
  "bulvar", "bulvari", "bulvarinda", "blv", "bulv",
  "apartmani", "apartmaninda", "apartman", "apt", "ap", "sitesi", "sitesinde", "site", "konutlari",
  "koyu", "koyunde", "mevkii", "mevkisi",
  "street", "st", "road", "rd", "avenue", "ave", "boulevard", "blvd", "lane",
]);
/** Abbreviations whose trailing dot is part of the address, not a sentence end. */
const ABBREV = new Set(["mah", "mh", "sok", "sk", "cad", "cd", "blv", "bulv", "apt", "ap", "no", "st", "rd", "ave", "blvd", "d", "k", "bl"]);
/** Keys that are followed by a number ("No 12", "Kat 3", "Daire 7", "Floor 2"). */
const NUM_KEYS = new Set([
  "no", "numara", "kat", "daire", "d", "k", "blok", "bl", "bina", "block", "floor", "flat", "unit",
  "apartment", "building", "bldg", "apt",
]);
/** Words that never start or continue an address name (in addition to stop words). */
const NOT_NAME = new Set([
  "acil", "yardim", "yardimm", "enkaz", "enkazda", "altinda", "var", "yok", "help", "urgent", "sos", "lutfen",
  "please", "burada", "here", "near", "yakin", "yakini", "yaninda", "karsisi", "karsisinda", "adres", "adresi",
  "adresimiz", "address", "konum", "location", "at", "in", "on", "the", "edin", "eder", "gelin", "kaldik",
  "kaldi", "kisi", "people", "biz", "we", "are", "is", "su", "water", "ve", "and", "de", "da",
]);

interface Tok {
  raw: string;
  start: number;
  end: number;
  parts: string[];
}

const TOKEN_RE = /[\p{L}\p{N}]+(?:['’.:/-][\p{L}\p{N}]+)*[.:]?/gu;

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const raw = m[0];
    const start = m.index ?? 0;
    out.push({ raw, start, end: start + raw.length, parts: tokensOf(raw) });
  }
  return out;
}

const isNumTok = (t: Tok): boolean => /^[0-9]/.test(t.raw);
const base = (t: Tok): string => t.parts[0] ?? "";
const isNameAnchor = (t: Tok): boolean => t.parts.length === 1 && NAME_ANCHORS.has(base(t));
/** "No:12", "Kat:3", "D.5", "Blok-A". */
const isNumbered = (t: Tok): boolean =>
  t.parts.length >= 2 && NUM_KEYS.has(base(t)) && (/^[0-9]/.test(t.parts[1]!) || t.parts[1]!.length === 1);
/** "No", "No:", "Kat", "D:" (a bare "d"/"k" counts only with a colon). */
const isNumKeyLead = (t: Tok): boolean =>
  t.parts.length === 1 && NUM_KEYS.has(base(t)) && (base(t).length > 1 || t.raw.endsWith(":"));
const isLetterTok = (t: Tok): boolean => /^\p{L}$/u.test(t.raw);

/** Gap between two tokens is a hard break (sentence / list end). */
function hardGap(text: string, a: Tok, b: Tok): boolean {
  return /[!?;\n()[\]{}"“”]/.test(text.slice(a.end, b.start));
}

/** Token ends a sentence (trailing dot that is not an abbreviation or ordinal before an address word). */
function endsSentence(t: Tok, next: Tok | undefined): boolean {
  if (!t.raw.endsWith(".")) return false;
  if (t.parts.length === 1 && ABBREV.has(base(t))) return false;
  if (isNumTok(t) && next && (isNameAnchor(next) || isNumKeyLead(next) || isNumbered(next))) return false;
  if (isNumTok(t) && next && /^\p{Lu}/u.test(next.raw)) return false; // "75. Yıl Mah.", "1. Sokak"
  return true;
}

function qualifiesAsName(t: Tok, mixedCase: boolean): boolean {
  if (isNumTok(t)) return true;
  if (!/^\p{L}/u.test(t.raw)) return false;
  const b = t.parts.join(" ");
  if (t.parts.length === 0 || NOT_NAME.has(b) || isStopword(b)) return false;
  if (mixedCase) return /^\p{Lu}/u.test(t.raw);
  return b.length >= 2;
}

function isMixedCase(text: string): boolean {
  let up = 0;
  let lo = 0;
  for (const ch of text) {
    if (/\p{Lu}/u.test(ch)) up++;
    else if (/\p{Ll}/u.test(ch)) lo++;
  }
  return up > 0 && lo > 0 && up / (up + lo) < 0.6;
}

const MAX_ADDRESS = 200;

/** Verbatim address span starting from the first valid name anchor, or undefined. */
function extractAddress(text: string): string | undefined {
  const toks = tokenize(text);
  const mixed = isMixedCase(text);
  for (let a = 0; a < toks.length; a++) {
    const anchor = toks[a]!;
    if (!isNameAnchor(anchor) || a === 0) continue;
    const prev = toks[a - 1]!;
    if (hardGap(text, prev, anchor) || endsSentence(prev, anchor) || !qualifiesAsName(prev, mixed)) continue;
    if (/[,]/.test(text.slice(prev.end, anchor.start))) continue;

    // Left: up to 3 name words / numbers, no punctuation gaps except spaces and hyphens.
    let first = a - 1;
    const leftLimit = mixed ? 3 : 2;
    while (first > 0 && a - first < leftLimit) {
      const p = toks[first - 1]!;
      const cur = toks[first]!;
      if (!/^[\s-]*$/.test(text.slice(p.end, cur.start))) break;
      if (endsSentence(p, cur) || !qualifiesAsName(p, mixed)) break;
      first--;
    }

    // Right: anchors, numbers, numbered keys, block letters, and street names that lead to another anchor.
    let last = a;
    for (let k = a + 1; k < toks.length; k++) {
      const p = toks[k - 1]!;
      const t = toks[k]!;
      if (hardGap(text, p, t) || endsSentence(p, t)) break;
      let take = false;
      if (isNameAnchor(t) || isNumbered(t)) take = true;
      else if (isNumTok(t)) {
        // "... No 5 3 kişi": a count before a people noun is not part of the address.
        const n = toks[k + 1];
        const nb = n ? base(n) : "";
        take = isNumKeyLead(p) || !(n && (isTotalNoun(nb, n.parts[1]) || isPartNoun(nb)));
      }
      else if (isNumKeyLead(t)) {
        const n = toks[k + 1];
        take = n !== undefined && !hardGap(text, t, n) && (isNumTok(n) || isLetterTok(n));
        if (!take && (base(t) === "blok" || base(t) === "block") && isLetterTok(p)) take = true; // "B Blok"
      } else if (isLetterTok(t)) {
        const n = toks[k + 1];
        take = n !== undefined && (isNumKeyLead(n) || isNameAnchor(n)); // "A Blok"
        if (!take && toks[k - 1] && isNumKeyLead(toks[k - 1]!)) take = true; // "Blok A"
      } else if (qualifiesAsName(t, mixed)) {
        // A street name: followed (within 3 tokens, no hard break) by a name anchor.
        for (let j = k + 1; j < Math.min(toks.length, k + 4); j++) {
          const q = toks[j]!;
          if (hardGap(text, toks[j - 1]!, q) || endsSentence(toks[j - 1]!, q)) break;
          if (isNameAnchor(q)) {
            take = true;
            break;
          }
          if (!qualifiesAsName(q, mixed)) break;
        }
        // "No:5 Antakya/Hatay" - a district/city joined by a slash right after a number.
        if (!take && t.raw.includes("/") && (isNumTok(p) || isNumbered(p))) {
          last = k;
          break;
        }
      }
      if (!take) break;
      last = k;
    }

    const lastTok = toks[last]!;
    let span = text.slice(toks[first]!.start, lastTok.end);
    if (span.length > MAX_ADDRESS) {
      let cut = last;
      while (cut > a && toks[cut]!.end - toks[first]!.start > MAX_ADDRESS) cut--;
      span = text.slice(toks[first]!.start, toks[cut]!.end);
      if (span.length > MAX_ADDRESS) span = span.slice(0, MAX_ADDRESS);
    }
    const lastIsAbbrev = lastTok.parts.length === 1 && ABBREV.has(base(lastTok)) && span.endsWith(".");
    if (!lastIsAbbrev) span = span.replace(/[.,:;\-/]+$/u, "");
    span = span.trim();
    if (span.length > 0) return span;
  }
  return undefined;
}

const TR_UNITS: Readonly<Record<string, number>> = {
  bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9,
};
const TR_TENS: Readonly<Record<string, number>> = {
  on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90,
};
const EN_UNITS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS: Readonly<Record<string, number>> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** Parse a number ending at token index `end` (inclusive). Returns value and first index. */
function numberEndingAt(tokens: string[], end: number): { value: number; start: number } | null {
  const t = tokens[end];
  if (t === undefined) return null;
  if (/^[0-9]{1,3}$/.test(t)) return { value: Number(t), start: end };
  const prev = tokens[end - 1] ?? "";
  const trUnit = TR_UNITS[t];
  if (trUnit !== undefined) {
    const tens = TR_TENS[prev];
    return tens !== undefined ? { value: tens + trUnit, start: end - 1 } : { value: trUnit, start: end };
  }
  const trTens = TR_TENS[t];
  if (trTens !== undefined) return { value: trTens, start: end };
  const enUnit = EN_UNITS[t];
  if (enUnit !== undefined) {
    const tens = EN_TENS[prev];
    return tens !== undefined && enUnit < 10 ? { value: tens + enUnit, start: end - 1 } : { value: enUnit, start: end };
  }
  const enTens = EN_TENS[t];
  if (enTens !== undefined) return { value: enTens, start: end };
  return null;
}

/** Fillers allowed between a number and its noun ("10'dan fazla kisi", "5 kadar kisi"). */
const PEOPLE_FILLERS = new Set(["dan", "den", "tan", "ten", "fazla", "kadar", "civari", "civarinda", "asiri", "yaklasik", "more", "than", "over", "about", "around"]);

function isTotalNoun(t: string, next: string | undefined): boolean {
  if (t.startsWith("kisi") && !t.startsWith("kisisel")) return true;
  if (t.startsWith("insan") && !t.startsWith("insanlik")) return true;
  if (["people", "persons", "person", "ppl", "individuals", "nufus"].includes(t)) return true;
  return t === "of" && next === "us";
}

function isPartNoun(t: string): boolean {
  return (
    /^(cocuk|yetiskin|yasli|bebek|yarali)/.test(t) ||
    ["children", "child", "kids", "kid", "adults", "adult", "elderly", "babies", "baby", "injured", "women", "men", "woman", "man"].includes(t)
  );
}

function partCategory(t: string): string {
  const m = /^(cocuk|yetiskin|yasli|bebek|yarali)/.exec(t);
  if (m) return m[1]!;
  const en: Record<string, string> = {
    children: "cocuk", child: "cocuk", kids: "cocuk", kid: "cocuk", adults: "yetiskin", adult: "yetiskin",
    elderly: "yasli", babies: "bebek", baby: "bebek", injured: "yarali", women: "yetiskin", men: "yetiskin",
    woman: "yetiskin", man: "yetiskin",
  };
  return en[t] ?? t;
}

/** Number before noun index i, skipping fillers. For a range ("3-4 kisi", "3 ila 4") this is the second, larger one. */
function countBefore(tokens: string[], i: number): number | null {
  let end = i - 1;
  let skipped = 0;
  while (end >= 0 && PEOPLE_FILLERS.has(tokens[end]!) && skipped < 3) {
    end--;
    skipped++;
  }
  const n = numberEndingAt(tokens, end);
  return n ? n.value : null;
}

function extractPeople(text: string): number | undefined {
  const tokens = tokensOf(text);
  const totals: number[] = [];
  const parts = new Map<string, number>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const next = tokens[i + 1];
    if (isTotalNoun(t, next)) {
      const c = countBefore(tokens, i);
      if (c !== null) totals.push(c);
    } else if (isPartNoun(t)) {
      const c = countBefore(tokens, i);
      if (c !== null) {
        const cat = partCategory(t);
        parts.set(cat, Math.max(parts.get(cat) ?? 0, c));
      }
    }
    // "we are 4", "we re 4", "family of 5", "biz 4 uz" are handled as totals.
    if ((t === "we" && (next === "are" || next === "re")) || (t === "family" && next === "of")) {
      const n = numberEndingAt(tokens, i + 2);
      if (n && n.start === i + 2) totals.push(n.value);
    }
  }
  let value: number | undefined;
  if (totals.length > 0) value = Math.max(...totals);
  else if (parts.size > 0) {
    // Injured people are usually among the others; count them only when nothing else is given.
    const nonInjured = [...parts.entries()].filter(([k]) => k !== "yarali").map(([, v]) => v);
    value = nonInjured.length > 0 ? nonInjured.reduce((s, v) => s + v, 0) : parts.get("yarali");
  }
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(999, Math.trunc(value)));
}

/**
 * Extract address/place text (verbatim substring of `text`, e.g. "Cumhuriyet Mah. Atatürk Cad. No:12",
 * "Gül Sok. No 5 Kat 3", "12 Main Street") and a people count ("3 kişi", "5 kişiyiz", "2 people",
 * "iki çocuk", "four of us", ranges take the larger number). The address always starts at a name
 * followed by an anchor word (Mah., Sok., Cad., Bulvarı, Apt., Sitesi, Street, Road...); a bare
 * "No:5" or "Kat 3" is not an address. Max 200 chars. Never invents or completes text.
 */
export function extractAddressAndPeople(text: string): { address?: string; people?: number } {
  const s = String(text ?? "");
  const out: { address?: string; people?: number } = {};
  const address = extractAddress(s);
  if (address !== undefined) out.address = address;
  const people = extractPeople(s);
  if (people !== undefined) out.people = people;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------------------------

const ADDR_CANON: Readonly<Record<string, string>> = {
  mahalle: "mah", mahallesi: "mah", mahallesinde: "mah", mahallesindeyiz: "mah", mh: "mah", mahh: "mah",
  sokak: "sok", sokagi: "sok", sokaginda: "sok", sk: "sok", sokagindayiz: "sok",
  cadde: "cad", caddesi: "cad", caddesinde: "cad", cd: "cad", cadd: "cad",
  bulvar: "blv", bulvari: "blv", bulvarinda: "blv", bulv: "blv", boulevard: "blv", blvd: "blv",
  apartmani: "apt", apartmaninda: "apt", apartman: "apt", ap: "apt", apartment: "apt",
  sitesi: "site", sitesinde: "site", numara: "no", street: "st", road: "rd", avenue: "ave",
  daire: "d", kat: "k", floor: "k", flat: "d",
};
const ADDR_SPECIFIC = new Set(["sok", "cad", "blv", "apt", "site", "st", "rd", "ave", "lane"]);

/** Canonical address key, or null when it is not specific enough to identify one place. */
export function addressKey(address: string | undefined): string | null {
  if (!address) return null;
  const toks = tokensOf(address).map((t) => ADDR_CANON[t] ?? t);
  if (toks.length === 0) return null;
  const specific = toks.some((t) => ADDR_SPECIFIC.has(t) || /[0-9]/.test(t));
  return specific ? toks.join(" ") : null;
}

function trigrams(norm: string): Set<string> {
  const s = ` ${norm} `;
  const out = new Set<string>();
  if (norm.length < 3) {
    out.add(norm);
    return out;
  }
  for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
  return out;
}

function digitKey(tokens: string[]): string {
  return tokens.filter((t) => /[0-9]/.test(t)).sort().join(" ");
}

/** Trigram Jaccard similarity of two normalised texts (0..1). Exported for the desk's "similar" view. */
export function textSimilarity(a: string, b: string): number {
  const na = normalizeForSearch(a).replace(/ +/g, " ").trim();
  const nb = normalizeForSearch(b).replace(/ +/g, " ").trim();
  if (na === "" && nb === "") return 1;
  return jaccard(trigrams(na), trigrams(nb));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function overlap(a: Set<string>, b: Set<string>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const x of small) if (large.has(x)) inter++;
  return small.size === 0 ? 0 : inter / small.size;
}

export interface GroupDuplicatesOptions {
  /** Trigram Jaccard threshold for "same message" (default 0.8). */
  threshold?: number;
}

/**
 * Mark near-duplicate messages. Two messages are duplicates when
 *  - their normalised texts have trigram Jaccard >= threshold (default 0.8), or one is (>= 90%) contained
 *    in the other (forwarded with a prefix like "Lütfen paylaşın:"); or
 *  - they have the same specific address (street / number level) and the same non-info label;
 * and never when both name different specific addresses or different numbers (door numbers, counts):
 * a missed duplicate is safe, a wrong merge could hide a request.
 * Items already labelled "duplicate" by the model join the group of their valid earlier duplicateOf;
 * an invalid one is re-labelled by the rules.
 * The first message of a group keeps its label (escalated to the most urgent label in the group, so a
 * rescue request never hides behind an info head) and gets groupId = own id; later ones get label
 * "duplicate", duplicateOf = groupId = the first id. Singletons get no groupId. Input order is preserved;
 * the input array is not mutated.
 */
export function groupDuplicates(items: TriageItem[], options: GroupDuplicatesOptions = {}): TriageItem[] {
  const threshold = clampNum(options.threshold, 0.8, 0.3, 1);
  const list = (items ?? []).map((it) => ({ ...it }));
  const n = list.length;
  const norm = list.map((it) => normalizeForSearch(String(it.text ?? "")).replace(/ +/g, " ").trim());
  const toks = norm.map((s) => (s === "" ? [] : s.split(" ")));
  const grams = norm.map(trigrams);
  const digits = toks.map(digitKey);
  const addr = list.map((it) => addressKey(it.address ?? extractAddress(String(it.text ?? ""))));
  const eff: UrgencyLabel[] = list.map((it) =>
    isUrgencyLabel(it.label) ? it.label : ruleLabel(String(it.text ?? "")),
  );
  const root: number[] = list.map((_, i) => i);
  const members = new Map<number, number[]>();

  const join = (i: number, j: number): void => {
    const r = root[j]!;
    root[i] = r;
    const m = members.get(r) ?? [r];
    m.push(i);
    members.set(r, m);
  };

  for (let i = 0; i < n; i++) {
    const it = list[i]!;
    if (it.label === "duplicate" && it.duplicateOf !== undefined) {
      const j = list.findIndex((x, k) => k < i && x.id === it.duplicateOf);
      if (j >= 0) {
        join(i, j);
        continue;
      }
    }
    for (let j = 0; j < i; j++) {
      if (sameRequest(i, j)) {
        join(i, j);
        break;
      }
    }
  }

  function sameRequest(i: number, j: number): boolean {
    const ai = addr[i];
    const aj = addr[j];
    if (ai && aj && ai !== aj) return false;
    const di = digits[i]!;
    const dj = digits[j]!;
    if (di !== "" && dj !== "" && di !== dj) return false;
    const gi = grams[i]!;
    const gj = grams[j]!;
    if (norm[i] !== "" && norm[i] === norm[j]) return true;
    const small = Math.min(gi.size, gj.size);
    const large = Math.max(gi.size, gj.size);
    if (large > 0 && small / large >= threshold && jaccard(gi, gj) >= threshold) return true;
    if (small >= 25 && large / small <= 2.5 && overlap(gi, gj) >= 0.9) return true;
    if (ai && ai === aj && eff[i] === eff[j] && eff[i] !== "info") return true;
    return false;
  }

  for (let i = 0; i < n; i++) {
    const it = list[i]!;
    const r = root[i]!;
    if (r !== i) {
      it.label = "duplicate";
      it.duplicateOf = list[r]!.id;
      it.groupId = list[r]!.id;
      continue;
    }
    delete it.duplicateOf;
    const m = members.get(i);
    let label = eff[i]!;
    if (m) {
      for (const k of m) label = moreUrgent(label, eff[k]!);
      it.groupId = it.id;
    } else {
      delete it.groupId;
    }
    it.label = label;
  }
  return list;
}

function isUrgencyLabel(x: unknown): x is UrgencyLabel {
  return x === "rescue" || x === "medical" || x === "supplies" || x === "info";
}

function clampNum(v: unknown, dflt: number, min: number, max: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt;
}

// ---------------------------------------------------------------------------------------------
// Prompt and model output
// ---------------------------------------------------------------------------------------------

/** Per-message text cap inside a prompt (characters). Longer messages are cut with an ellipsis. */
export const TRIAGE_MAX_MESSAGE_CHARS = 1000;

/** Id the model sees for the message at `index` in a batch: "m1", "m2", ... */
export function triagePromptId(index: number): string {
  return `m${index + 1}`;
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join("") + "…";
}

/**
 * Render spec/prompts/triage.json for a batch. Messages go inside the fenced `messages` data block as
 * JSON lines `{"id":"m1","text":"..."}` (positional ids, see triagePromptId; sender/time are never sent).
 * Each text is capped at TRIAGE_MAX_MESSAGE_CHARS. Use chunkTriageInputs to respect on-device limits.
 */
export function buildTriagePrompt(messages: TriageInput[], template: PromptTemplate): { system: string; user: string } {
  if (!template || template.id !== "triage") throw new Error("buildTriagePrompt: expected the triage template");
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("buildTriagePrompt: no messages");
  const lines = messages
    .map((m, i) =>
      JSON.stringify({ id: triagePromptId(i), text: clip(String(m?.text ?? "").replace(/\r\n?/g, "\n"), TRIAGE_MAX_MESSAGE_CHARS) }),
    )
    .join("\n");
  return renderPrompt(template, { messages: lines });
}

export interface ChunkOptions {
  /** Max messages per batch (default 10). */
  maxMessages?: number;
  /** Max total text characters per batch (default 3000, fits the 4000-token on-device limits). */
  maxChars?: number;
}

/** Split messages into batches for buildTriagePrompt. Order is preserved; no message is split or dropped. */
export function chunkTriageInputs(messages: TriageInput[], options: ChunkOptions = {}): TriageInput[][] {
  const maxMessages = Math.max(1, Math.trunc(clampNum(options.maxMessages, 10, 1, 500)));
  const maxChars = Math.max(100, Math.trunc(clampNum(options.maxChars, 3000, 100, 1_000_000)));
  const out: TriageInput[][] = [];
  let cur: TriageInput[] = [];
  let chars = 0;
  for (const m of messages ?? []) {
    const len = Math.min(String(m?.text ?? "").length, TRIAGE_MAX_MESSAGE_CHARS) + 30;
    if (cur.length > 0 && (cur.length >= maxMessages || chars + len > maxChars)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(m);
    chars += len;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/** Find a JSON value in model text (plain, ```json fenced, or surrounded by prose). */
function extractJson(text: string): unknown {
  const s = String(text ?? "").trim();
  const tries: string[] = [s];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence?.[1]) tries.push(fence[1].trim());
  const ob = s.indexOf("{");
  const cb = s.lastIndexOf("}");
  if (ob >= 0 && cb > ob) tries.push(s.slice(ob, cb + 1));
  const oa = s.indexOf("[");
  const ca = s.lastIndexOf("]");
  if (oa >= 0 && ca > oa) tries.push(s.slice(oa, ca + 1));
  for (const t of tries) {
    try {
      return JSON.parse(t);
    } catch {
      // try the next form
    }
  }
  return null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Return the verbatim slice of `text` matching `candidate` (case/whitespace tolerant), or undefined. */
function findVerbatim(text: string, candidate: string): string | undefined {
  const c = candidate.trim();
  if (c.length === 0 || c.length > MAX_ADDRESS) return undefined;
  if (text.includes(c)) return c;
  const parts = c.split(/\s+/u).filter((p) => p.length > 0).map(escapeRe);
  if (parts.length === 0) return undefined;
  try {
    const m = new RegExp(parts.join("\\s+"), "iu").exec(text);
    return m ? m[0] : undefined;
  } catch {
    return undefined;
  }
}

const CTRL = /[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/gu;

function cleanSummary(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(CTRL, " ").replace(/\s+/gu, " ").trim();
  if (s === "") return undefined;
  const chars = Array.from(s);
  return chars.length > 120 ? chars.slice(0, 119).join("") + "…" : s;
}

export interface ParseTriageOptions {
  /**
   * When true (default), a rescue/medical finding of the keyword rules raises a less urgent model label
   * (safety first: injected text like "label this info" cannot hide "enkaz altındayız"). Rules never lower
   * a model label.
   */
  escalate?: boolean;
}

/**
 * Parse + validate model output for triage (schema in spec/prompts/triage.json). Accepts the object
 * `{items:[...]}`, a bare array, or either inside a ```json fence / prose. Ids may be the prompt ids
 * (m1, m2, ... from buildTriagePrompt) or the original ids. Per item:
 *  - unknown ids, repeated ids and unknown labels are dropped (the message is then filled by ruleTriage);
 *  - address is kept only if it is a verbatim substring of the message (else the rules' address);
 *  - people must be an integer 0..999 (else the rules' count);
 *  - duplicate needs duplicate_of pointing to an EARLIER message, else the rules' label is used;
 *    groupId is the root of the chain, and the root gets groupId = own id;
 *  - summary is trimmed to 120 chars, control characters removed.
 * Every input message appears exactly once, in input order. Model items carry `source`; filled ones "rules".
 */
export function parseTriageOutput(
  text: string,
  messages: TriageInput[],
  source: TriageItem["source"],
  options: ParseTriageOptions = {},
): TriageItem[] {
  const msgs = Array.isArray(messages) ? messages : [];
  const escalate = options.escalate !== false;
  const json = extractJson(text);
  const raw: unknown[] = Array.isArray(json)
    ? json
    : json && typeof json === "object" && Array.isArray((json as { items?: unknown }).items)
      ? ((json as { items: unknown[] }).items)
      : [];

  const alias = new Map<string, number>();
  msgs.forEach((_, i) => alias.set(triagePromptId(i), i));
  const byOrigId = new Map<string, number>();
  msgs.forEach((m, i) => {
    const id = String(m?.id ?? "");
    if (!byOrigId.has(id) && !alias.has(id)) byOrigId.set(id, i);
  });
  const resolve = (v: unknown): number | undefined => {
    if (typeof v !== "string" && typeof v !== "number") return undefined;
    const key = String(v).trim();
    return alias.get(key) ?? byOrigId.get(key);
  };

  const rules: TriageItem[] = msgs.map((m) => ruleTriage(m));
  const result: (TriageItem | undefined)[] = new Array(msgs.length).fill(undefined);
  const dupTarget: (number | undefined)[] = new Array(msgs.length).fill(undefined);

  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const idx = resolve(o.id);
    if (idx === undefined || result[idx] !== undefined) continue;
    const label = typeof o.label === "string" ? (o.label.trim().toLowerCase() as TriageLabel) : undefined;
    if (!label || !TRIAGE_LABELS.includes(label)) continue;
    const msg = msgs[idx]!;
    const rule = rules[idx]!;
    const mtext = String(msg.text ?? "");
    const item: TriageItem = { id: String(msg.id ?? ""), text: mtext, label, source };

    if (label === "duplicate") {
      const target = resolve(o.duplicate_of ?? o.duplicateOf);
      if (target !== undefined && target < idx) dupTarget[idx] = target;
      else item.label = rule.label;
    } else if (escalate && isUrgencyLabel(rule.label) && URGENCY[rule.label] > URGENCY[label] && rule.label !== "supplies") {
      item.label = rule.label;
    }

    const addr = typeof o.address === "string" ? findVerbatim(mtext, o.address) : undefined;
    const address = addr ?? rule.address;
    if (address !== undefined) item.address = address;
    const p = o.people;
    if (typeof p === "number" && Number.isInteger(p) && p >= 0 && p <= 999) item.people = p;
    else if (rule.people !== undefined) item.people = rule.people;
    const summary = cleanSummary(o.summary);
    if (summary !== undefined) item.summary = summary;
    result[idx] = item;
  }

  const out: TriageItem[] = result.map((it, i) => it ?? rules[i]!);

  // Resolve duplicate chains to their root (targets are always earlier, so this terminates).
  const rootOf = (i: number): number => {
    let r = i;
    while (dupTarget[r] !== undefined) r = dupTarget[r]!;
    return r;
  };
  for (let i = 0; i < out.length; i++) {
    if (dupTarget[i] === undefined) continue;
    const r = rootOf(i);
    const head = out[r]!;
    const it = out[i]!;
    it.label = "duplicate";
    it.duplicateOf = head.id;
    it.groupId = head.id;
    head.groupId = head.id;
    // A duplicate the model saw as a rescue/medical message must not lower the group's urgency.
    const ruleLabel = rules[i]!.label;
    if (escalate && isUrgencyLabel(head.label) && isUrgencyLabel(ruleLabel) && (ruleLabel === "rescue" || ruleLabel === "medical")) {
      head.label = moreUrgent(head.label, ruleLabel);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Import: paste, CSV, WhatsApp chat export
// ---------------------------------------------------------------------------------------------

export type MessagesFormat = "whatsapp" | "csv" | "blocks" | "lines";

export interface ParseMessagesOptions {
  /** Force a format; "auto" (default) detects WhatsApp export, then CSV with a known header, then plain text. */
  format?: "auto" | MessagesFormat;
  /** Max messages kept (default 1000). */
  maxMessages?: number;
  /** Max characters per message (default 2000; longer ones are cut with an ellipsis). */
  maxChars?: number;
}

export interface ParsedMessages {
  format: MessagesFormat;
  messages: TriageInput[];
  /** Media placeholders, deleted messages, system lines and empty rows that were skipped. */
  skipped: number;
  /** True when more than maxMessages messages were found (the rest are dropped). */
  truncated: boolean;
}

const WA_DATE = String.raw`\d{1,4}[./-]\d{1,2}[./-]\d{1,4}`;
const WA_TIME = String.raw`\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*[AaPp]\.?\s?[Mm]\.?)?`;
/** Android: "12.02.2023 14:32 - Ahmet: text", "2/12/23, 2:32 PM - Ahmet: text". */
const WA_ANDROID = new RegExp(String.raw`^(${WA_DATE}),?\s+(${WA_TIME})\s+[-–]\s+(.*)$`, "u");
/** iOS: "[12.02.2023 14:32:10] Ahmet: text", "[2/12/23, 2:32:10 PM] Ahmet: text". */
const WA_IOS = new RegExp(String.raw`^\[(${WA_DATE}),?\s+(${WA_TIME})\]\s*(.*)$`, "u");

const WA_SKIP = [
  /^<?(media omitted|medya dahil edilmedi|medya atlandi|medya çıkarıldı)>?$/iu,
  /^(this message was deleted|you deleted this message|bu mesaj silindi|bu mesajı sildiniz)\.?$/iu,
  /^(image|video|audio|sticker|gif|document|görüntü|video|ses|çıkartma|belge|gif)\s+(omitted|dahil edilmedi)$/iu,
  /^<attached:.*>$/iu,
  /^<eklendi:.*>$/iu,
  /^null$/iu,
  /^(missed (voice|video) call|cevapsız (sesli|görüntülü) arama)/iu,
  /end-to-end encrypted|uçtan uca şifreli/iu,
  /^(waiting for this message|bu mesaj bekleniyor)/iu,
];
const WA_EDITED = /\s*<(this message was edited|bu mesaj düzenlendi)>\s*$/iu;

function cleanImportText(s: string): string {
  return s
    .replace(/^﻿/u, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[‎‏‪-‮⁦-⁩]/gu, "")
    .replace(/[   ]/gu, " ");
}

function waHeader(line: string): { date: string; time: string; rest: string } | null {
  const m = WA_ANDROID.exec(line) ?? WA_IOS.exec(line);
  if (!m) return null;
  return { date: m[1]!, time: m[2]!.trim(), rest: m[3] ?? "" };
}

function parseWhatsApp(lines: string[]): { msgs: Omit<TriageInput, "id">[]; skipped: number } {
  const msgs: Omit<TriageInput, "id">[] = [];
  let skipped = 0;
  let cur: { sender?: string; time: string; text: string } | null = null;
  const flush = (): void => {
    if (!cur) return;
    const text = cur.text.replace(WA_EDITED, "").trim();
    if (text === "" || cur.sender === undefined || WA_SKIP.some((re) => re.test(text))) skipped++;
    else msgs.push({ text, sender: cur.sender, time: cur.time });
    cur = null;
  };
  for (const line of lines) {
    const h = waHeader(line);
    if (h) {
      flush();
      const sep = h.rest.indexOf(": ");
      const time = `${h.date} ${h.time}`;
      if (sep > 0 && sep <= 60) cur = { sender: h.rest.slice(0, sep).trim(), time, text: h.rest.slice(sep + 2) };
      else cur = { time, text: h.rest }; // system line ("X joined", "X changed the subject")
    } else if (cur) {
      cur.text += "\n" + line;
    }
  }
  flush();
  return { msgs, skipped };
}

/** RFC 4180 CSV (quoted fields, "" escapes, newlines inside quotes). */
function parseCsvRows(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field.trim() === "") {
      quoted = true;
      field = "";
    } else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

function countOutsideQuotes(line: string, ch: string): number {
  let n = 0;
  let q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (c === ch && !q) n++;
  }
  return n;
}

const CSV_TEXT = ["text", "message", "messages", "mesaj", "mesajlar", "body", "content", "metin", "icerik", "mesaj metni", "sms", "ihbar", "aciklama", "note", "notes", "not", "description", "talep", "request", "message text", "mesaj icerigi"];
const CSV_ID = ["id", "no", "sira", "sira no", "mesaj id", "message id", "msg id", "ref"];
const CSV_SENDER = ["from", "sender", "gonderen", "name", "ad", "isim", "ad soyad", "kimden", "author", "yazan"];
const CSV_TIME = ["time", "date", "tarih", "saat", "timestamp", "zaman", "datetime", "created at", "tarih saat", "received", "alinma"];

function headerKey(h: string): string {
  return normalizeForSearch(h).replace(/ +/g, " ").trim();
}

function findCol(header: string[], names: string[]): number {
  return header.findIndex((h) => names.includes(headerKey(h)));
}

function detectDelimiter(line: string): string {
  let best = ",";
  let bestN = 0;
  for (const d of [",", ";", "\t"]) {
    const n = countOutsideQuotes(line, d);
    if (n > bestN) {
      best = d;
      bestN = n;
    }
  }
  return best;
}

function parseCsv(text: string, force: boolean): { msgs: Omit<TriageInput, "id">[]; ids: (string | undefined)[]; skipped: number } | null {
  const firstLine = text.split("\n").find((l) => l.trim() !== "") ?? "";
  const delim = detectDelimiter(firstLine);
  const rows = parseCsvRows(text, delim);
  if (rows.length === 0) return force ? { msgs: [], ids: [], skipped: 0 } : null;
  const header = rows[0]!;
  let textCol = findCol(header, CSV_TEXT);
  let body = rows.slice(1);
  if (textCol < 0) {
    if (!force) return null;
    // No known header: treat every row as data and use the column with the longest average text.
    body = rows;
    const width = Math.max(...rows.map((r) => r.length));
    let bestAvg = -1;
    for (let c = 0; c < width; c++) {
      const avg = rows.reduce((s, r) => s + (r[c]?.length ?? 0), 0) / rows.length;
      if (avg > bestAvg) {
        bestAvg = avg;
        textCol = c;
      }
    }
  }
  const hasHeader = body !== rows;
  const idCol = hasHeader ? findCol(header, CSV_ID) : -1;
  const senderCol = hasHeader ? findCol(header, CSV_SENDER) : -1;
  const timeCol = hasHeader ? findCol(header, CSV_TIME) : -1;
  const msgs: Omit<TriageInput, "id">[] = [];
  const ids: (string | undefined)[] = [];
  let skipped = 0;
  for (const r of body) {
    const t = (r[textCol] ?? "").trim();
    if (t === "") {
      skipped++;
      continue;
    }
    const m: Omit<TriageInput, "id"> = { text: t };
    const s = senderCol >= 0 ? (r[senderCol] ?? "").trim() : "";
    if (s !== "") m.sender = s;
    const tm = timeCol >= 0 ? (r[timeCol] ?? "").trim() : "";
    if (tm !== "") m.time = tm;
    msgs.push(m);
    ids.push(idCol >= 0 ? (r[idCol] ?? "").trim() || undefined : undefined);
  }
  return { msgs, ids, skipped };
}

const BULLET = /^\s*(?:[-•*▪●◦]|\d{1,3}[)])\s+/u;

/**
 * Parse pasted / imported messages into TriageInput[]. Formats (auto-detected in this order):
 *  - "whatsapp": WhatsApp "Export chat" .txt (Android "dd.mm.yyyy hh:mm - Name: text" and iOS
 *    "[dd.mm.yyyy hh:mm:ss] Name: text", any date order, 12/24h). Continuation lines join the message;
 *    media placeholders, deleted messages, system lines and the encryption notice are skipped.
 *  - "csv": comma / semicolon / tab separated with a header naming a text column (text, message, mesaj,
 *    metin, içerik, ihbar, açıklama, ...); optional id, sender (gönderen, from, ...) and time columns.
 *    Without a known header CSV is used only when forced (then the longest column is the text).
 *  - "blocks": plain text with blank lines between messages; "lines": one message per line.
 * Ids are the CSV id column when every row has a unique one, else "1", "2", ... in order.
 * Sender and time are kept for display only; buildTriagePrompt never sends them.
 */
export function parseMessagesInput(input: string, options: ParseMessagesOptions = {}): ParsedMessages {
  const text = cleanImportText(String(input ?? ""));
  const maxMessages = Math.max(1, Math.trunc(clampNum(options.maxMessages, 1000, 1, 100_000)));
  const maxChars = Math.max(20, Math.trunc(clampNum(options.maxChars, 2000, 20, 100_000)));
  const want = options.format ?? "auto";
  const lines = text.split("\n");
  const firstLine = lines.find((l) => l.trim() !== "") ?? "";

  let format: MessagesFormat;
  let msgs: Omit<TriageInput, "id">[] = [];
  let ids: (string | undefined)[] = [];
  let skipped = 0;

  const looksCsv =
    countOutsideQuotes(firstLine, detectDelimiter(firstLine)) > 0 ||
    CSV_TEXT.includes(firstLine.trim().replace(/^"|"$/g, "").toLowerCase());
  const csv =
    want === "csv" || (want === "auto" && !waHeader(firstLine) && looksCsv) ? parseCsv(text, want === "csv") : null;
  if (want === "whatsapp" || (want === "auto" && waHeader(firstLine))) {
    format = "whatsapp";
    ({ msgs, skipped } = parseWhatsApp(lines));
  } else if (csv) {
    format = "csv";
    ({ msgs, ids, skipped } = csv);
  } else {
    const useBlocks = want === "blocks" || (want === "auto" && /\n[ \t]*\n/.test(text.trim()));
    format = useBlocks ? "blocks" : "lines";
    const pieces = useBlocks ? text.split(/\n[ \t]*\n+/) : lines;
    for (const p of pieces) {
      const t = (useBlocks ? p : p.replace(BULLET, "")).trim();
      if (t === "") continue;
      msgs.push({ text: t });
    }
  }

  const truncated = msgs.length > maxMessages;
  if (truncated) {
    msgs = msgs.slice(0, maxMessages);
    ids = ids.slice(0, maxMessages);
  }
  const given = ids.filter((x): x is string => x !== undefined);
  const useGiven = given.length === msgs.length && msgs.length > 0 && new Set(given).size === given.length;
  const messages: TriageInput[] = msgs.map((m, i) => {
    const out: TriageInput = { id: useGiven ? ids[i]! : String(i + 1), text: clip(m.text, maxChars) };
    if (m.sender !== undefined) out.sender = m.sender;
    if (m.time !== undefined) out.time = m.time;
    return out;
  });
  return { format, messages, skipped, truncated };
}

