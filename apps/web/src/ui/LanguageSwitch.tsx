import { commonMessages } from "../i18n/common.ts";
import { LANGS, useLang, useT } from "../i18n/index.ts";

export function LanguageSwitch() {
  const { lang, setLang } = useLang();
  const t = useT(commonMessages);
  return (
    <div className="segmented" role="group" aria-label={t("language")}>
      {LANGS.map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)} lang={l}>
          {l === "tr" ? "TR" : "EN"}
        </button>
      ))}
    </div>
  );
}
