"use client";

// What the player and the notes page show about saving: the state in words,
// why something did not save, the two texts of a conflict, and text that has to
// be copied to be kept. The boxes are functions, not components, so that each
// screen stays one component.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { saveAnswersAction, saveNoteAction } from "@/app/(authenticated)/programmes/learn/actions";
import { TYPED } from "./content";
import { Saver, type SaverSetup } from "./saver";

type T = ReturnType<typeof useTranslations>;
/** A stored value in words: option ids become their labels. */
type Show = (block: string, v: string | string[]) => string;
const asIs: Show = (_, v) => (Array.isArray(v) ? v.join(", ") : v);

/** `of`: what the saver was made from. A new value (a note's revision after a reload) makes a new one. */
export function useSaver(setup: () => SaverSetup, of = 0): Saver {
  const [, setVersion] = useState(0);
  const make = () => ({ of, saver: new Saver(setup(), { answers: saveAnswersAction, note: saveNoteAction }, () => setVersion((v) => v + 1)) });
  const [held, setHeld] = useState(make);
  if (held.of !== of) setHeld(make());
  useEffect(() => held.saver.start(), [held.saver]);
  return held.saver;
}

const NOTICE = { padding: 12, display: "grid", gap: 8, justifyItems: "start" } as const;

export const stateLine = (t: T, saver: Saver) => (
  <p role="status" aria-live="polite" style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>
    {t(saver.state())}
  </p>
);

const signInLink = (t: T) => (
  <a href="/login" target="_blank" rel="noopener" className="btn" style={{ minHeight: 44 }}>
    {t("signIn")}
  </a>
);

const STOPPED: Record<string, string> = {
  closed: "closed",
  enrolment_closed: "closed",
  already_submitted: "alreadySubmitted",
  version_unknown: "versionChanged",
  not_found: "gone",
};

/** Why her text is not saved. `labelOf` names a question for the copy. */
export function troubleBox(t: T, saver: Saver, labelOf: (block: string) => string, show: Show = asIs) {
  if (saver.trouble === "signed_out" || saver.trouble === "retry") {
    return (
      <div role="alert" className="card card-hi" style={NOTICE}>
        <p style={{ margin: 0 }}>{t(saver.trouble === "retry" ? "ifSignedOut" : "signedOut")}</p>
        {signInLink(t)}
      </div>
    );
  }
  if (saver.trouble === "signed_out_elsewhere") {
    return (
      <p role="alert" className="card card-hi" style={{ ...NOTICE, margin: 0 }}>
        {t("signedOutElsewhere")}
      </p>
    );
  }
  if (!saver.stopped) return null;
  const copy = saver
    .unsent()
    .map((u) => `${labelOf(u.block)}\n${show(u.block, u.value)}`)
    .join("\n\n");
  return (
    <div role="alert" className="card card-hi" style={{ ...NOTICE, justifyItems: "stretch" }}>
      <p style={{ margin: 0 }}>{t(STOPPED[saver.trouble!] ?? "failed")}</p>
      {saver.trouble === "version_unknown" ? (
        <button type="button" className="btn" style={{ minHeight: 44, justifySelf: "start" }} onClick={() => window.location.reload()}>
          {t("reload")}
        </button>
      ) : null}
      {copy ? (
        <>
          <textarea className="text" readOnly rows={5} value={copy} aria-label={t("unsent")} style={{ width: "100%" }} />
          <button type="button" className="btn" style={{ minHeight: 44, justifySelf: "start" }} onClick={() => void navigator.clipboard?.writeText(copy)}>
            {t("copy")}
          </button>
        </>
      ) : null}
    </div>
  );
}

/** Both texts, and her choice. `show` turns a stored value into words. */
export function conflictBox(t: T, saver: Saver, block: string, show: (v: string | string[] | undefined) => string) {
  if (!saver.conflicts.has(block)) return null;
  const mine = saver.values[block];
  const theirs = saver.conflicts.get(block);
  // One choice cannot be both.
  const both = !Array.isArray(mine ?? theirs) || (mine?.length ?? 0) + (theirs?.length ?? 0) > 1;
  const button = (which: "mine" | "theirs" | "both", words: string) => (
    <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => void saver.choose(block, which)}>
      {words}
    </button>
  );
  return (
    <div role="group" aria-label={t("conflict")} className="card card-hi" style={{ ...NOTICE, justifyItems: "stretch" }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{t("conflict")}</p>
      <p style={TYPED}>
        <strong>{t("here")}: </strong>
        {show(mine) || t("empty")}
      </p>
      <p style={TYPED}>
        <strong>{t("there")}: </strong>
        {show(theirs) || t("empty")}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {button("mine", t("keepHere"))}
        {button("theirs", t("keepThere"))}
        {both ? button("both", t("keepBoth")) : null}
      </div>
    </div>
  );
}

/** Text left on this device for a field she can no longer change. */
export function leftBox(t: T, saver: Saver, labelOf: (block: string) => string, show: Show = asIs) {
  if (!saver.left.length) return null;
  return (
    <section className="card card-hi" style={NOTICE}>
      <h2 style={{ margin: 0, fontSize: 14 }}>{t("deviceTitle")}</h2>
      {saver.left.map((l) => (
        <div key={l.block} style={{ display: "grid", gap: 4, justifyItems: "start" }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{labelOf(l.block)}</p>
          <p style={TYPED}>{show(l.block, l.value)}</p>
          <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => saver.forget(l.block)}>
            {t("deviceRemove")}
          </button>
        </div>
      ))}
    </section>
  );
}

/**
 * Device text on a screen with nothing to type into (her own work after her
 * enrolment ended): listed, so that it can be copied, and never sent.
 */
export function LeftOnDevice(props: {
  userId: string;
  activityId: string;
  enrolmentId: string;
  /** What the server has, so that the same text on the device is just dropped. */
  answers: Record<string, string | string[]>;
  notes: Record<string, string>;
  /** Every question, table cell and note box, by the key it is stored under. */
  labels: Record<string, string>;
  options: Record<string, Record<string, string>>;
}) {
  const { userId, activityId, enrolmentId, answers, notes, labels, options } = props;
  const t = useTranslations("workbook.client");
  const blocks = Object.keys(labels);
  const saver = useSaver(() => ({
    userId,
    activityId,
    enrolmentId,
    versionId: "",
    attempt: 0,
    revision: 0,
    answers,
    parts: [],
    fields: blocks.filter((b) => !Object.hasOwn(notes, b)),
    notes: Object.entries(notes).map(([block, body]) => ({ block, body, revision: 0 })),
    locked: blocks,
  }));
  return leftBox(t, saver, (b) => labels[b] ?? "", (b, v) => (Array.isArray(v) ? v.map((id) => options[b]?.[id] ?? id).join(", ") : v));
}
