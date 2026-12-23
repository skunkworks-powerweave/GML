"use client";

// How the player draws the Phase 4 blocks (CONTRACT_PHASE4.md, WP 4.1b). Like saving.tsx these are functions, not
// components, so that the player stays one component. Content is only ever text; nothing here is scored.

import type { ChangeEvent, ReactNode } from "react";
import type { useTranslations } from "next-intl";
import type { Block, Field, Text } from "@gml/shared/workbook";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import type { Upload } from "@/lib/workbook/files";
import { TAP, TYPED, type contentText } from "./content";
import type { PlayerMediaLine } from "./Player";
import { conflictBox } from "./saving";
import type { Saver } from "./saver";

/** What every block is drawn with. */
export type Kit = ReturnType<typeof contentText> & {
  t: ReturnType<typeof useTranslations>;
  saver: Saver;
  media: Record<string, PlayerMediaLine>;
  unavailable: (mediaId?: string) => ReactNode;
  /** What she has opened, by element id. */
  open: string[];
  toggle: (id: string) => void;
};
type Of<T extends Block["type"]> = Extract<Block, { type: T }>;

const BUTTON = { minHeight: 44 } as const;
const HINT = { margin: 0, fontSize: 13, color: "var(--ink-3)" } as const;
const STACK = { display: "grid", gap: 8 } as const;
const CARD = { ...STACK, padding: 12, minWidth: 0, overflowWrap: "anywhere" } as const;
const TICK = { display: "flex", gap: 10, alignItems: "center", minHeight: 44, padding: "6px 10px", border: "1px solid var(--line-2)", borderRadius: 6 } as const;
const PLAIN = { border: 0, padding: 0, margin: 0, minWidth: 0 } as const;
const H3 = { margin: 0, fontSize: 16 } as const;
export const SUMMARY = { padding: "12px 0", cursor: "pointer", fontWeight: 600 } as const;
/** Where the content route of an image or a PDF is. It checks the access again. */
const fileSrc = (mediaId: string) => `/api/workbook/file/${mediaId}`;

export function classBlock({ t, say }: Kit, b: Of<"classActivity">) {
  const line = (label: string, text?: Text) =>
    text ? (
      <p style={TYPED}>
        <strong>{label}: </strong>
        {say(text)}
      </p>
    ) : null;
  return (
    <section key={b.id} className="card" style={CARD}>
      <h3 style={H3}>{say(b.title)}</h3>
      {line(t("group"), b.group)}
      {line(t("materials"), b.materials)}
      <ol style={{ margin: 0, paddingLeft: 20, listStyle: "decimal", ...STACK }}>
        {b.steps.map((s) => (
          <li key={s.id} style={TYPED}>
            {say(s.text)}
            {s.minutes ? <span style={HINT}> ({t("minutes", { count: s.minutes })})</span> : null}
          </li>
        ))}
      </ol>
      {b.roles?.length ? (
        <>
          <h4 style={{ margin: 0, fontSize: 14 }}>{t("roles")}</h4>
          <dl style={{ margin: 0, ...STACK }}>
            {b.roles.map((r) => (
              <div key={r.id}>
                <dt style={{ fontWeight: 600 }}>{say(r.label)}</dt>
                <dd style={TYPED}>{say(r.text)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
    </section>
  );
}

export function diagramBlock({ say }: Kit, b: Of<"diagram">) {
  return (
    <section key={b.id} className="card" style={CARD}>
      <h3 style={H3}>{say(b.title)}</h3>
      {/* A picture of boxes; the explanation below says it in words, so a screen reader gets that. */}
      <div aria-hidden="true" data-diagram style={{ display: "grid", gap: 4 }}>
        {b.levels.map((level, i) => (
          <div key={i} style={{ display: "grid", gap: 4 }}>
            {i ? <span style={{ justifySelf: "center" }}>↓</span> : null}
            <div className="grid grid-cols-1 gap-2 min-[720px]:auto-cols-fr min-[720px]:grid-flow-col min-[720px]:grid-cols-none">
              {level.boxes.map((box, j) => (
                <div key={j} className="card card-hi" style={{ padding: 8, textAlign: "center", minWidth: 0 }}>
                  {say(box)}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p style={TYPED}>{say(b.explanation)}</p>
    </section>
  );
}

export function linkBlock({ t, say, plain }: Kit, b: Of<"link">) {
  let host = b.url;
  try {
    host = new URL(b.url).host;
  } catch {
    // An address the browser cannot take apart is shown whole.
  }
  return (
    <section key={b.id} className="card" style={{ ...CARD, justifyItems: "start" }}>
      <h3 style={H3}>{say(b.title)}</h3>
      <p style={HINT}>{say(b.source)}</p>
      <p style={HINT}>{t("otherSite", { host })}</p>
      <a href={b.url} target="_blank" rel="noopener noreferrer" className="btn" style={TAP}>
        {t("openLink", { title: plain(b.title) })}
      </a>
    </section>
  );
}

export function imageBlock({ say, plain, media, unavailable }: Kit, b: Of<"image">) {
  const m = media[b.mediaId];
  if (!m?.available) {
    return (
      <section key={b.id} className="card" style={CARD}>
        {unavailable(b.mediaId)}
      </section>
    );
  }
  return (
    <figure key={b.id} style={{ margin: 0, ...STACK }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a private route that needs her sign-in; the optimiser has none */}
      <img src={fileSrc(b.mediaId)} alt={plain(b.alt)} loading="lazy" style={{ maxWidth: "100%", height: "auto" }} />
      {b.caption || m.attribution ? (
        <figcaption style={HINT}>
          {b.caption ? say(b.caption) : null}
          {m.attribution ? <span style={{ display: "block" }}>{m.attribution}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

export function fileBlock({ t, say, plain, media, unavailable, open, toggle }: Kit, b: Of<"file">, watermark: string) {
  const m = media[b.mediaId];
  const id = `wb-${b.id}`;
  const shows = open.includes(id);
  return (
    <section key={b.id} className="card" style={CARD}>
      <h3 style={H3}>{say(b.title)}</h3>
      {m?.available ? (
        <>
          {/* Nothing is fetched, and no opening recorded, until she asks. */}
          <button type="button" className="btn" style={{ ...BUTTON, justifySelf: "start" }} aria-expanded={shows} aria-controls={id} onClick={() => toggle(id)}>
            {t(shows ? "closeFile" : "openFile", { title: plain(b.title) })}
          </button>
          <div id={id}>{shows ? <PdfViewer src={fileSrc(b.mediaId)} watermark={watermark} /> : null}</div>
        </>
      ) : (
        unavailable(b.mediaId)
      )}
      {m?.attribution ? <p style={HINT}>{m.attribution}</p> : null}
    </section>
  );
}

/** What her two pickers offer. */
const PHOTOS = "image/jpeg,image/png";
const FILES = `${PHOTOS},application/pdf`;

/** The files of her attempt, and what she may do with them. */
export type Uploads = {
  files: Upload[];
  /** Both absent where she cannot change her files. */
  add?: (file: File) => void;
  remove?: (fileId: string) => void;
  busy: boolean;
  /** Why the last change of a file did not happen: a message key. */
  error: string | null;
};

/** Each opens through /api/documents, which checks and records it. */
export function fileList({ t }: Kit, files: Upload[], remove?: (fileId: string) => void, busy?: boolean) {
  if (!files.length) return <p style={HINT}>{t("noFiles")}</p>;
  return (
    <ul style={{ ...STACK, margin: 0, paddingLeft: 18, listStyle: "disc" }}>
      {files.map((f) => {
        const name = f.name ?? t("unnamedFile");
        return (
          <li key={f.id} style={{ overflowWrap: "anywhere" }}>
            <a href={`/api/documents/${f.id}`} target="_blank" rel="noopener noreferrer" style={TAP}>
              {name}
            </a>
            {remove ? (
              <button type="button" className="btn" style={{ ...BUTTON, marginInlineStart: 8 }} disabled={busy} aria-label={t("removeFileNamed", { name })} onClick={() => remove(f.id)}>
                {t("removeFile")}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** A photo or a PDF of her work. Always optional; without `uploads` (the preview) there is nothing to add. */
export function uploadBlock(kit: Kit, b: Of<"upload">, uploads?: Uploads) {
  const { t, say } = kit;
  // Two pickers: `capture` on the first would hide the file chooser.
  const picker = (label: string, accept: string, capture?: "environment") => (
    <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
      {label}
      <input
        type="file"
        accept={accept}
        capture={capture}
        disabled={uploads?.busy}
        style={{ ...BUTTON, maxWidth: "100%" }}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0];
          // The same file can be picked again after a refusal.
          e.target.value = "";
          if (file) uploads!.add!(file);
        }}
      />
    </label>
  );
  return (
    <section key={b.id} className="card" style={CARD}>
      <h3 style={H3}>{say(b.label)}</h3>
      {b.help ? <p style={HINT}>{say(b.help)}</p> : null}
      {fileList(kit, uploads?.files ?? [], uploads?.remove, uploads?.busy)}
      {uploads?.add ? (
        <>
          {picker(t("addFile"), FILES)}
          {picker(t("takePhoto"), PHOTOS, "environment")}
          <p style={HINT}>{t("fileHelp")}</p>
          <p role="status" style={HINT}>
            {uploads.busy ? t("changingFiles") : ""}
          </p>
        </>
      ) : null}
      {uploads?.error ? (
        <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
          {t(uploads.error)}
        </p>
      ) : null}
    </section>
  );
}

const filled = (v: unknown) => typeof v === "string" && v.trim() !== "";

/**
 * A table: a real one from 720 pixels, one card for each row below that, the same inputs (.wb-table, globals.css).
 * Numbered rows show the used ones and one empty one; `opened` keeps a row from going while she is on the page.
 */
export function rowsBlock(
  { t, say, plain, saver }: Kit,
  b: Of<"rows">,
  fields: Field[],
  { answering, opened, grow }: { answering: boolean; opened: number; grow: (count: number) => void },
) {
  const rows = new Map<string, Field[]>();
  for (const f of fields) {
    const row = f.key.split(".")[1]!;
    rows.set(row, [...(rows.get(row) ?? []), f]);
  }
  const all = [...rows.values()];
  const used = all.reduce((last, cells, i) => (cells.some((f) => filled(saver.values[f.key]) || saver.conflicts.has(f.key)) ? i + 1 : last), 0);
  const count = !b.slots ? all.length : answering ? Math.min(b.slots, Math.max(used + 1, opened)) : Math.max(used, 1);
  return (
    <div key={b.id} id={`wb-${b.id}`} tabIndex={-1} style={STACK}>
      {b.help ? <p style={HINT}>{say(b.help)}</p> : null}
      {b.minRows ? <p style={HINT}>{t("minRows", { count: b.minRows })}</p> : null}
      {answering ? <p style={HINT}>{t("shared")}</p> : null}
      <table className="wb-table">
        <caption>{say(b.label)}</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">{t("rowHead")}</span>
            </th>
            {b.columns.map((c) => (
              <th key={c.id} scope="col">
                {say(c.label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {all.slice(0, count).map((cells, i) => {
            const name = b.slots ? t("rowNumber", { number: i + 1 }) : say(cells[0]!.labels[1]!);
            return (
              <tr key={cells[0]!.key}>
                <th scope="row">{name}</th>
                {cells.map((f) => {
                  const column = say(f.labels[2]!);
                  const value = (saver.values[f.key] ?? "") as string;
                  const long = saver.tooLong(f.key);
                  return (
                    <td key={f.key}>
                      {answering ? (
                        <>
                          <label htmlFor={`wb-${f.key}`}>
                            <span className="sr-only">{name} – </span>
                            {column}
                          </label>
                          <textarea
                            id={`wb-${f.key}`}
                            className="text"
                            rows={2}
                            value={value}
                            onChange={(e) => {
                              grow(count);
                              saver.change(f.key, e.target.value);
                            }}
                            aria-invalid={long || saver.problems.includes(f.key) || undefined}
                            style={{ width: "100%", minWidth: 0, minHeight: 44 }}
                          />
                        </>
                      ) : (
                        <>
                          <span className="wb-narrow" style={HINT}>
                            {column}
                          </span>
                          <p id={`wb-${f.key}`} style={TYPED}>
                            {value || t("notAnswered")}
                          </p>
                        </>
                      )}
                      {long ? (
                        <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
                          {t("tooLong")} {t("counter", { count: Array.from(value).length, max: f.max })}
                        </p>
                      ) : null}
                      {conflictBox(t, saver, f.key, (v) => (v ?? "") as string)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {answering && b.slots && count < b.slots ? (
        <button
          type="button"
          className="btn"
          style={{ ...BUTTON, justifySelf: "start" }}
          aria-label={`${t("addRow")}: ${plain(b.label)}`}
          onClick={() => grow(count + 1)}
        >
          {t("addRow")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Practice: her picks, "Check", and the result in words beside the item. No total and no score. Read only, it is the
 * questions and their explanations, without any pick. Items that share their options are a matching exercise and are
 * done with pick-lists.
 */
export function practiceBlock(
  { t, say, plain, saver }: Kit,
  b: Of<"practice">,
  { editable, checked, setChecked, focusOn }: { editable: boolean; checked: string[]; setChecked: (keys: string[]) => void; focusOn: (target: string) => void },
) {
  const options = JSON.stringify(b.items[0]!.options);
  const matching = b.items.length > 1 && b.items.every((i) => JSON.stringify(i.options) === options);
  return (
    <section key={b.id} id={`wb-${b.id}`} tabIndex={-1} className="card" style={CARD}>
      <h3 style={H3}>{say(b.label)}</h3>
      {b.help ? <p style={HINT}>{say(b.help)}</p> : null}
      {editable ? <p style={HINT}>{t("practiceHelp")}</p> : null}
      {b.items.map((item) => {
        const key = `${b.id}.${item.id}`;
        if (!editable) {
          return (
            <div key={item.id} style={STACK}>
              <p style={TYPED}>{say(item.prompt)}</p>
              <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
                {item.options.map((o) => (
                  <li key={o.id}>{say(o.label)}</li>
                ))}
              </ul>
              {item.explanation ? <p style={TYPED}>{say(item.explanation)}</p> : null}
            </div>
          );
        }
        const pick = saver.picked(b.id, item.id);
        const done = pick !== undefined && checked.includes(key);
        const choose = (option: string) => {
          setChecked(checked.filter((k) => k !== key));
          saver.pick(b.id, item.id, option);
        };
        return (
          <div key={item.id} style={STACK}>
            {matching ? (
              <>
                <label htmlFor={`wb-${key}`} style={{ fontWeight: 600 }}>
                  {say(item.prompt)}
                </label>
                <select id={`wb-${key}`} className="text" style={BUTTON} value={pick ?? ""} onChange={(e) => e.target.value && choose(e.target.value)}>
                  <option value="">{t("choosePick")}</option>
                  {item.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {plain(o.label)}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <fieldset style={{ ...PLAIN, ...STACK }}>
                <legend style={{ padding: 0, fontWeight: 600 }}>{say(item.prompt)}</legend>
                {item.options.map((o, i) => (
                  <label key={o.id} style={TICK}>
                    <input
                      id={i ? undefined : `wb-${key}`}
                      type="radio"
                      name={`wb-${key}`}
                      value={o.id}
                      checked={pick === o.id}
                      onChange={() => choose(o.id)}
                      style={{ width: 20, height: 20, flex: "none" }}
                    />
                    <span>{say(o.label)}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {item.correct || item.explanation ? (
              <button
                type="button"
                className="btn"
                style={{ ...BUTTON, justifySelf: "start" }}
                disabled={pick === undefined}
                onClick={() => {
                  if (!done) return setChecked([...checked, key]);
                  setChecked(checked.filter((k) => k !== key));
                  saver.unpick(b.id, item.id);
                  focusOn(key);
                }}
              >
                {t(done ? "tryAgain" : "check")}
              </button>
            ) : null}
            {/* There before there is anything to say, so that what appears is announced. */}
            <div role="status" style={STACK}>
              {done && item.correct ? <p style={{ margin: 0, fontWeight: 600 }}>{t(item.correct.includes(pick) ? "matches" : "noMatch")}</p> : null}
              {done && item.explanation ? <p style={TYPED}>{say(item.explanation)}</p> : null}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** The word lists beside a private note: a tap adds the word to the note. Nothing else is kept. */
export function wordLists({ t, say, plain }: Kit, b: Of<"note">, add: ((word: string) => void) | undefined) {
  return b.words?.map((list) => (
    <details key={list.id}>
      <summary style={SUMMARY}>{say(list.label)}</summary>
      {add ? (
        <div style={STACK}>
          <p style={HINT}>{t("wordsHelp")}</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {list.words.map((w, i) => (
              <button key={i} type="button" className="btn" style={{ ...BUTTON, minWidth: 44 }} onClick={() => add(plain(w))}>
                {say(w)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p style={TYPED}>{list.words.map(plain).join(", ")}</p>
      )}
    </details>
  ));
}
