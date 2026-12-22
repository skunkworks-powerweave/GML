// /programmes/assignments/[submissionId] -- one of her attempts at a task
// (spec 172, R6: AS-11).
//
// A draft is written here: her answer and an optional web link (saved by the
// action), and evidence files (the upload posts to /api/documents, which
// decides who may and what it accepts). A sent or decided attempt is read-only,
// with its status, the reviewer's feedback and the attempts before it.
//
// Whose attempt: only the signed-in login's own (myAttempt -> ownAttempt);
// anyone else's id is the 404 page. The task's instructions are plain text,
// kept as typed -- no HTML or markdown is rendered. ?saved=, ?sent= and ?error=
// are looked up in fixed lists; nothing from the URL is shown.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { ATTEMPT_MAX_FILES } from "@/lib/documents";
import { getSessionOrRedirect } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { myAttempt } from "@/lib/programmes/assignments";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { saveAttemptAction, startAttemptAction } from "../actions";
import { EvidenceUpload } from "./evidence-upload";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("programmes"))("attempt.metaTitle") };
}

/** Everything saving, sending or starting can come back with (actions.ts); any other ?error= is ignored. */
const ERRORS = ["invalid", "not_found", "not_open", "in_progress", "not_draft", "empty", "invalid_link", "not_allowed", "already_pending"];

/** A link is followed only if it is a web address. */
const isWebLink = (s: string) => /^https?:\/\//i.test(s);

type Props = { params: Promise<{ submissionId: string }>; searchParams: Promise<{ saved?: string | string[]; sent?: string | string[]; error?: string | string[] }> };

export default async function AttemptPage({ params, searchParams }: Props) {
  const session = await getSessionOrRedirect("/programmes/assignments");
  const id = uuidOrNotFound((await params).submissionId);
  const a = await myAttempt(db, session.user.id, id);
  if (!a) notFound();
  const sp = await searchParams;

  const t = await getTranslations("programmes.attempt");
  const tt = await getTranslations("programmes.tasks");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const open = a.enrolmentStatus === "active" || a.enrolmentStatus === "paused";
  const editable = a.status === "draft" && open;
  const error = typeof sp.error === "string" && ERRORS.includes(sp.error) ? sp.error : null;
  const plain = { margin: 0, fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

  const files = a.evidence.length ? (
    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
      {a.evidence.map((e) => (
        <li key={e.id}>
          {/* A plain link, not <Link>: prefetching would "view" (and audit) the file. */}
          <a href={`/api/documents/${e.id}`} target="_blank" rel="noopener noreferrer">
            {e.name ?? t("file")}
          </a>
        </li>
      ))}
    </ul>
  ) : (
    <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("noFiles")}</p>
  );

  return (
    <div>
      <div className="page-header">
        <p style={{ fontSize: 12 }}>
          <Link href="/programmes/assignments">{t("back")}</Link>
        </p>
        <div className="label">{tt(`kind.${a.kind}`)}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 24, marginTop: 4, overflowWrap: "anywhere" }}>{a.title}</h1>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <span>{tt("attempt", { n: a.attempt })}</span>
          <span className="chip" data-status={a.status}>
            {tt(`status.${a.status}`)}
          </span>
          {a.dueOn ? <span>{tt("due", { date: day(a.dueOn) })}</span> : null}
          <span>{a.requiresReview ? tt("review.yes") : tt("review.no")}</span>
        </div>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {error ? (
          <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>
            {tt(`errors.${error}`)}
          </p>
        ) : sp.sent === "1" ? (
          <p role="status" style={{ margin: 0, fontSize: 13 }}>
            {t("sent")}
          </p>
        ) : sp.saved === "1" ? (
          <p role="status" style={{ margin: 0, fontSize: 13 }}>
            {t("saved")}
          </p>
        ) : null}

        {open ? null : <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{tt("closed")}</p>}

        {a.instructions ? (
          <section className="card" style={{ padding: "12px 14px", display: "grid", gap: 6 }} data-tour="attempt-instructions">
            <h2 className="label">{t("instructions")}</h2>
            <p style={plain}>{a.instructions}</p>
          </section>
        ) : null}

        {a.feedback ? (
          <section className="card card-hi" style={{ padding: "12px 14px", display: "grid", gap: 6 }} data-tour="attempt-feedback">
            <h2 className="label">{t("feedback")}</h2>
            <p style={plain}>{a.feedback}</p>
          </section>
        ) : null}

        {a.href ? (
          // A workbook attempt is written, sent and read on its activity's page.
          <p style={{ margin: 0 }}>
            <Link href={a.href} className="btn btn-primary">
              {tt("open")}
            </Link>
          </p>
        ) : editable ? (
          <>
            <section className="card" style={{ padding: "12px 14px", display: "grid", gap: 8 }} data-tour="attempt-files">
              <h2 className="label">{t("filesTitle")}</h2>
              <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("filesHelp", { max: ATTEMPT_MAX_FILES })}</p>
              {files}
              <EvidenceUpload submissionId={id} />
            </section>
            <form data-tour="attempt-form" action={saveAttemptAction} className="card" data-attempt-form style={{ padding: "12px 14px", display: "grid", gap: 10 }}>
              <input type="hidden" name="submissionId" value={id} />
              <h2 className="label">{t("answer")}</h2>
              <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("answerHelp")}</p>
              <textarea name="body" defaultValue={a.body ?? ""} rows={8} maxLength={20000} className="text" aria-label={t("answer")} />
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                {t("linkLabel")}
                <input type="url" name="linkUrl" defaultValue={a.linkUrl ?? ""} maxLength={500} className="text" />
                <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("linkHelp")}</span>
              </label>
              <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("submitHelp")}</p>
              <div data-tour="attempt-send" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button type="submit" name="intent" value="save" className="btn">
                  {t("save")}
                </button>
                <SubmitButton action="assignmentSend" name="intent" value="submit" className="btn btn-primary">
                  {t("submit")}
                </SubmitButton>
              </div>
            </form>
          </>
        ) : (
          <section className="card card-hi" style={{ padding: "12px 14px", display: "grid", gap: 8 }}>
            <h2 className="label">{t("answer")}</h2>
            {a.body ? <p style={plain}>{a.body}</p> : <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("noAnswer")}</p>}
            {a.linkUrl ? (
              <p style={{ margin: 0, fontSize: 12, overflowWrap: "anywhere" }}>
                {t("link")}{" "}
                {isWebLink(a.linkUrl) ? (
                  <a href={a.linkUrl} target="_blank" rel="noopener noreferrer nofollow">
                    {a.linkUrl}
                  </a>
                ) : (
                  a.linkUrl
                )}
              </p>
            ) : null}
            {files}
          </section>
        )}

        {a.canStartNext && !a.href ? (
          <form action={startAttemptAction}>
            <input type="hidden" name="assignmentId" value={a.assignmentId} />
            <button type="submit" className="btn btn-primary">
              {t("startNext", { n: a.attempt + 1 })}
            </button>
          </form>
        ) : null}

        {a.earlier.length ? (
          <section className="card" style={{ padding: "12px 14px", display: "grid", gap: 6 }}>
            <h2 className="label">{t("earlier")}</h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, display: "grid", gap: 4 }}>
              {a.earlier.map((e) => (
                <li key={e.id} data-submission-id={e.id}>
                  <Link href={`/programmes/assignments/${e.id}`}>{tt("attempt", { n: e.attempt })}</Link> · {tt(`status.${e.status}`)}
                  {e.feedback ? <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}> · {e.feedback}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
