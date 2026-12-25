// /programmes/assignments -- a participant's own tasks (spec 172, R6: AS-11).
//
// Her enrolments, each with the tasks set for its programme (for every cohort
// or her own), her latest attempt at each and the reviewer's feedback (or, for a
// workbook task that needs no approval, that it was reviewed). She
// starts an attempt from here; writing and sending it is the attempt's page.
// A closed enrolment's tasks are shown only where she has attempts, read-only.
//
// Whose data: the signed-in login's own enrolments (lib/programmes/assignments.ts);
// nothing in the URL names a participant. ?error= is looked up in a fixed list.

import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { getSessionOrRedirect } from "@/lib/guards";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { myTasks } from "@/lib/programmes/assignments";
import { myParticipant } from "@/lib/programmes/participant";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { ownReviews } from "@/lib/workbook/review";
import { startAttemptAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("programmes"))("tasks.metaTitle") };
}

/** The refusals a start can come back with (actions.ts); any other ?error= is ignored. */
const ERRORS = ["invalid", "not_found", "not_open", "in_progress"];

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const session = await getSessionOrRedirect("/programmes/assignments");
  const { error } = await searchParams;
  const t = await getTranslations("programmes.tasks");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const sections = await myTasks(db, session.user.id);
  const reviews = await ownReviews(db as never, session.user.id);
  const tw = await getTranslations("workbook.page");
  const reviewed = (submissionId: string) => {
    const r = reviews.find((x) => x.submissionId === submissionId);
    return r && (r.seen ? tw("seen") : tw("reviewedOn", { date: r.at.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }) }));
  };
  // My programmes is for programme participants; a teacher with tasks only would get "not found" there.
  const enrolled = await myParticipant(db, session.user.id);

  return (
    <div>
      <div className="page-header">
        {enrolled ? (
          <p style={{ fontSize: 12 }}>
            <Link href="/programmes">{t("back")}</Link>
          </p>
        ) : null}
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {typeof error === "string" && ERRORS.includes(error) ? (
          <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>
            {t(`errors.${error}`)}
          </p>
        ) : null}
        {sections.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("none")}</p> : null}
        {sections.map((s) => {
          const open = s.status === "active" || s.status === "paused";
          return (
            <section data-tour="tasks-list" key={s.enrolmentId} className="card" data-enrolment-id={s.enrolmentId} style={{ padding: 14, display: "grid", gap: 10 }}>
              <h2 style={{ fontWeight: 500, fontSize: 15 }}>
                {s.programmeName} · {s.cohortLabel}
              </h2>
              {open ? null : <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("closed")}</p>}
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
                {s.tasks.map((k) => (
                  <li key={k.assignmentId} data-assignment-id={k.assignmentId} style={{ display: "grid", gap: 4 }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                      <span style={{ fontWeight: 500, fontSize: 14, overflowWrap: "anywhere" }}>{k.title}</span>
                      <span className="chip">{t(`kind.${k.kind}`)}</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--ink-3)", display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {k.dueOn ? <span>{t("due", { date: day(k.dueOn) })}</span> : null}
                      <span>{k.requiresReview ? t("review.yes") : t("review.no")}</span>
                    </div>
                    <div style={{ fontSize: 12, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      {k.latest ? (
                        <>
                          <span className="chip" data-status={k.latest.status}>
                            {t(`status.${k.latest.status}`)}
                          </span>
                          <span>{t("attempt", { n: k.latest.attempt })}</span>
                          {reviewed(k.latest.id) ? <span data-review>{reviewed(k.latest.id)}</span> : null}
                        </>
                      ) : (
                        <span style={{ color: "var(--ink-3)" }}>{t("notStarted")}</span>
                      )}
                    </div>
                    {k.latest?.feedback ? <p style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{t("feedback", { text: k.latest.feedback })}</p> : null}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {k.href ? (
                        // A workbook task is started, written and sent on its activity's page.
                        <Link href={k.href} className="btn btn-sm">
                          {!k.latest ? t(k.canStart ? "start" : "open") : k.latest.status === "draft" && open ? t("continue") : k.canStart ? t("startNext", { n: k.nextAttempt }) : t("open")}
                        </Link>
                      ) : null}
                      {!k.href && k.latest ? (
                        <Link href={`/programmes/assignments/${k.latest.id}`} className="btn btn-sm">
                          {k.latest.status === "draft" && open ? t("continue") : t("open")}
                        </Link>
                      ) : null}
                      {!k.href && k.canStart ? (
                        <form action={startAttemptAction}>
                          <input type="hidden" name="assignmentId" value={k.assignmentId} />
                          <button type="submit" className="btn btn-sm btn-primary">
                            {k.latest ? t("startNext", { n: k.nextAttempt }) : t("start")}
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
