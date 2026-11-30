import { useId, useMemo, useState } from "react";
import { useLang } from "../../i18n/index.ts";
import { Button, Card, Progress, Row, Stack } from "../../ui/index.ts";
import { GuideQuote, SourceLine, type PT } from "./Cite.tsx";
import { buildGoBag, GO_BAG_CATEGORIES, goBagSectionPassages, type GoBagItem } from "./guide.ts";
import { LIMITS, newId, str, type PrepareState } from "./store.ts";

type Update = (fn: (s: PrepareState) => PrepareState) => void;

export function goBagProgress(state: PrepareState, lang: "tr" | "en"): { done: number; total: number } {
  const { items } = buildGoBag(lang);
  const checked = new Set(state.checked[lang]);
  const done = items.filter((i) => checked.has(i.id)).length + state.custom.filter((c) => c.done).length;
  return { done, total: items.length + state.custom.length };
}

export function GoBag({ state, update, t }: { state: PrepareState; update: Update; t: PT }) {
  const { lang } = useLang();
  const { items } = buildGoBag(lang);
  const checked = useMemo(() => new Set(state.checked[lang]), [state.checked, lang]);
  const { done, total } = goBagProgress(state, lang);
  const [draft, setDraft] = useState("");
  const inputId = useId();

  const toggle = (id: string) =>
    update((s) => {
      const cur = new Set(s.checked[lang]);
      if (cur.has(id)) cur.delete(id);
      else cur.add(id);
      return { ...s, checked: { ...s.checked, [lang]: [...cur] } };
    });

  const addCustom = () => {
    const label = str(draft, LIMITS.short).trim();
    if (!label) return;
    update((s) =>
      s.custom.length >= LIMITS.custom ? s : { ...s, custom: [...s.custom, { id: newId(), label, done: false }] },
    );
    setDraft("");
  };

  const byCat = GO_BAG_CATEGORIES.map((c) => ({ cat: c, items: items.filter((i) => i.category === c) })).filter(
    (g) => g.items.length > 0,
  );

  return (
    <Stack>
      <Card>
        <Stack>
          <p>{t("bagIntro")}</p>
          <div>
            <p className="prep-progress-label" aria-live="polite">
              {t("bagProgress", { done, total })}
            </p>
            <Progress value={total ? done / total : 0} label={t("bagProgressLabel")} />
          </div>
          {state.plan.bagLocation ? (
            <p className="small">
              <strong>{t("bagLocation")}:</strong> {state.plan.bagLocation}
            </p>
          ) : null}
          <p className="small muted">{t("bagLangNote")}</p>
        </Stack>
      </Card>

      {byCat.map((g) => (
        <Card key={g.cat}>
          <h2 className="prep-h2">{t(`cat_${g.cat}`)}</h2>
          <ul className="prep-checklist">
            {g.items.map((item) => (
              <BagItem key={item.id} item={item} checked={checked.has(item.id)} onToggle={() => toggle(item.id)} t={t} lang={lang} />
            ))}
          </ul>
        </Card>
      ))}

      <Card>
        <Stack>
          <div>
            <h2 className="prep-h2">{t("customTitle")}</h2>
            <p className="small muted">{t("customHint")}</p>
          </div>
          {state.custom.length ? (
            <ul className="prep-checklist">
              {state.custom.map((c) => (
                <li key={c.id} className="prep-check">
                  <label className="prep-check-label">
                    <input
                      type="checkbox"
                      checked={c.done}
                      onChange={() =>
                        update((s) => ({ ...s, custom: s.custom.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)) }))
                      }
                    />
                    <span>{c.label}</span>
                  </label>
                  <Button
                    variant="ghost"
                    aria-label={`${t("customRemove")}: ${c.label}`}
                    onClick={() => update((s) => ({ ...s, custom: s.custom.filter((x) => x.id !== c.id) }))}
                  >
                    {t("customRemove")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              addCustom();
            }}
          >
            <label htmlFor={inputId} className="visually-hidden">
              {t("customTitle")}
            </label>
            <input
              id={inputId}
              className="input prep-grow"
              value={draft}
              maxLength={LIMITS.short}
              placeholder={t("customPh")}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" disabled={!draft.trim() || state.custom.length >= LIMITS.custom}>
              {t("customAdd")}
            </Button>
          </form>
        </Stack>
      </Card>

      <Card>
        <details className="prep-hints">
          <summary>{t("bagSections")}</summary>
          <div className="stack">
            {goBagSectionPassages(lang).map((p) => (
              <div key={p.id}>
                <h3 className="prep-h3">{p.section}</h3>
                <GuideQuote passage={p} />
              </div>
            ))}
            <p className="small muted">{t("publicDoc")}</p>
          </div>
        </details>
      </Card>

      <Row>
        <Button
          variant="ghost"
          disabled={done === 0}
          onClick={() => {
            if (!window.confirm(t("bagResetConfirm"))) return;
            update((s) => ({ ...s, checked: { ...s.checked, [lang]: [] }, custom: s.custom.map((c) => ({ ...c, done: false })) }));
          }}
        >
          {t("bagReset")}
        </Button>
      </Row>
    </Stack>
  );
}

function BagItem({
  item,
  checked,
  onToggle,
  t,
  lang,
}: {
  item: GoBagItem;
  checked: boolean;
  onToggle: () => void;
  t: PT;
  lang: "tr" | "en";
}) {
  return (
    <li className="prep-check" data-done={checked || undefined}>
      <label className="prep-check-label">
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span lang={lang}>{item.label}</span>
      </label>
      <details className="prep-cite">
        <summary className="small">
          {t("showSource")} · {item.passage.id}
        </summary>
        <blockquote lang={lang}>{item.passage.text}</blockquote>
        <SourceLine passage={item.passage} lang={lang} />
      </details>
    </li>
  );
}
