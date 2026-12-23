"use client";

// The curriculum editor (spec 174, WP 4.3; plan D3, D8, E4): one activity's parts and blocks as forms, saved as they are
// written, with what stops publishing beside the preview. One block is open at a time. The server decides everything
// again: who may, what may be stored, what may be published.

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { MAX_BLOCKS, MAX_PARTS, type Problem } from "@gml/shared/workbook";
import { publishAction } from "@/app/(authenticated)/admin/programmes/workbook/actions";
import { duplicateActivityAction, loadDraftAction, saveDraftAction } from "@/app/(authenticated)/admin/programmes/workbook/editor-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton, ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { Autosave, type Send } from "./autosave";
import { BOX, BUTTON, button, describe, FIELD, fields, GROUP, HINT, INPUT, movers, remover, ROW, showIfField, STACK, textField, tick, TICK, type Kit, type MediaChoice } from "./forms";
import { differences, type Difference, type Side } from "./merge";
import {
  blocksOf,
  domId,
  FIELDS,
  firstWords,
  get,
  hasText,
  list,
  move,
  moveBlock,
  newBlock,
  newId,
  newPart,
  placeOfProblem,
  PROBLEMS,
  prune,
  put,
  questionChecks,
  releaseProblems,
  renameBlock,
  str,
  type BlockType,
  type Json,
  type Published,
  type QuestionCheck,
} from "./model";

export type EditorProps = {
  activityId: string;
  definition: Json;
  hash: string;
  problems: Problem[];
  /** By code, from the page: what each problem means. */
  problemWords: Record<string, string>;
  published: Published;
  media: MediaChoice[];
  /** The number of the unpublished version, or null when the newest is published. */
  draftNo: number | null;
  compareHref: string | null;
  /** The preview, drawn by the server from what is saved. */
  children?: ReactNode;
};

const TROUBLE = ["signed_out", "retry", "forbidden", "invalid", "not_found", "archived", "too_large", "reviewer_required"];
const TYPES = Object.keys(FIELDS) as BlockType[];
const CARD = { padding: 14, display: "grid", gap: 10, minWidth: 0 } as const;
const H = { margin: 0, fontWeight: 600, fontSize: 15 } as const;
const SEND: Send = { save: saveDraftAction, load: loadDraftAction };

export function Editor(props: EditorProps) {
  const t = useTranslations("workbookAdmin.client");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [, setTick] = useState(0);
  const [store] = useState(
    () =>
      new Autosave(props.activityId, props.definition, props.hash, props.problems, SEND, () => setTick((n) => n + 1), () => router.refresh()),
  );
  useEffect(() => store.start(), [store]);

  // A page drawn again brings what the server now says about the problems, while nothing here is unsaved.
  const drawn = JSON.stringify(props.problems);
  const [shownProblems, setShownProblems] = useState(drawn);
  if (drawn !== shownProblems) {
    setShownProblems(drawn);
    store.take(props.problems);
  }

  const [open, setOpen] = useState<string | null>(null);
  const [translations, setTranslations] = useState(false);
  const [want, setWant] = useState<{ ids: string[] } | null>(null);
  const [same, setSame] = useState<string[]>([]);
  const [adding, setAdding] = useState<Record<string, BlockType>>({});
  const [picks, setPicks] = useState<Record<string, Side>>({});
  const [leaving, setLeaving] = useState<string | null>(null);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const found = want?.ids.map((id) => globalThis.document?.getElementById(id)).find(Boolean);
    found?.focus();
  }, [want]);

  useEffect(() => {
    const win = typeof window === "undefined" ? null : window;
    // On the window, ahead of the application's own handlers: a link or another form of this page waits for the text.
    const link = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      const href = a?.getAttribute("href");
      if (!href || href.startsWith("#") || a!.getAttribute("target") === "_blank" || e.button || e.ctrlKey || e.metaKey || e.shiftKey || !store.unsaved) return;
      // Another view of this page (phone width, a comparison) keeps what is written: it is sent, and nothing is asked.
      const here = win?.location;
      if (here && !store.conflict) {
        const to = new URL(href, here.href);
        if (to.pathname === here.pathname && !to.searchParams.has("step")) return void store.flush();
      }
      e.preventDefault();
      e.stopPropagation();
      setLeaving(href);
    };
    const send = (e: Event) => {
      if (!store.unsaved) return setHeld(false);
      e.preventDefault();
      e.stopPropagation();
      setHeld(true);
      void store.flush();
    };
    // Back from the media page in another tab: what it added is offered. Never with unsaved text: a signed-out page leaves.
    const back = () => {
      if (!store.unsaved) router.refresh();
    };
    win?.addEventListener("click", link, true);
    win?.addEventListener("submit", send, true);
    win?.addEventListener("focus", back);
    return () => {
      win?.removeEventListener("click", link, true);
      win?.removeEventListener("submit", send, true);
      win?.removeEventListener("focus", back);
    };
  }, [store, router]);

  const draft = store.draft;
  const update = (change: (d: Json) => Json) => {
    setHeld(false);
    store.change(change(store.draft));
  };
  const kit: Kit = { t, update, draft, translations, media: props.media };
  const parts = list(draft.parts);
  const blockCount = blocksOf(draft).length;
  const checks = questionChecks(draft, props.published);
  const waiting = checks.filter((c) => c.kind === "reworded" && !same.includes(c.key));
  const problems = [...store.problems, ...releaseProblems(draft)];
  const state = store.state();

  const goTo = (p: Problem) => {
    const at = placeOfProblem(draft, p.where);
    if (at.open) setOpen(at.open);
    if (/\.(hi|bo)$/.test(p.where)) setTranslations(true);
    setWant({ ids: at.ids });
  };

  // ── "is it still the same question?" ──────────────────────────────────────
  const makeNew = (c: QuestionCheck) => {
    const id = newId();
    update((d) => renameBlock(d, c.id, id));
    if (open === c.id) setOpen(id);
  };
  const question = (c: QuestionCheck, anchor?: string) => {
    const words = firstWords(list(parts[c.part]?.blocks)[c.block]) || t("empty");
    return (
      <div key={c.key} id={anchor} tabIndex={anchor ? -1 : undefined} className="card card-hi" style={{ ...CARD, gap: 8 }}>
        <p style={{ margin: 0 }}>{t(c.kind === "changed" ? "same.changed" : same.includes(c.key) ? "same.kept" : "same.ask", { words })}</p>
        <div style={ROW}>
          {c.kind === "changed" ? (
            <>
              {button(t("same.makeNew"), () => makeNew(c), { "aria-label": `${t("same.makeNew")}: ${words}`, className: "btn btn-sm btn-primary" })}
              <ConfirmButton
                action="workbookRevert"
                className="btn btn-sm"
                style={BUTTON}
                aria-label={`${t("same.goBack")}: ${words}`}
                onConfirm={() => update((d) => put(d, ["parts", c.part, "blocks", c.block], props.published[c.id]!.block))}
              >
                {t("same.goBack")}
              </ConfirmButton>
            </>
          ) : (
            <>
              {button(t("same.yes"), () => setSame([...same, c.key]), { "aria-label": `${t("same.yes")}: ${words}`, disabled: same.includes(c.key) })}
              {button(t("same.no"), () => makeNew(c), { "aria-label": `${t("same.no")}: ${words}` })}
            </>
          )}
        </div>
      </div>
    );
  };

  // ── somebody else changed the draft ───────────────────────────────────────
  const conflict = () => {
    const c = store.conflict;
    if (!c) return null;
    const found = differences(c.base, draft, c.theirs);
    const pick = (d: Difference) => picks[d.key] ?? d.suggest;
    const placeOf = (d: Difference) => {
      if (d.key === "order") return t("conflict.order");
      if (d.key === "title" || d.key === "purpose") return t(`field.${d.key}`);
      if (d.key === "reviewed") return t("conflict.reviewed");
      const id = d.key.slice(d.key.indexOf(":") + 1);
      for (const source of [draft, c.theirs]) {
        for (const [i, p] of list(source.parts).entries()) {
          if (p.id === id) return t("partNumber", { number: i + 1 });
          const j = list(p.blocks).findIndex((b) => b.id === id);
          if (j >= 0) return t("atBlock", { part: i + 1, block: j + 1 });
        }
      }
      return "";
    };
    const words = (d: Difference, side: Side) => {
      const value = d[side];
      if (value === undefined) return t("conflict.notThere");
      if (d.key === "reviewed") return (value as string[]).map((l) => t(`language.${l}`)).join(", ");
      if (d.key === "order") {
        const source = side === "mine" ? draft : c.theirs;
        const named = new Map(blocksOf(source).map((b) => [str(b.id), firstWords(b) || t(`type.${str(b.type)}`)]));
        return list(value)
          .map((p, i) => [t("partNumber", { number: i + 1 }), ...(p.blocks as unknown as string[]).map((id) => named.get(id) ?? "")].join("\n"))
          .join("\n");
      }
      return describe({ ...kit, draft: side === "mine" ? draft : c.theirs }, value).join("\n");
    };
    return (
      <section className="card card-hi" style={CARD} aria-labelledby="f-conflict">
        <h2 id="f-conflict" style={H}>
          {t("conflict.title")}
        </h2>
        <p role="alert" style={{ margin: 0 }}>
          {t("conflict.who", {
            name: c.by ?? t("conflict.somebody"),
            when: new Date(c.at).toLocaleString(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }),
          })}
        </p>
        <p style={HINT}>{t("conflict.help")}</p>
        {found.map((d, i) => (
          <fieldset key={d.key} style={GROUP}>
            <legend>{placeOf(d)}</legend>
            {(["mine", "theirs"] as const).map((side) => (
              <label key={side} style={{ ...TICK, alignItems: "flex-start" }}>
                <input type="radio" name={`f-conflict-${i}`} checked={pick(d) === side} onChange={() => setPicks({ ...picks, [d.key]: side })} style={BOX} />
                <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  <strong>{t(`conflict.${side}`)}</strong>
                  {"\n"}
                  {words(d, side)}
                </span>
              </label>
            ))}
          </fieldset>
        ))}
        {button(
          t("conflict.save"),
          () => {
            setPicks({});
            void store.resolve(Object.fromEntries(found.map((d) => [d.key, pick(d)!])));
          },
          { disabled: found.some((d) => !pick(d)), className: "btn btn-primary" },
        )}
      </section>
    );
  };

  // ── one block ─────────────────────────────────────────────────────────────
  const block = (b: Json, i: number, j: number, count: number) => {
    const path = ["parts", i, "blocks", j];
    const id = domId(path);
    const type = b.type as BlockType;
    const isOpen = open === b.id;
    const name = t("blockLine", { type: t(`type.${type}`), words: firstWords(b) || t("empty") });
    const go = (by: -1 | 1) => {
      update((d) => moveBlock(d, i, j, by));
      // The block is drawn in another place, so the focus is put back: on the button pressed, unless it is now off.
      const over = j + by < 0 || j + by >= count;
      const part = over ? i + by : i;
      const at = !over ? j + by : by < 0 ? list(parts[part]?.blocks).length : 0;
      const moved = domId(["parts", part, "blocks", at]);
      const end = by < 0 ? part === 0 && at === 0 : part === parts.length - 1 && at === (over ? list(parts[part]?.blocks).length : count - 1);
      setWant({ ids: [end ? moved : `${moved}-${by < 0 ? "up" : "down"}`] });
    };
    const mine = checks.find((c) => c.part === i && c.block === j);
    return (
      <li key={str(b.id)} style={{ ...GROUP, listStyle: "none" }}>
        <div style={ROW}>
          <button
            type="button"
            id={id}
            className={`btn${isOpen ? " btn-primary" : ""}`}
            style={{ ...BUTTON, flex: "1 1 200px", textAlign: "start", overflowWrap: "anywhere", whiteSpace: "normal" }}
            aria-expanded={isOpen}
            aria-controls={isOpen ? `${id}-form` : undefined}
            onClick={() => setOpen(isOpen ? null : str(b.id))}
          >
            {name}
          </button>
          {movers(kit, name, i === 0 && j === 0, i === parts.length - 1 && j === count - 1, go, id)}
          {remover(kit, hasText(b), name, () => {
            update((d) => prune(put(d, path, undefined)));
            setWant({ ids: [domId(["parts", i, "add"])] });
          })}
        </div>
        {isOpen ? (
          <div id={`${id}-form`} style={STACK}>
            {mine ? question(mine, domId([...path, "id"])) : null}
            {fields(kit, FIELDS[type] ?? [], path, b, b)}
            {showIfField(kit, path, b)}
          </div>
        ) : null}
      </li>
    );
  };

  // ── one part ──────────────────────────────────────────────────────────────
  const part = (p: Json, i: number) => {
    const blocks = list(p.blocks);
    const name = t("partNumber", { number: i + 1 });
    const addId = domId(["parts", i, "add"]);
    // One upload box in an activity: once it is there, it is not offered, nor left chosen.
    const offered = TYPES.filter((x) => x !== "upload" || !blocksOf(draft).some((b) => b.type === "upload"));
    const chosen = adding[str(p.id)];
    const type = chosen && offered.includes(chosen) ? chosen : "text";
    return (
      <section key={str(p.id)} style={GROUP} aria-label={name}>
        <div style={ROW}>
          <h3 style={{ ...H, flex: "1 1 120px" }}>{name}</h3>
          {movers(kit, name, i === 0, i === parts.length - 1, (by) => update((d) => put(d, ["parts"], move(list(d.parts), i, by))))}
          {remover(kit, hasText(p), name, () => {
            update((d) => prune(put(d, ["parts", i], undefined)));
            setWant({ ids: [domId(["parts"])] });
          })}
        </div>
        {textField(kit, ["parts", i, "title"], p.title, t("field.partTitle"))}
        <ol style={{ ...STACK, margin: 0, padding: 0, listStyle: "none" }}>{blocks.map((b, j) => block(b, i, j, blocks.length))}</ol>
        <div style={{ ...ROW, alignItems: "end" }}>
          <label htmlFor={addId} style={{ ...FIELD, flex: "1 1 200px" }}>
            {t("newBlock")}
            <select id={addId} className="text" style={INPUT} value={type} onChange={(e) => setAdding({ ...adding, [str(p.id)]: e.target.value as BlockType })}>
              {offered.map((x) => (
                <option key={x} value={x}>
                  {t(`type.${x}`)}
                </option>
              ))}
            </select>
          </label>
          {button(
            t("addBlock"),
            () => {
              const made = newBlock(type);
              update((d) => put(d, ["parts", i, "blocks"], [...list(get(d, ["parts", i, "blocks"])), made]));
              setOpen(str(made.id));
              // The first field of the new block.
              const first = FIELDS[type][0]!;
              const at = ["parts", i, "blocks", blocks.length, first.key];
              setWant({ ids: [domId([...at, "en"]), domId(at), domId(["parts", i, "blocks", blocks.length])] });
            },
            { id: domId(["parts", i, "blocks"]), disabled: blockCount >= MAX_BLOCKS },
          )}
        </div>
      </section>
    );
  };

  const reviewed = Array.isArray(draft.reviewed) ? (draft.reviewed as string[]) : [];
  const stale = !store.unsaved && !store.knows(props.hash);

  return (
    <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
      {stale ? (
        <div role="alert" className="card card-hi" style={CARD}>
          <p style={{ margin: 0 }}>{t("stale")}</p>
          {button(t("showTheirs"), () => store.adopt(props.definition, props.hash), { className: "btn btn-primary" })}
        </div>
      ) : null}
      {conflict()}
      <section className="card card-hi" style={CARD} data-tour="workbook-editor">
        <h2 style={H}>{t("content")}</h2>
        <p role="status" aria-live="polite" style={HINT}>
          {t(`state.${state}`)}
        </p>
        {state === "stopped" ? (
          <div role="alert" style={ROW}>
            <span style={{ color: "var(--rust)" }}>{t(`trouble.${TROUBLE.includes(store.trouble!) ? store.trouble! : "failed"}`)}</span>
            {store.trouble === "signed_out" ? (
              <a href="/login" target="_blank" rel="noopener" className="btn" style={BUTTON}>
                {t("signIn")}
              </a>
            ) : null}
            {button(t("saveNow"), () => void store.flush())}
          </div>
        ) : null}
        {held ? (
          <p role="alert" style={{ margin: 0 }}>
            {t("held")}
          </p>
        ) : null}
        {tick(t("translations"), translations, () => setTranslations(!translations), "translations", "f-translations")}
        {translations
          ? (["hi", "bo"] as const).map((language) => {
              const on = reviewed.includes(language);
              const name = store.reviewers[language] ?? "";
              const id = `f-reviewer-${language}`;
              return (
                <fieldset key={language} style={GROUP}>
                  <legend>{t(`language.${language}`)}</legend>
                  <label htmlFor={id} style={FIELD}>
                    {t("reviewer", { language: t(`language.${language}`) })}
                    <input
                      id={id}
                      className="text"
                      style={INPUT}
                      maxLength={120}
                      value={name}
                      onChange={(e) => {
                        store.reviewers = { ...store.reviewers, [language]: e.target.value };
                        update((d) => d);
                      }}
                    />
                  </label>
                  {tick(
                    t("reviewedBy", { language: t(`language.${language}`) }),
                    on,
                    () => {
                      const next = on ? reviewed.filter((l) => l !== language) : [...reviewed, language];
                      update((d) => put(d, ["reviewed"], next.length ? next : undefined));
                    },
                    language,
                    `${id}-done`,
                    !on && !name.trim(),
                  )}
                </fieldset>
              );
            })
          : null}
        {textField(kit, ["title"], draft.title, t("field.title"))}
        {textField(kit, ["purpose"], draft.purpose, t("field.purpose"), { long: true })}
        {parts.map(part)}
        {button(t("addPart"), () => update((d) => put(d, ["parts"], [...list(d.parts), newPart()])), { id: domId(["parts"]), disabled: parts.length >= MAX_PARTS })}
      </section>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-start", minWidth: 0 }}>
        <section className="card" style={{ ...CARD, flex: "1 1 280px" }} data-tour="workbook-publish">
          <h2 style={H}>{props.draftNo ? t("draftOf", { number: props.draftNo }) : t("publishedNow")}</h2>
          {problems.length ? (
            <>
              <h3 className="label" style={{ margin: 0 }}>
                {t("problems")}
              </h3>
              <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc", overflowWrap: "anywhere" }} data-problems={problems.length}>
                {problems.map((p, i) => {
                  const at = placeOfProblem(draft, p.where);
                  const where = at.block !== null ? t("atBlock", { part: at.part! + 1, block: at.block + 1 }) : at.part !== null ? t("partNumber", { number: at.part + 1 }) : t("atActivity");
                  return (
                    <li key={`${p.where}:${p.code}:${i}`}>
                      <a
                        href={`#${at.ids[0]}`}
                        style={{ display: "inline-block", padding: "12px 0" }}
                        onClick={(e) => {
                          e.preventDefault();
                          goTo(p);
                        }}
                      >
                        {where}: {props.problemWords[PROBLEMS.includes(p.code) ? p.code : "other"]}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p style={{ margin: 0 }}>{t("noProblems")}</p>
          )}
          {checks.filter((c) => c.kind === "changed" || !same.includes(c.key)).map((c) => question(c))}
          {props.compareHref ? (
            <a href={props.compareHref} style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>
              {t("compare")}
            </a>
          ) : null}
          {props.draftNo && !problems.length ? (
            <form action={publishAction} style={{ display: "grid", gap: 8, justifyItems: "start" }}>
              <input type="hidden" name="activityId" value={props.activityId} />
              <input type="hidden" name="seen" value={store.hash ?? ""} />
              <label style={{ ...FIELD, justifySelf: "stretch" }}>
                {t("publishNote")}
                <input className="text" name="note" maxLength={500} style={INPUT} />
              </label>
              <p style={HINT}>{t("publishHelp")}</p>
              <SubmitButton className="btn btn-primary" style={BUTTON} action="workbookPublish" disabled={store.unsaved || waiting.length > 0 || checks.some((c) => c.kind === "changed")}>
                {t("publish")}
              </SubmitButton>
            </form>
          ) : null}
          <form action={duplicateActivityAction} style={{ ...ROW, alignItems: "end", borderTop: "1px solid var(--line-2)", paddingTop: 10 }}>
            <input type="hidden" name="activityId" value={props.activityId} />
            <label style={{ ...FIELD, flex: "1 1 160px" }}>
              {t("copyCode")}
              <input className="text" name="code" required maxLength={24} style={INPUT} />
            </label>
            <SubmitButton className="btn" style={BUTTON} disabled={store.unsaved}>
              {t("copy")}
            </SubmitButton>
          </form>
        </section>
        <div style={{ flex: "2 1 340px", minWidth: 0 }}>{props.children}</div>
      </div>

      {leaving ? <ConfirmDialog action="workbookLeave" onClose={() => setLeaving(null)} onConfirm={() => router.push(leaving)} /> : null}
    </div>
  );
}
