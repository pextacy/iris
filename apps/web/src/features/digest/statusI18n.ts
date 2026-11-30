/**
 * Offline, deterministic translation of Iris status codes into many languages.
 * A status code carries only fixed fields (state, people, injured, building, needs, location), so it can be
 * rendered in any language from phrase tables with no model and no network. Free text still needs the
 * translate model (PREFER_IN_CLOUD); this covers the life relevant part, offline.
 */
import { decodeAll, type Need, type StatusFields } from "@iris/core";
import { readableStatusLines } from "./logic.ts";

interface Phrases {
  state: Record<StatusFields["state"], string>;
  alone: string;
  people: (n: number) => string;
  noInjured: string;
  injured: (n: number) => string;
  building: [string, string, string, string];
  need: Record<Need, string>;
  needs: (list: string) => string;
  location: string;
  unnamed: string;
  sep: string;
  rtl?: boolean;
}

const P: Record<string, Phrases> = {
  ar: {
    state: { S: "بأمان", H: "بحاجة إلى مساعدة", T: "عالق تحت الأنقاض", I: "معه مصاب", U: "الحالة غير معروفة" },
    alone: "وحده", people: (n) => `${n} أشخاص معه`, noInjured: "لا مصابين", injured: (n) => `${n} مصابين`,
    building: ["المبنى سليم", "المبنى متضرر", "المبنى منهار", "في الخارج"],
    need: { W: "ماء", F: "طعام", M: "دواء", X: "مأوى", C: "شحن", E: "إنقاذ" },
    needs: (l) => `يحتاج: ${l}`, location: "تمت مشاركة الموقع", unnamed: "بدون اسم", sep: "، ", rtl: true,
  },
  kmr: {
    state: { S: "ewle ye", H: "alîkarî lazim e", T: "di bin kavilan de ye", I: "birîndarek li cem e", U: "rewş nayê zanîn" },
    alone: "bi tenê", people: (n) => `${n} kes`, noInjured: "birîndar tune", injured: (n) => `${n} birîndar`,
    building: ["avahî saxlem e", "avahî zirar dîtiye", "avahî hilweşiyaye", "li derve ye"],
    need: { W: "av", F: "xwarin", M: "derman", X: "star", C: "şarj", E: "rizgarkirin" },
    needs: (l) => `hewcedarî: ${l}`, location: "cih hate parvekirin", unnamed: "Bênav", sep: ", ",
  },
  fa: {
    state: { S: "در امان است", H: "به کمک نیاز دارد", T: "زیر آوار است", I: "یک مجروح همراهش است", U: "وضعیت نامشخص" },
    alone: "تنها", people: (n) => `${n} نفر`, noInjured: "بدون مجروح", injured: (n) => `${n} مجروح`,
    building: ["ساختمان سالم", "ساختمان آسیب دیده", "ساختمان فرو ریخته", "بیرون است"],
    need: { W: "آب", F: "غذا", M: "دارو", X: "سرپناه", C: "شارژ", E: "نجات" },
    needs: (l) => `نیاز: ${l}`, location: "موقعیت ارسال شد", unnamed: "بی‌نام", sep: "، ", rtl: true,
  },
  ru: {
    state: { S: "в безопасности", H: "нужна помощь", T: "под завалами", I: "рядом раненый", U: "состояние неизвестно" },
    alone: "один", people: (n) => `${n} чел.`, noInjured: "раненых нет", injured: (n) => `раненых: ${n}`,
    building: ["здание цело", "здание повреждено", "здание разрушено", "на улице"],
    need: { W: "вода", F: "еда", M: "лекарства", X: "укрытие", C: "зарядка", E: "спасение" },
    needs: (l) => `нужно: ${l}`, location: "местоположение отправлено", unnamed: "Без имени", sep: ", ",
  },
  uk: {
    state: { S: "у безпеці", H: "потрібна допомога", T: "під завалами", I: "поруч поранений", U: "стан невідомий" },
    alone: "сам", people: (n) => `${n} осіб`, noInjured: "поранених немає", injured: (n) => `поранених: ${n}`,
    building: ["будівля ціла", "будівля пошкоджена", "будівля зруйнована", "на вулиці"],
    need: { W: "вода", F: "їжа", M: "ліки", X: "притулок", C: "зарядка", E: "порятунок" },
    needs: (l) => `потрібно: ${l}`, location: "місцезнаходження надіслано", unnamed: "Без імені", sep: ", ",
  },
  az: {
    state: { S: "təhlükəsizdir", H: "kömək lazımdır", T: "dağıntı altındadır", I: "yanında yaralı var", U: "vəziyyət bilinmir" },
    alone: "təkdir", people: (n) => `${n} nəfər`, noInjured: "yaralı yoxdur", injured: (n) => `${n} yaralı`,
    building: ["bina salamatdır", "bina zədələnib", "bina uçub", "çöldədir"],
    need: { W: "su", F: "yemək", M: "dərman", X: "sığınacaq", C: "enerji", E: "xilasetmə" },
    needs: (l) => `ehtiyac: ${l}`, location: "məkan paylaşıldı", unnamed: "Adsız", sep: ", ",
  },
  de: {
    state: { S: "in Sicherheit", H: "braucht Hilfe", T: "verschüttet", I: "mit einer verletzten Person", U: "Zustand unbekannt" },
    alone: "allein", people: (n) => `${n} ${n === 1 ? "Person" : "Personen"}`, noInjured: "keine Verletzten", injured: (n) => `${n} verletzt`,
    building: ["Gebäude intakt", "Gebäude beschädigt", "Gebäude eingestürzt", "draußen"],
    need: { W: "Wasser", F: "Essen", M: "Medikamente", X: "Unterkunft", C: "Strom zum Laden", E: "Rettung" },
    needs: (l) => `braucht: ${l}`, location: "Standort geteilt", unnamed: "Ohne Namen", sep: ", ",
  },
  fr: {
    state: { S: "en sécurité", H: "a besoin d'aide", T: "coincé sous les décombres", I: "avec une personne blessée", U: "état inconnu" },
    alone: "seul", people: (n) => `${n} ${n === 1 ? "personne" : "personnes"}`, noInjured: "aucun blessé", injured: (n) => `${n} ${n === 1 ? "blessé" : "blessés"}`,
    building: ["bâtiment intact", "bâtiment endommagé", "bâtiment effondré", "dehors"],
    need: { W: "eau", F: "nourriture", M: "médicaments", X: "abri", C: "recharge", E: "secours" },
    needs: (l) => `besoins : ${l}`, location: "position partagée", unnamed: "Sans nom", sep: ", ",
  },
  es: {
    state: { S: "a salvo", H: "necesita ayuda", T: "atrapado bajo escombros", I: "con una persona herida", U: "estado desconocido" },
    alone: "solo", people: (n) => `${n} ${n === 1 ? "persona" : "personas"}`, noInjured: "sin heridos", injured: (n) => `${n} ${n === 1 ? "herido" : "heridos"}`,
    building: ["edificio intacto", "edificio dañado", "edificio derrumbado", "afuera"],
    need: { W: "agua", F: "comida", M: "medicinas", X: "refugio", C: "carga", E: "rescate" },
    needs: (l) => `necesita: ${l}`, location: "ubicación compartida", unnamed: "Sin nombre", sep: ", ",
  },
  it: {
    state: { S: "al sicuro", H: "ha bisogno di aiuto", T: "sotto le macerie", I: "con una persona ferita", U: "stato sconosciuto" },
    alone: "da solo", people: (n) => `${n} ${n === 1 ? "persona" : "persone"}`, noInjured: "nessun ferito", injured: (n) => `${n} ${n === 1 ? "ferito" : "feriti"}`,
    building: ["edificio integro", "edificio danneggiato", "edificio crollato", "all'aperto"],
    need: { W: "acqua", F: "cibo", M: "medicine", X: "riparo", C: "ricarica", E: "soccorso" },
    needs: (l) => `servono: ${l}`, location: "posizione condivisa", unnamed: "Senza nome", sep: ", ",
  },
  pt: {
    state: { S: "em segurança", H: "precisa de ajuda", T: "preso sob escombros", I: "com uma pessoa ferida", U: "estado desconhecido" },
    alone: "sozinho", people: (n) => `${n} ${n === 1 ? "pessoa" : "pessoas"}`, noInjured: "sem feridos", injured: (n) => `${n} ${n === 1 ? "ferido" : "feridos"}`,
    building: ["prédio intacto", "prédio danificado", "prédio desabou", "do lado de fora"],
    need: { W: "água", F: "comida", M: "remédios", X: "abrigo", C: "carregador", E: "resgate" },
    needs: (l) => `precisa: ${l}`, location: "localização compartilhada", unnamed: "Sem nome", sep: ", ",
  },
  nl: {
    state: { S: "in veiligheid", H: "heeft hulp nodig", T: "bedolven onder puin", I: "met een gewonde", U: "toestand onbekend" },
    alone: "alleen", people: (n) => `${n} ${n === 1 ? "persoon" : "personen"}`, noInjured: "geen gewonden", injured: (n) => `${n} ${n === 1 ? "gewonde" : "gewonden"}`,
    building: ["gebouw intact", "gebouw beschadigd", "gebouw ingestort", "buiten"],
    need: { W: "water", F: "eten", M: "medicijnen", X: "onderdak", C: "opladen", E: "redding" },
    needs: (l) => `nodig: ${l}`, location: "locatie gedeeld", unnamed: "Naamloos", sep: ", ",
  },
  pl: {
    state: { S: "bezpieczny", H: "potrzebuje pomocy", T: "pod gruzami", I: "z osobą ranną", U: "stan nieznany" },
    alone: "sam", people: (n) => `${n} os.`, noInjured: "brak rannych", injured: (n) => `rannych: ${n}`,
    building: ["budynek cały", "budynek uszkodzony", "budynek zawalony", "na zewnątrz"],
    need: { W: "woda", F: "jedzenie", M: "leki", X: "schronienie", C: "ładowanie", E: "ratunek" },
    needs: (l) => `potrzeby: ${l}`, location: "lokalizacja udostępniona", unnamed: "Bez imienia", sep: ", ",
  },
  el: {
    state: { S: "ασφαλής", H: "χρειάζεται βοήθεια", T: "εγκλωβισμένος στα συντρίμμια", I: "μαζί με τραυματία", U: "άγνωστη κατάσταση" },
    alone: "μόνος", people: (n) => `${n} άτομα`, noInjured: "κανένας τραυματίας", injured: (n) => `${n} τραυματίες`,
    building: ["κτίριο ακέραιο", "κτίριο με ζημιές", "κτίριο κατέρρευσε", "έξω"],
    need: { W: "νερό", F: "τροφή", M: "φάρμακα", X: "στέγη", C: "φόρτιση", E: "διάσωση" },
    needs: (l) => `ανάγκες: ${l}`, location: "η τοποθεσία κοινοποιήθηκε", unnamed: "Χωρίς όνομα", sep: ", ",
  },
  ro: {
    state: { S: "în siguranță", H: "are nevoie de ajutor", T: "prins sub dărâmături", I: "cu o persoană rănită", U: "stare necunoscută" },
    alone: "singur", people: (n) => `${n} ${n === 1 ? "persoană" : "persoane"}`, noInjured: "fără răniți", injured: (n) => `${n} răniți`,
    building: ["clădire intactă", "clădire avariată", "clădire prăbușită", "afară"],
    need: { W: "apă", F: "mâncare", M: "medicamente", X: "adăpost", C: "încărcare", E: "salvare" },
    needs: (l) => `nevoi: ${l}`, location: "locație trimisă", unnamed: "Fără nume", sep: ", ",
  },
  zh: {
    state: { S: "安全", H: "需要帮助", T: "被困在废墟下", I: "身边有伤员", U: "状态未知" },
    alone: "独自一人", people: (n) => `${n}人`, noInjured: "无人受伤", injured: (n) => `${n}人受伤`,
    building: ["建筑完好", "建筑受损", "建筑倒塌", "在室外"],
    need: { W: "水", F: "食物", M: "药品", X: "住所", C: "充电", E: "救援" },
    needs: (l) => `需要：${l}`, location: "已共享位置", unnamed: "未署名", sep: "，",
  },
  ja: {
    state: { S: "無事", H: "助けが必要", T: "がれきの下に閉じ込められている", I: "けが人と一緒", U: "状況不明" },
    alone: "一人", people: (n) => `${n}人`, noInjured: "けが人なし", injured: (n) => `けが人${n}人`,
    building: ["建物は無事", "建物が損傷", "建物が倒壊", "屋外にいる"],
    need: { W: "水", F: "食料", M: "薬", X: "避難所", C: "充電", E: "救助" },
    needs: (l) => `必要：${l}`, location: "位置情報を共有", unnamed: "名前なし", sep: "、",
  },
  ko: {
    state: { S: "안전함", H: "도움 필요", T: "잔해 아래 갇힘", I: "부상자와 함께 있음", U: "상태 알 수 없음" },
    alone: "혼자", people: (n) => `${n}명`, noInjured: "부상자 없음", injured: (n) => `부상자 ${n}명`,
    building: ["건물 이상 없음", "건물 손상", "건물 붕괴", "실외"],
    need: { W: "물", F: "식량", M: "약", X: "대피소", C: "충전", E: "구조" },
    needs: (l) => `필요: ${l}`, location: "위치 공유됨", unnamed: "이름 없음", sep: ", ",
  },
  hi: {
    state: { S: "सुरक्षित", H: "मदद चाहिए", T: "मलबे में फंसे हैं", I: "साथ में घायल व्यक्ति", U: "स्थिति अज्ञात" },
    alone: "अकेले", people: (n) => `${n} लोग`, noInjured: "कोई घायल नहीं", injured: (n) => `${n} घायल`,
    building: ["इमारत सुरक्षित", "इमारत क्षतिग्रस्त", "इमारत गिर गई", "बाहर हैं"],
    need: { W: "पानी", F: "भोजन", M: "दवा", X: "आश्रय", C: "चार्जिंग", E: "बचाव" },
    needs: (l) => `ज़रूरत: ${l}`, location: "स्थान साझा किया गया", unnamed: "बिना नाम", sep: ", ",
  },
  ur: {
    state: { S: "محفوظ", H: "مدد چاہیے", T: "ملبے تلے پھنسے ہیں", I: "ساتھ میں زخمی ہے", U: "حالت معلوم نہیں" },
    alone: "اکیلے", people: (n) => `${n} افراد`, noInjured: "کوئی زخمی نہیں", injured: (n) => `${n} زخمی`,
    building: ["عمارت محفوظ", "عمارت کو نقصان", "عمارت گر گئی", "باہر ہیں"],
    need: { W: "پانی", F: "کھانا", M: "دوا", X: "پناہ", C: "چارجنگ", E: "ریسکیو" },
    needs: (l) => `ضرورت: ${l}`, location: "مقام شیئر کیا گیا", unnamed: "بے نام", sep: "، ", rtl: true,
  },
  id: {
    state: { S: "aman", H: "butuh bantuan", T: "terjebak di bawah reruntuhan", I: "bersama orang terluka", U: "kondisi tidak diketahui" },
    alone: "sendirian", people: (n) => `${n} orang`, noInjured: "tidak ada yang terluka", injured: (n) => `${n} terluka`,
    building: ["bangunan utuh", "bangunan rusak", "bangunan runtuh", "di luar"],
    need: { W: "air", F: "makanan", M: "obat", X: "tempat berlindung", C: "pengisian daya", E: "penyelamatan" },
    needs: (l) => `butuh: ${l}`, location: "lokasi dibagikan", unnamed: "Tanpa nama", sep: ", ",
  },
  he: {
    state: { S: "בטוח", H: "זקוק לעזרה", T: "לכוד מתחת להריסות", I: "עם פצוע", U: "מצב לא ידוע" },
    alone: "לבד", people: (n) => `${n} אנשים`, noInjured: "אין פצועים", injured: (n) => `${n} פצועים`,
    building: ["הבניין תקין", "הבניין ניזוק", "הבניין קרס", "בחוץ"],
    need: { W: "מים", F: "מזון", M: "תרופות", X: "מחסה", C: "טעינה", E: "חילוץ" },
    needs: (l) => `צריך: ${l}`, location: "המיקום שותף", unnamed: "ללא שם", sep: ", ", rtl: true,
  },
};

/** Languages Iris can render a status code into with no model and no network (tr and en come from core). */
export const OFFLINE_STATUS_LANGS: ReadonlySet<string> = new Set(["tr", "en", ...Object.keys(P)]);

export function describeStatusIn(f: StatusFields, code: string): string | null {
  const p = P[code];
  if (!p) return null;
  const parts = [p.state[f.state]];
  if (f.people != null) parts.push(f.people === 0 ? p.alone : p.people(f.people));
  if (f.injured != null) parts.push(f.injured === 0 ? p.noInjured : p.injured(f.injured));
  if (f.building != null && p.building[f.building]) parts.push(p.building[f.building]);
  if (f.needs?.length) parts.push(p.needs(f.needs.map((n) => p.need[n]).join(p.sep)));
  if (f.geohash) parts.push(p.location);
  return parts.join(p.sep);
}

/** Every valid status code in the text, rendered in the target language. Empty if the language has no table. */
export function statusLinesIn(text: string, code: string): string[] {
  if (code === "tr" || code === "en") return readableStatusLines(text, code);
  const p = P[code];
  if (!p) return [];
  return decodeAll(text).map((r) => {
    const name = r.fields.name || p.unnamed;
    return `${name}: ${describeStatusIn(r.fields, code)}`;
  });
}
