"use client";

// The activity player (spec 174, WP 2.1; plan D5, G1): one part at a time, Back
// and Next, "Save and leave", and on the last step the check view with Submit,
// or "Mark as done". Saving is saver.ts. With both `editAnswers` and
// `editNotes` off it is the same activity, read only, and writes nothing (the
// administrator's preview too). Nothing here scores or compares anyone, and
// content is only ever text.
//
// The server decides everything again on every write: this only offers what it
// will accept and shows its answer.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { checkAnswers, checkCards, fieldsOf, isQuestion, labelText, MAX_ANSWER_CHARS, partsProgress, visibleParts, type Activity, type AnswerProblem, type Answers, type Block } from "@gml/shared/workbook";
import { finishAction, removeUploadAction, submitAction } from "@/app/(authenticated)/programmes/learn/actions";
import { classBlock, diagramBlock, fileBlock, fileList, imageBlock, linkBlock, practiceBlock, rowsBlock, SUMMARY, uploadBlock, wordLists, type Kit, type Uploads } from "./blocks";
import { MAX_FILE_BYTES, withoutLocation } from "./upload";
import { contentText, TYPED } from "./content";
import { newId } from "./saver";
import { conflictBox, leftBox, stateLine, troubleBox, useSaver } from "./saving";
import { WorkbookVideo } from "./WorkbookVideo";
import type { Practice } from "@/lib/workbook/draft";
import type { PlayerMedia } from "@/lib/workbook/media";
import type { Upload } from "@/lib/workbook/files";

export type PlayerMediaLine = { available: boolean; attribution: string | null; withdrawnOn?: string } & Partial<
  Pick<Extract<PlayerMedia, { available: true }>, "licence" | "videoSubmissionId" | "captions" | "chapters" | "transcript">
>;

export type PlayerProps = {
  userId: string;
  activityId: string;
  enrolmentId: string;
  versionId: string;
  definition: Activity;
  locale: string;
  editAnswers: boolean;
  editNotes: boolean;
  policy: string;
  /** Submitting will be refused until her consent form is on file. */
  consentMissing: boolean;
  /** `practice`: her picks, passed only while she can still change her work. */
  initial: { answers: Answers; parts: string[]; part?: string; video?: Record<string, number>; practice?: Practice; attempt: number; revision: number };
  /** Over the video: who is watching and when. Without it the player says it is a preview. */
  watermark?: string;
  notes: { block: string; id: string; body: string; revision: number }[];
  /** By media id. An id not here is treated as not available. */
  media: Record<string, PlayerMediaLine>;
  backHref: string;
  /** Its words, where the way back is not My learning (a preview). */
  backLabel?: string;
  /** The files of her latest attempt. Absent in a preview: nothing of files is offered. */
  uploads?: Upload[];
};

const CHECK = "check";
const BUTTON = { minHeight: 44 } as const;
/** What a refusal of a file is called in words. */
const FILE_ERRORS: Record<string, string> = {
  too_large: "fileTooLarge",
  unsupported: "fileType",
  truncated: "fileBroken",
  no_file: "fileBroken",
  location: "fileLocation",
  too_many: "fileTooMany",
  rate_limited: "fileWait",
  closed: "closed",
  enrolment_closed: "closed",
  already_submitted: "alreadySubmitted",
  version_unknown: "versionChanged",
  not_found: "gone",
  signed_out: "signedOut",
  unauthenticated: "signedOut",
};
const HINT = { margin: 0, fontSize: 13, color: "var(--ink-3)" } as const;
const TICK = { display: "flex", gap: 10, alignItems: "center", minHeight: 44, padding: "6px 10px", border: "1px solid var(--line-2)", borderRadius: 6 } as const;
const FIELD = { display: "grid", gap: 8 } as const;

export function Player(props: PlayerProps) {
  const { userId, activityId, enrolmentId, versionId, definition, locale, editAnswers, editNotes, policy, initial, media } = props;
  const t = useTranslations("workbook.client");
  const router = useRouter();
  const { plain, say } = contentText(locale, definition.reviewed);
  const blocks = definition.parts.flatMap((p) => p.blocks);
  /** Every question and table cell, by the key its answer has. */
  const fields = new Map(fieldsOf(definition).map((f) => [f.key, f]));
  /** Answers can be typed: a confirm activity has nowhere to put one. */
  const answering = editAnswers && policy !== "confirm";

  const saver = useSaver(() => {
    const keys = [...fields.keys()];
    const boxes = blocks.filter((b) => b.type === "note").map((b) => b.id);
    return {
      userId,
      activityId,
      enrolmentId,
      versionId,
      ...initial,
      fields: keys,
      notes: boxes.map((block) => ({ block, body: "", revision: 0, ...props.notes.find((n) => n.block === block) })),
      max: Object.fromEntries([...fields.values()].flatMap((f) => (f.type === "text" ? [[f.key, f.max]] : []))),
      oneLine: blocks.flatMap((b) => (b.type === "shortText" ? [b.id] : [])),
      locked: [...(answering ? [] : keys), ...(editNotes ? [] : boxes)],
    };
  });

  const shown = visibleParts(definition, saver.values);
  const shownBlocks = shown.flatMap((p) => p.blocks);
  const lastAsks = shown.at(-1)?.blocks.some(isQuestion);
  // The check view is on the last part when that part asks nothing, else a step after it.
  const steps = [...shown.map((p) => p.part.id), ...(answering && lastAsks ? [CHECK] : [])];
  const [at, setAt] = useState(() => (initial.part && steps.includes(initial.part) ? initial.part : steps[0]));
  const index = Math.max(0, steps.indexOf(at!));
  const current = shown[index];
  const last = index === steps.length - 1;
  const onCheck = answering && last;

  /** What to focus once the next screen is drawn: "title", "errors" or a question. */
  const [want, setWant] = useState<{ target: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errors = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!want) return;
    if (want.target === "title") heading.current?.focus();
    else if (want.target === "errors") errors.current?.focus();
    else globalThis.document?.getElementById(`wb-${want.target}`)?.focus();
  }, [want]);
  const focusOn = (target: string) => setWant({ target });

  const [open, setOpen] = useState<string[]>([]);
  const toggle = (id: string) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  /** How many numbered rows a table has shown, and which practice items she has checked. */
  const [opened, setOpened] = useState<Record<string, number>>({});
  const [checked, setChecked] = useState<string[]>([]);
  const [added, setAdded] = useState<string | null>(null);
  const [problems, setProblems] = useState<AnswerProblem[]>([]);
  const [unfinished, setUnfinished] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [changingFiles, setChangingFiles] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  /** One key for one attempt: kept while the request is repeated without an answer, never carried to a new attempt. */
  const submitKey = useRef<{ key: string; attempt: number } | null>(null);

  const tableOf = (key: string) => blocks.find((b) => b.id === key && b.type === "rows") as Extract<Block, { type: "rows" }> | undefined;
  /** A table as a whole is filled in from its first empty cell. */
  const box = (key: string) => {
    if (!tableOf(key)) return key;
    const cells = [...fields.values()].filter((f) => f.block === key);
    return (cells.find((f) => !String(saver.values[f.key] ?? "").trim()) ?? cells[0]!).key;
  };
  const go = (step: string, target = "title") => {
    setAt(step);
    setNotice(null);
    if (editAnswers && step !== CHECK) saver.at(step);
    if (editAnswers || editNotes) void saver.flush();
    focusOn(box(target));
  };
  const next = () => {
    if (editAnswers && current) saver.pass(current.part.id);
    go(steps[index + 1]!);
  };
  const leave = async () => {
    if ((await saver.savePlace()) || !saver.unsent().length) router.push(props.backHref);
  };

  // `key` is a question, a table's cell, or a block.
  const whereIs = (key: string) => {
    const block = fields.get(key)?.block ?? key;
    return shown.find((p) => p.blocks.some((b) => b.id === block))?.part.id ?? steps[0]!;
  };
  const labelOf = (key: string) => {
    const field = fields.get(key);
    if (field) return plain(labelText(field.labels));
    const b = blocks.find((x) => x.id === key);
    return b && "label" in b ? plain(b.label) : "";
  };
  const words = (key: string, v: string | string[] | undefined) => {
    if (!Array.isArray(v)) return v ?? "";
    const options = fields.get(key)?.options;
    return v.map((id) => options?.find((o) => o.id === id)).map((o, i) => (o ? plain(o.label) : v[i])).join(", ");
  };

  /** One request at a time: a second press does nothing. */
  const send = async (work: () => Promise<boolean>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    let gone = false;
    try {
      gone = await work();
    } catch {
      setNotice("notSent");
    }
    if (gone) return router.refresh(); // the buttons stay off until the new page is there
    sending.current = false;
    setBusy(false);
  };
  const refusal = (error: string) =>
    setNotice(({ signed_out: "signedOut", closed: "closed", enrolment_closed: "closed", no_consent: "consent", already_submitted: "alreadySubmitted", version_unknown: "versionChanged", not_found: "gone" } as Record<string, string>)[error] ?? "notSent");

  const submit = () => {
    if (sending.current) return;
    const onScreen = saver.answers();
    const check = checkAnswers(definition, onScreen, "submit");
    setProblems(check.ok ? [] : check.problems);
    if (!check.ok) return focusOn("errors");
    void send(async () => {
      if (!(await saver.flush())) {
        setNotice(saver.conflicts.size ? "conflict" : "notSent");
        return false;
      }
      if (submitKey.current?.attempt !== saver.attempt) submitKey.current = { key: newId(), attempt: saver.attempt };
      const r = await submitAction({ activityId, enrolmentId, submitKey: submitKey.current.key, versionId, attempt: saver.attempt, baseRevision: saver.revision, shown: onScreen, shownFiles: props.uploads?.map((f) => f.id) });
      submitKey.current = null;
      if (r.ok) return true;
      if (r.error === "revision_conflict" || r.error === "not_a_draft") {
        // Changed or moved on elsewhere: load it again, and she presses Submit again.
        await saver.sync();
        setNotice("changedElsewhere");
        router.refresh();
      } else if ("problems" in r && r.problems) {
        setProblems(r.problems);
        focusOn("errors");
      } else refusal(r.error);
      return false;
    });
  };

  const finish = () => {
    const passed = [...saver.passed, shown.at(-1)!.part.id];
    const left = partsProgress(definition, {}, passed).parts.filter((p) => !p.finished);
    setUnfinished(left.map((p) => p.id));
    if (left.length) return focusOn("errors");
    void send(async () => {
      await saver.flush();
      const r = await finishAction({ activityId, versionId, enrolmentId });
      if (!r.ok) refusal(r.error);
      return r.ok;
    });
  };

  /**
   * One change of her files at a time, and not while something is being sent. `work` answers with why not, or null.
   * No ref: the block is drawn with these handlers. The server is what holds against a repeat.
   */
  const changeFiles = async (work: () => Promise<string | null>) => {
    if (busy || changingFiles) return;
    setChangingFiles(true);
    setFileError(null);
    try {
      // Her text first: a file that starts a new attempt starts the page again.
      await saver.flush();
      const why = await work();
      if (why) setFileError(why);
      else {
        // The change is a revision of her draft: learn it before she sends, and take the new list.
        await saver.sync();
        router.refresh();
      }
    } catch {
      setFileError("fileFailed");
    }
    setChangingFiles(false);
  };
  const addFile = (file: File) =>
    void changeFiles(async () => {
      const photo = await withoutLocation(file).catch(() => null);
      if (!photo) return "fileBroken";
      if (photo.size > MAX_FILE_BYTES) return "fileTooLarge";
      const body = new FormData();
      for (const [name, value] of Object.entries({ purpose: "workbook", activityId, enrolmentId, versionId })) body.set(name, value);
      body.set("file", photo, file.name);
      const res = await fetch("/api/documents", { method: "POST", body });
      if (res.ok) return null;
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      return FILE_ERRORS[error ?? ""] ?? "fileFailed";
    });
  const removeFile = (fileId: string) =>
    void changeFiles(async () => {
      const r = await removeUploadAction({ activityId, enrolmentId, fileId });
      return r.ok ? null : (FILE_ERRORS[r.error] ?? "fileFailed");
    });
  const uploads: Uploads | undefined = props.uploads && {
    files: props.uploads,
    ...(answering ? { add: addFile, remove: removeFile } : {}),
    again: saver.attempt > 1,
    busy: changingFiles,
    error: fileError,
  };

  const unavailable = (id = "") => (
    <p style={{ margin: 0 }}>{media[id]?.withdrawnOn ? t("withdrawn", { date: media[id].withdrawnOn }) : t("unavailable")}</p>
  );

  const kit: Kit = { t, say, plain, saver, media, unavailable, open, toggle };

  /** Said at every box; a private note is never required. */
  const need = (required: boolean) => <span style={HINT}> ({t(required ? "required" : "ifYouLike")})</span>;

  const block = (b: Block) => {
    switch (b.type) {
      case "text":
        return (
          <p key={b.id} style={TYPED}>
            {say(b.body)}
          </p>
        );
      case "reading":
        return (
          <article key={b.id} id={`wb-${b.id}`} tabIndex={-1} style={FIELD}>
            <h3 style={{ margin: 0, fontSize: 16 }}>{say(b.title)}</h3>
            {!b.sections.length || (b.mediaId && !media[b.mediaId]?.available)
              ? unavailable(b.mediaId)
              : b.sections.map((s, i) => (
                  <div key={i} style={FIELD}>
                    {s.heading ? <h4 style={{ margin: 0, fontSize: 14 }}>{say(s.heading)}</h4> : null}
                    {s.paragraphs.map((p, j) => (
                      <p key={j} style={TYPED}>
                        {say(p)}
                      </p>
                    ))}
                  </div>
                ))}
            {b.mediaId && media[b.mediaId]?.attribution ? <p style={HINT}>{media[b.mediaId]!.attribution}</p> : null}
          </article>
        );
      case "video": {
        // The reading version: the one on this part if there is one, else wherever it is.
        const readable = (x: Block) => x.type === "reading" && x.sections.length > 0 && (!x.mediaId || Boolean(media[x.mediaId]?.available));
        const reading = current?.blocks.find(readable) ?? shownBlocks.find(readable);
        return (
          <WorkbookVideo
            key={b.id}
            mediaId={b.mediaId}
            title={say(b.title)}
            media={media[b.mediaId]}
            locale={locale}
            reviewed={definition.reviewed}
            unavailable={unavailable(b.mediaId)}
            watermark={props.watermark}
            startAt={saver.position(b.mediaId)}
            onPosition={editAnswers ? (seconds) => saver.seen(b.mediaId, seconds) : undefined}
            onRead={reading ? () => go(whereIs(reading.id), reading.id) : undefined}
          />
        );
      }
      case "cards":
        return (
          <ul key={b.id} style={{ listStyle: "none", margin: 0, padding: 0, ...FIELD }}>
            {b.cards.map((c) => {
              const id = `wb-${b.id}-${c.id}`;
              const shows = open.includes(id);
              return (
                <li key={c.id} className="card" style={{ padding: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-expanded={shows}
                    aria-controls={id}
                    style={{ ...BUTTON, width: "100%", justifyContent: "space-between", textAlign: "start" }}
                    onClick={() => toggle(id)}
                  >
                    <span>{say(c.title)}</span>
                    <span aria-hidden="true">{shows ? "−" : "+"}</span>
                  </button>
                  <div id={id} hidden={!shows}>
                    {shows ? (
                      <dl style={{ margin: 0, padding: "4px 12px 10px", ...FIELD }}>
                        {c.body.map((row, i) => (
                          <div key={i}>
                            <dt style={{ fontWeight: 600, fontSize: 13 }}>{say(row.label)}</dt>
                            <dd style={{ ...TYPED, fontSize: 14 }}>{say(row.text)}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        );
      case "acknowledge":
        return (
          <div key={b.id} style={FIELD}>
            <label style={TICK}>
              <input
                id={`wb-${b.id}`}
                type="checkbox"
                checked={saver.has(b.id)}
                disabled={!editAnswers || saver.has(b.id)}
                onChange={() => saver.pass(b.id)}
                style={{ width: 20, height: 20, flex: "none" }}
              />
              <span>
                {say(b.label)}
                {need(b.required)}
              </span>
            </label>
            {editAnswers ? <p style={HINT}>{t("tickShared")}</p> : null}
          </div>
        );
      case "choice": {
        const chosen = (saver.values[b.id] ?? []) as string[];
        const full = b.multiple && b.max !== undefined && chosen.length >= b.max;
        const option = (o: (typeof b.options)[number]) => {
          const on = chosen.includes(o.id);
          return (
            <label key={o.id} style={{ ...TICK, background: on ? "var(--card-hi)" : undefined }}>
              <input
                type={b.multiple ? "checkbox" : "radio"}
                name={`wb-${b.id}`}
                value={o.id}
                checked={on}
                disabled={full && !on}
                onChange={() => saver.change(b.id, !b.multiple ? [o.id] : on ? chosen.filter((x) => x !== o.id) : [...chosen, o.id])}
                style={{ width: 20, height: 20, flex: "none" }}
              />
              <span>{say(o.label)}</span>
            </label>
          );
        };
        return (
          <fieldset key={b.id} id={`wb-${b.id}`} tabIndex={-1} style={{ border: 0, padding: 0, margin: 0, ...FIELD }}>
            <legend style={{ padding: 0, fontWeight: 600 }}>
              {say(b.label)}
              {need(b.required)}
            </legend>
            {b.help ? <p style={HINT}>{say(b.help)}</p> : null}
            {answering ? (
              <>
                <p style={HINT}>{!b.multiple ? t("chooseOne") : b.max ? t("chooseUpTo", { max: b.max }) : t("chooseMany")}</p>
                <p style={HINT}>{t("shared")}</p>
                {b.groups
                  ? b.groups.map((g) => {
                      const mine = chosen.filter((id) => g.options.includes(id));
                      return (
                        // Never opened or closed for her: the summary says what is chosen inside.
                        <details key={g.id}>
                          <summary style={SUMMARY}>
                            {say(g.label)}
                            {mine.length ? `: ${words(b.id, mine)}` : null}
                          </summary>
                          <div style={FIELD}>{g.options.map((id) => option(b.options.find((o) => o.id === id)!))}</div>
                        </details>
                      );
                    })
                  : b.options.map(option)}
              </>
            ) : (
              <p style={TYPED}>{words(b.id, chosen) || t("notAnswered")}</p>
            )}
            {conflictBox(t, saver, b.id, (v) => words(b.id, v))}
          </fieldset>
        );
      }
      case "shortText":
      case "longText":
      case "note": {
        const value = (saver.values[b.id] ?? "") as string;
        const mine = b.type === "note";
        const editable = mine ? editNotes : answering;
        const max = fields.get(b.id)?.max ?? MAX_ANSWER_CHARS;
        const long = saver.tooLong(b.id);
        const typing = {
          id: `wb-${b.id}`,
          className: "text",
          value,
          onChange: (e: { target: { value: string } }) => saver.change(b.id, e.target.value),
          "aria-describedby": `wb-${b.id}-who`,
          "aria-invalid": long || saver.problems.includes(b.id) || undefined,
        };
        return (
          <div key={b.id} style={FIELD} data-private={mine || undefined}>
            <label htmlFor={`wb-${b.id}`} style={{ fontWeight: 600 }}>
              {say(b.label)}
              {need("required" in b && b.required)}
            </label>
            {b.help ? <p style={HINT}>{say(b.help)}</p> : null}
            <p id={`wb-${b.id}-who`} style={HINT}>
              {mine ? t("private") : editable ? t("shared") : null}
            </p>
            {editable && b.type === "shortText" ? (
              <input type="text" {...typing} style={{ width: "100%", minHeight: 44 }} />
            ) : editable ? (
              <textarea rows={mine ? 4 : 6} {...typing} style={{ width: "100%" }} />
            ) : (
              <p id={`wb-${b.id}`} style={TYPED}>
                {value || t("notAnswered")}
              </p>
            )}
            {editable && !mine ? <p style={HINT}>{t("counter", { count: Array.from(value).length, max })}</p> : null}
            {long ? (
              <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
                {t("tooLong")}
              </p>
            ) : null}
            {conflictBox(t, saver, b.id, (v) => words(b.id, v))}
            {b.type === "note"
              ? wordLists(
                  kit,
                  b,
                  editable
                    ? (word) => {
                        saver.change(b.id, value && !/\s$/.test(value) ? `${value} ${word}` : value + word);
                        setAdded(word);
                      }
                    : undefined,
                )
              : null}
            {b.type === "note" && b.words ? (
              <p role="status" className="sr-only">
                {added ? t("wordAdded", { word: added }) : null}
              </p>
            ) : null}
          </div>
        );
      }
      case "rows":
        return rowsBlock(kit, b, {
          answering,
          opened: opened[b.id] ?? 1,
          grow: (count) => setOpened((o) => ({ ...o, [b.id]: Math.max(count, o[b.id] ?? 1) })),
        });
      case "practice":
        // Also where there is nothing to submit: practice is not an answer.
        return practiceBlock(kit, b, { editable: editAnswers, checked, setChecked, focusOn });
      case "classActivity":
        return classBlock(kit, b);
      case "diagram":
        return diagramBlock(kit, b);
      case "image":
        return imageBlock(kit, b);
      case "file":
        return fileBlock(kit, b, props.watermark ?? t("previewMark"));
      case "link":
        return linkBlock(kit, b);
      case "upload":
        return uploadBlock(kit, b, uploads);
    }
  };

  const errorBox = (title: string, rows: { key: string; text: string; step: string; target?: string }[]) => (
    <div ref={errors} role="alert" tabIndex={-1} className="card card-hi" style={{ padding: 12, ...FIELD, justifyItems: "start" }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{title}</p>
      {rows.map((r) => (
        <button key={r.key} type="button" className="btn" style={{ ...BUTTON, textAlign: "start" }} onClick={() => go(r.step, r.target)}>
          {r.text}
        </button>
      ))}
    </div>
  );

  const problemBox = (list: { block: string; code?: string }[]) =>
    errorBox(
      t("problems"),
      list.map((p) => {
        if (!p.block) return { key: "empty", text: t("problemEmpty"), step: steps[0]! };
        const question = labelOf(p.block);
        const rows = p.code === "required" ? tableOf(p.block)?.minRows : undefined;
        const text = rows ? t("problemRows", { question, count: rows }) : t(p.code === "required" ? "problemRequired" : "problemOther", { question });
        return { key: p.block, text, step: whereIs(p.block), target: p.block };
      }),
    );

  const checkView = () => {
    const cards = checkCards(shownBlocks, saver.values);
    const upload = shownBlocks.find((b) => b.type === "upload");
    const hidden = [...fields.values()].filter((f) => !shownBlocks.some((b) => b.id === f.block) && (saver.values[f.key]?.length ?? 0) > 0);
    return (
      <section data-check className="card" style={{ padding: 14, ...FIELD }}>
        {current ? <h3 style={{ margin: 0, fontSize: 16 }}>{t("checkTitle")}</h3> : null}
        <dl style={{ margin: 0, ...FIELD }}>
          {cards.map((card) => (
            <div key={card.key}>
              <dt style={{ fontWeight: 600 }}>{say(card.title)}</dt>
              {card.lines.map(({ key, name, number }) => {
                const answer = words(key, saver.values[key]);
                const row = name ? say(name) : number !== undefined ? t("rowNumber", { number }) : null;
                return (
                  <dd key={key} style={{ ...TYPED, margin: 0 }}>
                    {row ? <span style={{ ...HINT, display: "block" }}>{row}</span> : null}
                    {answer.trim() ? (
                      answer
                    ) : (
                      <>
                        {t("notAnswered")}{" "}
                        <button type="button" className="btn" style={BUTTON} onClick={() => go(whereIs(card.block.id), card.block.id)}>
                          {t("answerIt", { question: plain(card.title) })}
                        </button>
                      </>
                    )}
                  </dd>
                );
              })}
            </div>
          ))}
          {uploads && upload?.type === "upload" ? (
            <div>
              <dt style={{ fontWeight: 600 }}>{say(upload.label)}</dt>
              <dd style={{ margin: 0 }}>{fileList(kit, uploads.files)}</dd>
            </div>
          ) : null}
        </dl>
        {hidden.length ? (
          <div style={FIELD}>
            <p style={{ margin: 0 }}>{t("hidden")}</p>
            {hidden.map((f) => (
              <p key={f.key} style={TYPED}>
                <strong>{plain(labelText(f.labels))}: </strong>
                {words(f.key, saver.values[f.key])}
              </p>
            ))}
          </div>
        ) : null}
        <p style={{ margin: 0 }}>{t("readersReview")}</p>
        {props.consentMissing ? null : <p style={{ margin: 0 }}>{t("readersShare")}</p>}
        {props.consentMissing ? (
          <div style={{ ...FIELD, justifyItems: "start" }}>
            <p style={{ margin: 0 }}>{t("consent")}</p>
            <a href="/programmes/consent" className="btn" style={BUTTON}>
              {t("consentLink")}
            </a>
          </div>
        ) : null}
        <p style={HINT}>{t(policy === "approve" ? "submitHelpReview" : "submitHelp")}</p>
        {problems.length ? problemBox(problems) : null}
        <button type="button" className="btn btn-primary" style={{ ...BUTTON, justifySelf: "start" }} disabled={busy || changingFiles} onClick={submit}>
          {busy ? t("submitting") : t("submit")}
        </button>
      </section>
    );
  };

  return (
    <div data-player style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <p data-part style={HINT}>
        {t("partOf", { current: index + 1, total: steps.length })}
      </p>
      <h2 ref={heading} tabIndex={-1} style={{ margin: 0, fontFamily: "var(--serif)", fontSize: 22 }}>
        {current ? say(current.part.title) : t("checkTitle")}
      </h2>
      {saver.problems.length ? problemBox(saver.problems.map((block) => ({ block }))) : null}
      {leftBox(t, saver, labelOf, words)}
      {current?.blocks.map(block)}
      {onCheck ? checkView() : null}
      {unfinished.length
        ? errorBox(
            t("unfinished"),
            unfinished.map((id) => ({ key: id, text: plain(shown.find((p) => p.part.id === id)!.part.title), step: id })),
          )
        : null}
      {notice ? (
        <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
          {t(notice)}
        </p>
      ) : null}
      {editAnswers || editNotes ? (
        <>
          {troubleBox(t, saver, labelOf, words)}
          {stateLine(t, saver)}
        </>
      ) : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }} data-tour="learn-nav">
        {index > 0 ? (
          <button type="button" className="btn" style={BUTTON} onClick={() => go(steps[index - 1]!)}>
            {t("back")}
          </button>
        ) : null}
        {!last ? (
          <button type="button" className="btn btn-primary" style={BUTTON} onClick={next}>
            {t("next")}
          </button>
        ) : null}
        {last && editAnswers && policy === "confirm" ? (
          <button type="button" className="btn btn-primary" style={BUTTON} disabled={busy} onClick={finish}>
            {t("markDone")}
          </button>
        ) : null}
        {editAnswers || editNotes ? (
          <button type="button" className="btn btn-ghost" style={BUTTON} onClick={() => void leave()}>
            {t("leave")}
          </button>
        ) : (
          <Link href={props.backHref} className="btn btn-ghost" style={BUTTON}>
            {props.backLabel ?? t("backLink")}
          </Link>
        )}
      </div>
    </div>
  );
}
