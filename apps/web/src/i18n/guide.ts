import { defineMessages } from "./core.ts";

/** UI copy for the guide feature (owned by the guide feature agent). */
export const guideMessages = defineMessages({
  tr: {
    title: "Rehber",
    intro:
      "Sorunuzu yazın. Yanıtlar yalnızca cihazda saklanan resmi hazırlık rehberlerinden alıntılanır; internet gerekmez.",
    guideLanguage: "Rehber dili",
    langTr: "Türkçe",
    langEn: "English",
    questionLabel: "Sorunuz",
    questionPlaceholder: "Örn. Gaz kokusu var, ne yapmalıyım?",
    ask: "Sor",
    clear: "Temizle",
    examples: "Örnek sorular",
    emptyQuestion: "Önce bir soru yazın.",

    notInGuideTitle: "Bu rehberde yok — 112'yi arayın",
    notInGuideBody:
      "Saklanan rehberde bu soruya uyan bir bölüm bulunamadı. Iris kendi bilgisiyle yanıt vermez. Acil bir durumdaysanız 112'yi arayın.",
    medicalTitle: "Tıbbi tanı veremeyiz — 112'yi arayın",
    medicalBody:
      "Bu soru bir tıbbi tanı, ilaç ya da doz kararı gerektiriyor. Iris tanı koymaz ve ilaç önermez. Lütfen 112'yi arayın. Aşağıdaki ilk yardım bölümleri yalnızca rehberin kendi metnidir.",
    medicalBrowse: "Rehberdeki ilk yardım bölümlerine göz at",
    modelNotInGuide:
      "Model, bulunan bölümlerin bu soruyu yanıtlamadığını belirtti. Bölümleri aşağıda kendiniz okuyabilirsiniz.",

    answerTitle: "Rehberden yanıt",
    answerHint: "Vurgulanan cümleler rehberden birebir alıntıdır.",
    thinking: "Rehber bölümlerinden alıntılı yanıt hazırlanıyor…",
    cancel: "Durdur",
    passagesOnlyTitle: "Rehberdeki ilgili bölümler",
    noAi: "Bu cihazda yapay zekâ kullanılamıyor. Rehberin ilgili bölümleri olduğu gibi aşağıda.",
    unverified:
      "Modelin yanıtı rehber metniyle doğrulanamadığı için gösterilmedi. Bunun yerine rehberin kendi bölümleri aşağıda.",
    aiError: "Yanıt üretilemedi ({reason}). Rehberin ilgili bölümleri aşağıda.",
    aiReasonTimeout: "zaman aşımı",
    aiReasonBlocked: "model yanıt vermedi",
    aiReasonFailed: "hata",
    cancelled: "Durduruldu. Rehberin ilgili bölümleri aşağıda.",
    passagesHeading: "Bulunan bölümler",
    passagesHeadingCount: "Bulunan bölümler ({count})",
    quotedTag: "alıntılandı",
    relatedPassages: "İlgili olabilecek bölümler (yanıt olmayabilir)",

    source: "Kaynak",
    published: "Tarih",
    licence: "Lisans",
    openSource: "Kaynağı aç",
    section: "Bölüm",

    browseTitle: "Bölümlere göz at",
    browseIntro: "Rehberin tamamı cihazda; çevrimdışı okuyabilirsiniz.",
    browseFilter: "Bölümlerde ara",
    browseFilterPlaceholder: "Örn. çanta, yangın, ilk yardım",
    browseCount: "{sections} bölüm, {passages} paragraf",
    browseNoMatch: "Eşleşen bölüm yok.",
    packVersion: "Rehber sürümü {version}",
    sourcesTitle: "Kaynaklar",
    disclaimer:
      "Metinler kamuya açık belgelerden, kaynak gösterilerek ve değiştirilmeden alıntılanmıştır. Iris bu kurumlarla bağlantılı değildir ve onlar adına konuşmaz.",
    call112: "112'yi ara",

    explainTitle: "Daha uzun açıklama",
    explainOffer:
      "Çevrimiçi: yalnızca yukarıdaki rehber bölümleri buluttaki modele gönderilir; yanıt yine rehberden birebir alıntı olmalıdır.",
    explainAction: "Daha uzun açıkla",
    explainLoading: "Aynı rehber bölümlerinden daha uzun açıklama hazırlanıyor…",
    explainSources: "Kaynaklar",
    explainUnverified:
      "Daha uzun açıklama rehber metniyle doğrulanamadığı için gösterilmedi. Rehberin kendi bölümleri aşağıda.",
    explainUnavailable: "Daha uzun açıklama şu anda alınamadı. Rehberin kendi bölümleri aşağıda.",
  },
  en: {
    title: "Guide",
    intro:
      "Type your question. Answers are quoted only from the official preparedness guides stored on this device; no internet needed.",
    guideLanguage: "Guide language",
    langTr: "Türkçe",
    langEn: "English",
    questionLabel: "Your question",
    questionPlaceholder: "E.g. I smell gas, what should I do?",
    ask: "Ask",
    clear: "Clear",
    examples: "Example questions",
    emptyQuestion: "Type a question first.",

    notInGuideTitle: "Not in the guide — call 112",
    notInGuideBody:
      "No part of the stored guide matches this question. Iris does not answer from its own knowledge. If this is an emergency, call 112.",
    medicalTitle: "We can't give a medical diagnosis — call 112",
    medicalBody:
      "This question needs a medical diagnosis, medicine or dose decision. Iris does not diagnose or recommend medicine. Please call 112. The first-aid sections below are only the guide's own text.",
    medicalBrowse: "Browse the guide's first-aid sections",
    modelNotInGuide:
      "The model said the passages found do not answer this question. You can read them yourself below.",

    answerTitle: "Answer from the guide",
    answerHint: "Highlighted sentences are quoted word for word from the guide.",
    thinking: "Preparing an answer quoted from the guide passages…",
    cancel: "Stop",
    passagesOnlyTitle: "Relevant guide sections",
    noAi: "AI is not available on this device. The relevant guide sections are shown below as written.",
    unverified:
      "The model's answer could not be verified against the guide text, so it is not shown. The guide's own sections are below instead.",
    aiError: "Could not produce an answer ({reason}). The relevant guide sections are below.",
    aiReasonTimeout: "timed out",
    aiReasonBlocked: "the model gave no answer",
    aiReasonFailed: "error",
    cancelled: "Stopped. The relevant guide sections are below.",
    passagesHeading: "Sections found",
    passagesHeadingCount: "Sections found ({count})",
    quotedTag: "quoted",
    relatedPassages: "Possibly related sections (may not answer it)",

    source: "Source",
    published: "Date",
    licence: "Licence",
    openSource: "Open source",
    section: "Section",

    browseTitle: "Browse sections",
    browseIntro: "The whole guide is on this device; you can read it offline.",
    browseFilter: "Search sections",
    browseFilterPlaceholder: "E.g. kit, fire, first aid",
    browseCount: "{sections} sections, {passages} paragraphs",
    browseNoMatch: "No matching section.",
    packVersion: "Guide version {version}",
    sourcesTitle: "Sources",
    disclaimer:
      "Texts are quoted verbatim, with attribution, from public documents. Iris is not affiliated with these organisations and does not speak for them.",
    call112: "Call 112",

    explainTitle: "Longer explanation",
    explainOffer:
      "Online: only the guide sections above are sent to the cloud model; the reply must still quote the guide word for word.",
    explainAction: "Explain in more detail",
    explainLoading: "Preparing a longer explanation from the same guide sections…",
    explainSources: "Sources",
    explainUnverified:
      "The longer explanation could not be verified against the guide text, so it is not shown. The guide's own sections are below.",
    explainUnavailable: "A longer explanation is not available right now. The guide's own sections are below.",
  },
});

export type GuideMessageKey = keyof (typeof guideMessages)["en"];

/** Guide-pack version notice (Guide and Settings). */
export const guideVersionMessages = defineMessages({
  tr: {
    guidesVersionDiffers:
      "Rehber paketi sürümü farklı: bu cihazda {bundled}, duyurulan {latest}. Yanıtlar cihazdaki paketten (kaynağı ve tarihiyle) alıntılanmaya devam eder; yeni paket için uygulamayı güncelleyin.",
    guidesVersionCurrent: "Rehber paketi güncel ({version}).",
  },
  en: {
    guidesVersionDiffers:
      "Guide pack version differs: {bundled} on this device, {latest} announced. Answers keep quoting the stored pack (with its source and date); update the app to get the new pack.",
    guidesVersionCurrent: "Guide pack is up to date ({version}).",
  },
});
