/**
 * Medical-diagnosis routing (docs/PLAN.md section 4): questions that ask Iris to diagnose a condition, pick a
 * medicine or a dose are not answered from the guide; they get the "call 112" message instead.
 *
 * First-aid "how do I ..." questions ("dış kanama nasıl durdurulur?", "how do I clean a wound?") are NOT
 * caught: the guide's first-aid basics answer those, quoted.
 *
 * Matching runs on core's Turkish-aware tokens (ç->c, ı/İ->i, ş->s ...), so "kırık mı" and "KIRIK MI" match
 * the same. Deterministic and offline; heuristic by nature, tuned to err towards routing to 112.
 */
import { tokenize } from "@iris/core";

/** A pattern is a sequence of tokens; a token ending in "*" matches as a prefix. */
type Pattern = readonly string[];

const p = (s: string): Pattern => s.split(" ");

/** Phrases that on their own ask for a diagnosis, medicine choice or dose. */
const DIRECT: readonly Pattern[] = [
  // Turkish
  p("teshis*"),
  p("tani"),
  p("tanisi"),
  p("tani koy*"),
  p("hangi ilac*"),
  p("ne ilac*"),
  p("ilac* doz*"),
  p("doz*"),
  p("kac mg"),
  p("kac miligram"),
  p("kac tane hap"),
  p("kac tane ilac*"),
  p("kac hap"),
  p("antibiyotik*"),
  p("agri kesici"),
  p("agri kesiciler"),
  p("recete*"),
  p("ne hastali*"),
  p("hangi hastali*"),
  p("hastaligim*"),
  p("ameliyat* gerek*"),
  p("ilac* icmeli"),
  p("ilac* almali"),
  p("ilac* vermeli"),
  p("ilac* verebilir"),
  p("ilac* alabilir"),
  // English
  p("diagnos*"),
  p("what disease"),
  p("which disease"),
  p("what illness"),
  p("what medicine"),
  p("which medicine"),
  p("what medication"),
  p("which medication"),
  p("what drug"),
  p("which drug"),
  p("what pill*"),
  p("which pill*"),
  p("dosage"),
  p("dose"),
  p("doses"),
  p("how many mg"),
  p("how many milligrams"),
  p("how many pills"),
  p("how much medicine"),
  p("antibiotic*"),
  p("painkiller*"),
  p("prescri*"),
  p("need surgery"),
  // Named medicines: any question naming one is a medicine/dose decision.
  p("ibuprofen*"),
  p("paracetamol*"),
  p("parasetamol*"),
  p("acetaminophen*"),
  p("asetaminofen*"),
  p("aspirin*"),
  p("tylenol*"),
  p("advil*"),
  p("parol*"),
  p("majezik*"),
  p("nurofen*"),
  p("morphine*"),
  p("morfin*"),
  p("sedative*"),
  p("antihistamin*"),
  p("take pill*"),
  p("take * pill*"),
  p("take tablet*"),
  p("take * tablet*"),
  p("take medicine*"),
  p("take * medicine*"),
  p("take medication*"),
  p("take * medication*"),
];

/**
 * Condition words. Combined with a question form ("... mı/mi/mu/mü?" in Turkish, "is it / is this / am I ..."
 * in English) they ask "is this condition X?", which is a diagnosis.
 */
const CONDITIONS_TR: readonly string[] = [
  "kirik*",
  "kirilmis*",
  "kirildi*",
  "krizi*",
  "inme*",
  "felc*",
  "zehirlen*",
  "enfeksiyon*",
  "mikrop*",
  "iltihap*",
  "sepsis*",
  "tetanos*",
  "kanser*",
  "ic kanama*",
  "beyin sarsinti*",
  "travma*",
  "burkul*",
  "cikik*",
  "yaniginin derece*",
  "derece yanik*",
  "olecek",
];

const CONDITIONS_EN: readonly string[] = [
  "broken",
  "fractur*",
  "sprain*",
  "dislocat*",
  "infect*",
  "sepsis",
  "septic",
  "tetanus",
  "concussion",
  "stroke",
  "heart attack",
  "internal bleeding",
  "poison*",
  "cancer",
  "dying",
  "going to die",
  "degree burn",
];

/** "do I have ...", "does my son have ..." asks for a diagnosis unless it is "do I have to/time/enough ...". */
const HAVE_OPENERS: readonly Pattern[] = [p("do i have"), p("does he have"), p("does she have"), p("does my * have"), p("do we have")];
const HAVE_NOT_DIAGNOSIS = new Set(["to", "time", "enough", "any", "a", "an", "the", "water", "food", "power", "electricity", "signal", "my", "our", "everything", "all", "some", "it"]);
/** Diagnosis-type words after "do I have (a/an)": "do I have a concussion", "do I have sepsis". */
const HAVE_CONDITIONS: readonly string[] = [
  "concussion", "fractur*", "infect*", "sepsis", "tetanus", "broken", "cancer", "disease*", "illness*", "condition",
  "stroke", "poison*", "internal", "hypotherm*", "shock", "symptom*", "pneumonia", "covid*", "flu", "fever",
];

/** Turkish question particles after a condition word: "kırık mı", "enfeksiyon mu", "normal mi". */
const TR_PARTICLES = new Set(["mi", "mu", "misin", "miyim", "midir", "mudur", "mudir", "miyiz"]);

/** English openers that turn a condition into a diagnosis question. */
const EN_OPENERS: readonly Pattern[] = [
  p("is it"),
  p("is this"),
  p("is that"),
  p("is my"),
  p("is his"),
  p("is her"),
  p("are my"),
  p("am i"),
  p("is he"),
  p("is she"),
  p("could it be"),
  p("could this be"),
  p("does it look"),
  p("do you think"),
  p("how do i know if"),
  p("how can i tell if"),
];

function tokenMatches(tok: string, pat: string): boolean {
  if (pat === "*") return true;
  if (pat.endsWith("*")) return tok.startsWith(pat.slice(0, -1));
  return tok === pat;
}

/** Index of the first occurrence of `pat` in `toks` at or after `from`, or -1. */
function findPattern(toks: readonly string[], pat: Pattern, from = 0): number {
  outer: for (let i = from; i + pat.length <= toks.length; i++) {
    for (let j = 0; j < pat.length; j++) {
      if (!tokenMatches(toks[i + j]!, pat[j]!)) continue outer;
    }
    return i;
  }
  return -1;
}

function conditionPositions(toks: readonly string[], conditions: readonly string[]): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const c of conditions) {
    const pat = p(c);
    let i = findPattern(toks, pat);
    while (i !== -1) {
      out.push({ start: i, end: i + pat.length });
      i = findPattern(toks, pat, i + 1);
    }
  }
  return out;
}

/**
 * True when the question asks for a medical diagnosis, a medicine choice or a dose.
 * Works for Turkish and English regardless of the selected guide language.
 */
export function isMedicalDiagnosisQuestion(question: string): boolean {
  const toks = tokenize(question);
  if (toks.length === 0) return false;

  if (DIRECT.some((pat) => findPattern(toks, pat) !== -1)) return true;

  for (const opener of HAVE_OPENERS) {
    const at = findPattern(toks, opener);
    if (at === -1) continue;
    const next = toks[at + opener.length];
    if (next !== undefined && !HAVE_NOT_DIAGNOSIS.has(next)) return true;
    // "do I have a/an ..." -> look at the next couple of words for a condition
    const tail = toks.slice(at + opener.length, at + opener.length + 3);
    if (tail.some((tok) => HAVE_CONDITIONS.some((c) => tokenMatches(tok, c)))) return true;
  }

  // Turkish: condition word followed (within two tokens) by a question particle: "kolum kırık mı",
  // "bu yanık ciddi mi", "kırılmış olabilir mi".
  for (const { end } of conditionPositions(toks, CONDITIONS_TR)) {
    for (let k = end; k < Math.min(toks.length, end + 3); k++) {
      if (TR_PARTICLES.has(toks[k]!)) return true;
    }
  }

  // English: an opener before a condition word: "is my arm broken", "could it be a stroke", "am I dying".
  const conds = conditionPositions(toks, CONDITIONS_EN);
  if (conds.length > 0) {
    for (const opener of EN_OPENERS) {
      const at = findPattern(toks, opener);
      if (at === -1) continue;
      if (conds.some(({ start }) => start >= at + opener.length && start - (at + opener.length) <= 4)) return true;
    }
  }
  return false;
}
