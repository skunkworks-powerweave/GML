// /record -- My record: a person's own learning, training, assessment, mentoring and observation in one
// place (lib/learning/record.ts). Every row is the signed-in person's own; nothing in the URL names
// anybody. Mentorship and Observation are shown only with their section password open: locked, the
// section says so and offers the unlock, and not even a count is read. No score, rank or blended
// percentage: counts are counts. Any signed-in person may open it; a person with nothing to show
// sees an empty page, not an error.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { CycleTimeline } from "@/components/observation/CycleTimeline";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { myRecord } from "@/lib/learning/record";
import { timelineItems } from "@/lib/observation/timeline-words";
import { actorFrom } from "@/lib/visibility";
import { ownReviews } from "@/lib/workbook/review";
import { contentText, TAP } from "@/components/workbook/content";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("home"))("record.metaTitle") };
}

const H2 = { fontFamily: "var(--serif)", fontSize: 20, margin: "0 0 8px" } as const;

export default async function MyRecordPage() {
  const session = await auth();
  const actor = actorFrom(session);
  if (!actor) redirect("/login");

  const t = await getTranslations("home");
  const to = await getTranslations("observation");
  const tp = await getTranslations("programmes");
  const locale = normalizeLocale(await getLocale());
  const intl = INTL_LOCALE[locale];
  const day = (d: Date) => d.toLocaleDateString(intl, { dateStyle: "medium" });
  const rec = await myRecord(db, actor);
  const reviews = await ownReviews(db as never, actor.id);
  const tw = await getTranslations("workbook.page");
  const nothing = !rec.learning?.subjects.length && !rec.quizzes.length && !rec.assessments.length && !rec.programmes.length && !rec.workbook.length && !rec.assignments.length && rec.mentorship === null && rec.observation === null;

  const locked = (section: "mentorship" | "observation") => (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }} data-locked={section}>
      <span style={{ color: "var(--ink-3)", fontSize: 13 }}>{t(`record.${section}.locked`)}</span>
      <Link className="btn btn-sm" style={{ justifySelf: "start" }} href={`/gate/${section}?next=${encodeURIComponent("/record")}`}>{t(`record.${section}.unlock`)}</Link>
    </div>
  );

  return (
    <div>
      <div className="page-header">
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("record.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("record.intro")}</p>
        <p style={{ color: "var(--ink-3)", fontSize: 12, marginTop: 2 }} data-tour="record-seen" data-record-visibility>{t("record.seen")}</p>
      </div>
      <div className="page-body" data-record style={{ display: "grid", gap: 24 }}>
        {nothing ? <p style={{ color: "var(--ink-3)" }}>{t("record.empty")}</p> : null}

        {rec.learning ? (
          <section aria-labelledby="rec-learning" data-section="learning">
            <h2 id="rec-learning" style={H2}>{t("record.learning.title")}</h2>
            {rec.learning.subjects.length === 0 ? (
              <p style={{ color: "var(--ink-3)" }}>{t("record.learning.none")}</p>
            ) : (
              <>
                <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "0 0 8px" }}>
                  {t("record.learning.summary", { done: rec.learning.roll.lessonsDone, total: rec.learning.roll.lessonsTotal, subjects: rec.learning.roll.subjects })}
                </p>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
                  {rec.learning.subjects.map((s) => (
                    <li key={s.subjectId} className="card" data-subject={s.subjectId} style={{ padding: 14, display: "grid", gap: 6 }}>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                        <Link href={`/rtt/subject/${s.subjectId}`} style={{ fontWeight: 600 }} aria-label={`${t("record.learning.open")}: ${s.subjectName}`}>{s.subjectName}</Link>
                        <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{s.phaseLabel} · {s.termName}</span>
                      </div>
                      {s.lessonsTotal > 0 ? (
                        <div style={{ maxWidth: 420 }}>
                          <ProgressBar done={s.lessonsDone} total={s.lessonsTotal} label={t("record.learning.barLabel", { subject: s.subjectName })} text={t("record.learning.lessons", { done: s.lessonsDone, total: s.lessonsTotal })} />
                        </div>
                      ) : null}
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {s.readingsTotal > 0 ? <span className="chip">{t("record.learning.readings", { done: s.readingsDone, total: s.readingsTotal })}</span> : null}
                        {s.quizzesTotal > 0 ? <span className="chip">{t("record.learning.quizzes", { done: s.quizzesPassed, total: s.quizzesTotal })}</span> : null}
                        {s.modulesTotal > 0 ? <span className="chip">{t("record.learning.modules", { done: s.modulesCompleted, total: s.modulesTotal })}</span> : null}
                        {s.sessionsMarked > 0 ? <span className="chip">{t("record.learning.sessions", { present: s.sessionsPresent, marked: s.sessionsMarked })}</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : null}

        {(["quizzes", "assessments"] as const).map((kind) =>
          rec[kind].length > 0 ? (
            <section key={kind} aria-labelledby={`rec-${kind}`} data-section={kind}>
              <h2 id={`rec-${kind}`} style={H2}>{t(`record.${kind}.title`)}</h2>
              <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {rec[kind].map((q, i) => (
                  <li key={q.quizId} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                    <span style={{ fontWeight: 500 }}>{q.title}</span>
                    <span className={q.passed ? "chip chip-lichen" : "chip"}>{q.passed ? t("record.quizzes.passed") : t("record.quizzes.notPassed")}</span>
                    <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("record.quizzes.attempts", { count: q.attempts, date: day(q.lastAt) })}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )}

        {rec.programmes.length > 0 ? (
          <section aria-labelledby="rec-programmes" data-section="programmes">
            <h2 id="rec-programmes" style={H2}>{t("record.programmes.title")}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {rec.programmes.map((p) => (
                <li key={p.enrolmentId} className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                    <span style={{ fontWeight: 600 }}>{p.programmeName}</span>
                    <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{p.cohortLabel}</span>
                    <span className="chip">{tp(`enrolmentStatus.${p.status}`)}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>{t("record.programmes.sessions", { attended: p.attended, held: p.sessions.held })}</div>
                  {p.phases.length > 0 ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {p.phases.map((ph) => (
                        <span key={ph.phaseId} className="chip">{ph.label}: {tp(`phaseStatus.${ph.status}`)}</span>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            <p style={{ margin: "8px 0 0" }}><Link href="/programmes">{t("record.programmes.open")}</Link></p>
          </section>
        ) : null}

        {rec.workbook.length > 0 ? (
          <section aria-labelledby="rec-workbook" data-section="workbook">
            <h2 id="rec-workbook" style={H2}>{t("record.workbook.title")}</h2>
            <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {rec.workbook.map((w, i) => {
                // Read, not approved: a review changes nothing of what she finished.
                const r = reviews.find((x) => x.enrolmentId === w.enrolmentId && x.activityId === w.activityId);
                return (
                <li key={w.href} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <Link href={w.href} style={{ ...TAP, fontWeight: 500 }}>{contentText(locale, w.reviewed).say(w.title)}</Link>
                  <span className="chip">{t("record.workbook.version", { version: w.versionNo })}</span>
                  <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("record.workbook.done", { date: day(w.date) })}</span>
                  {r ? <span data-review style={{ fontSize: 12 }}>{r.seen ? tw("seen") : tw("reviewedOn", { date: day(r.at) })}</span> : null}
                </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {rec.assignments.length > 0 ? (
          <section aria-labelledby="rec-assignments" data-section="assignments">
            <h2 id="rec-assignments" style={H2}>{t("record.assignments.title")}</h2>
            <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {rec.assignments.map((a, i) => (
                <li key={a.id} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                  <Link href={`/programmes/assignments/${a.id}`} style={{ fontWeight: 500 }}>{a.title}</Link>
                  <span className="chip">{tp(`tasks.status.${a.status}`)}</span>
                  <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{day(a.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {rec.mentorship !== null ? (
          <section aria-labelledby="rec-mentorship" data-section="mentorship">
            <h2 id="rec-mentorship" style={H2}>{t("record.mentorship.title")}</h2>
            {rec.mentorship === "locked" ? (
              locked("mentorship")
            ) : rec.mentorship.length === 0 ? (
              <p style={{ color: "var(--ink-3)" }}>{t("record.mentorship.none")}</p>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
                {rec.mentorship.map((m) => (
                  <li key={m.pairingId} className="card" style={{ padding: 14, display: "grid", gap: 4 }}>
                    <Link href={`/mentorship/${m.pairingId}`} style={{ fontWeight: 600 }}>{t("record.mentorship.mentor", { mentor: m.mentor, date: day(m.since) })}</Link>
                    <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                      {t("record.mentorship.meetings", { count: m.held })}
                      {m.lastHeld ? ` · ${t("record.mentorship.latest", { date: day(m.lastHeld) })}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {rec.observation !== null ? (
          <section aria-labelledby="rec-observation" data-section="observation">
            <h2 id="rec-observation" style={H2}>{t("record.observation.title")}</h2>
            {rec.observation === "locked" ? (
              locked("observation")
            ) : rec.observation.length === 0 ? (
              <p style={{ color: "var(--ink-3)" }}>{t("record.observation.none")}</p>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
                {rec.observation.map((c) => (
                  <li key={c.id} className="card" data-cycle={c.id} style={{ padding: 14, display: "grid", gap: 8 }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                      <Link href={`/observation/${c.id}`} style={{ fontWeight: 600 }} aria-label={`${t("record.observation.open")}: ${c.code}`}>{c.code}</Link>
                      <span className="chip">{to(`list.kindTabs.${c.kind}`)}</span>
                      <span className="chip">{to(`list.statusTabs.${c.status}`)}</span>
                    </div>
                    <CycleTimeline
                      items={timelineItems(c.timeline, (k, v) => to(k, v), day)}
                      label={to("timeline.label", { code: c.code })}
                      expandAll={to("timeline.expandAll")}
                      collapseAll={to("timeline.collapseAll")}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
