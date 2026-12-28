// /rtt — phase index + subjects matrix.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { phases, terms, rttSubjects, RTT_PROGRAMME_ID } from "@gml/db/schema";
import { auth } from "@/auth";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { listOpenAssessments } from "@/lib/rtt/assessments";
import { keptRttSubjects, placeLabel, placeOptions, rttScope } from "@/lib/rtt/scope";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { rollUp } from "@/lib/learning/progress";
import { myTasks } from "@/lib/programmes/assignments";
import { progressBySubject } from "@/lib/rtt/progress";
import { PlacePicker } from "./place-picker";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rtt");
  return { title: t("hub.metaTitle") };
}

// Who /rtt/teach-back lets in: its READ_ROLES, repeated here because that page
// does not export them. tests/behaviour/rtt-teach-back-link.test.ts asks the
// queue page itself, so the two cannot drift apart unnoticed.
const TEACH_BACK_REVIEWERS: ReadonlySet<string> = new Set(["super_admin", "programme_admin", "mentor", "observer"]);

const SUBJECT_PALETTE = [
  { chip: "chip", stripe: "var(--teal)" },
  { chip: "chip", stripe: "var(--teal)" },
  { chip: "chip", stripe: "var(--teal)" },
  { chip: "chip", stripe: "var(--teal)" },
  { chip: "chip", stripe: "var(--teal)" },
  { chip: "chip", stripe: "var(--teal)" },
] as const;

export default async function RttIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ district?: string; zone?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const viewer = { id: session.user.id, role: session.user.role };
  const t = await getTranslations("rtt");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const fmtDate = (d: string | Date) => new Date(d).toLocaleDateString(intl, { day: "numeric", month: "short", year: "numeric" });

  // RTT's phases only: another programme's (ASCEND) are not part of this screen.
  const phaseRows = await db.select().from(phases).where(eq(phases.programmeId, RTT_PROGRAMME_ID)).orderBy(phases.sequence);
  const termRows = await db.select().from(terms);
  // Only the subjects this viewer is shown (lib/rtt/scope.ts): active ones
  // (every row was listed, so retiring a subject changed nothing here), and
  // for a teacher those taught in her own district and zone -- everyone was
  // shown the whole programme. Staff choose a district or zone below.
  const scope = await rttScope(db, viewer, await searchParams);
  const subjectRows = await db.select().from(rttSubjects).where(scope.subjectWhere);
  const placeChoices = scope.isStaff ? await placeOptions(db) : [];
  // A teacher keeps the subjects she started at an earlier school (AP-B);
  // their cards say so, since her place alone would not show them.
  const kept = new Set(scope.teacherId ? (await keptRttSubjects(db, scope.teacherId)).map((s) => s.id) : []);
  // Said from the data. This read "across Leh + Kargil" whatever the rows were.
  // The place is data (district and zone names); the words around it are
  // rtt.hub.summary's, chosen by `scope`.
  const where = scope.place
    ? { scope: scope.isStaff ? "in" : "for", place: placeLabel(scope.place) }
    : scope.isStaff && placeChoices.length > 0
      ? { scope: "across", place: placeChoices.map((d) => d.districtName).join(" + ") }
      : { scope: "programme", place: "" };
  // The dashboard's "N open quizzes" to-do links here and counts exactly this
  // list (lib/rtt/assessments.ts). /rtt used to list no quizzes at all, so the
  // to-do led nowhere. A learner's list: to staff it would be every quiz in
  // the programme, under "you have not taken yet".
  const openAssessments = scope.isStaff ? [] : await listOpenAssessments(db, viewer);
  // Her own counts per subject (lib/rtt/progress.ts), for the bars and chips on the cards. Staff have none.
  const progressOf = new Map(
    (scope.isStaff ? [] : await progressBySubject(db, viewer.id, scope.subjectWhere)).map((r) => [r.subjectId, r]),
  );

  // The assignments of her enrolments (/programmes/assignments serves a teacher, but nothing led there): a link only when she has some.
  const hasAssignments = scope.isStaff ? false : (await myTasks(db, viewer.id)).some((e) => e.tasks.length > 0);

  return (
    <div>
      <div className="page-header">
        {/* The programme's name, as the metadata, sign-in page and help say;
            "Recruit, Train, Transform" was the design prototype's (W3-72). */}
        <div className="label">{t("hub.programmeName")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 32, marginTop: 4 }}>{t("hub.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>
          {t("hub.summary", { phases: phaseRows.length, terms: termRows.length, subjects: subjectRows.length, ...where })}
        </p>
        {scope.isStaff ? <PlacePicker basePath="/rtt" options={placeChoices} place={scope.place} /> : null}

        {/* THE ONLY WAY INTO THE ONLINE SURFACES.
            /rtt/online/synchronous (the webinar and live-quiz calendar) and
            /rtt/online/asynchronous both shipped complete and were linked from
            nowhere -- not from this hub, not from nav.ts, not from any other
            page. Two finished features reachable only by someone who already
            knew the URL, which in practice means nobody. /rtt is where they
            belong: it is the section root for everything RTT. */}
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }} data-tour="rtt-links">
          <Link href="/rtt/online/synchronous" className="btn btn-sm">
            {t("hub.webinarsLink")}
          </Link>
          <Link href="/rtt/online/asynchronous" className="btn btn-sm btn-ghost">
            {t("hub.selfPacedLink")}
          </Link>
          <Link href="/rtt/progress" className="btn btn-sm btn-ghost">
            {viewer.role === "programme_admin" || viewer.role === "super_admin" || viewer.role === "mentor"
              ? t("hub.progressResultsLink")
              : t("hub.myProgressLink")}
          </Link>
          {hasAssignments ? (
            <Link href="/programmes/assignments" className="btn btn-sm btn-ghost">
              {t("hub.assignmentsLink")}
            </Link>
          ) : null}
          {viewer.role === "teacher" ? (
            <Link href="/record" className="btn btn-sm btn-ghost">
              {t("hub.recordLink")}
            </Link>
          ) : null}
          {/* Only for the roles the queue admits (its READ_ROLES): shown to
              everyone, it sent teachers -- this hub's main audience -- to
              /forbidden. */}
          {TEACH_BACK_REVIEWERS.has(viewer.role) ? (
            <Link href="/rtt/teach-back" className="btn btn-sm btn-ghost">
              {t("hub.teachBackLink")}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {openAssessments.length > 0 ? (
          <section className="card card-hi" aria-labelledby="open-assessments">
            <div style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
              <div id="open-assessments" style={{ fontWeight: 600, fontSize: 13 }}>
                {t("hub.openAssessments", { count: openAssessments.length })}
              </div>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                {t("hub.openAssessmentsHint")}
              </div>
            </div>
            <ul style={{ listStyle: "none", margin: 0, padding: "0 14px", fontSize: 13 }}>
              {openAssessments.map((q, i) => (
                <li
                  key={q.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    padding: "10px 0",
                    borderTop: i ? "1px solid var(--line)" : "none",
                  }}
                >
                  <div>
                    <div>{q.title}</div>
                    <Link href={`/rtt/subject/${q.subjectId}`} style={{ fontSize: 11, color: "var(--ink-3)" }}>
                      {q.subjectName}
                    </Link>
                  </div>
                  <Link href={`/quizzes/${q.slug}`} className="btn btn-sm btn-primary" style={{ textDecoration: "none" }}>
                    {t("common.start")}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {phaseRows.length === 0 ? (
          <p style={{ color: "var(--ink-3)" }}>{t("hub.noPhases")}</p>
        ) : (
          <>
            {/* Phase strip. The card minimum is min(100%, 260px), as on the
                self-paced units, so a card never overflows a narrow phone's
                column (F11). */}
            <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 14 }} data-tour="rtt-phases">
              {phaseRows.map((p) => {
                const phaseTerms = termRows.filter((t) => t.phaseId === p.id).sort((a, b) => a.sequence - b.sequence);
                const phaseSubjectCount = subjectRows.filter((s) =>
                  phaseTerms.some((t) => t.id === s.termId),
                ).length;
                return (
                  <article key={p.id} className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 12.5, color: "var(--slate)" }}>
                      {t("hub.phaseOf", { sequence: p.sequence, total: phaseRows.length })}
                      {/* teachers.current_phase_id existed and nothing read it. */}
                      {p.id === scope.currentPhaseId ? (
                        <span className="chip chip-indigo" style={{ marginLeft: 8 }}>
                          {t("hub.yourPhase")}
                        </span>
                      ) : null}
                    </div>
                    <div style={{ fontFamily: "var(--sans)", fontSize: 15, fontWeight: 600, marginTop: 6, letterSpacing: "-0.01em" }}>
                      {p.label}
                    </div>
                    {p.startDate ? (
                      <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 6 }}>
                        {fmtDate(p.startDate)}
                        {p.endDate ? ` → ${fmtDate(p.endDate)}` : ""}
                      </div>
                    ) : null}
                    <div style={{ marginTop: 14, display: "flex", gap: 18, fontSize: 12.5, color: "var(--slate)" }}>
                      <span>{t("hub.phaseSubjects", { count: phaseSubjectCount })}</span>
                      <span>{t("hub.phaseTerms", { count: phaseTerms.length })}</span>
                    </div>
                  </article>
                );
              })}
            </section>

            {/* Subjects grid (grouped by phase + term) */}
            {phaseRows.map((p) => {
              const phaseTerms = termRows.filter((t) => t.phaseId === p.id).sort((a, b) => a.sequence - b.sequence);
              if (phaseTerms.length === 0) return null;
              return (
                <section key={`phase-${p.id}`} style={{ display: "grid", gap: 12 }} data-tour="rtt-subjects">
                  <div className="label">{p.label}</div>
                  {phaseTerms.map((term) => {
                    const termSubjects = subjectRows.filter((s) => s.termId === term.id);
                    return (
                      <div key={term.id} style={{ display: "grid", gap: 10 }}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                          <span className="chip chip-indigo">{term.name}</span>
                          {(() => {
                            const roll = rollUp(termSubjects.flatMap((s) => progressOf.get(s.id) ?? []));
                            return roll.lessonsTotal > 0 ? (
                              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
                                {t("hub.rollUp", { done: roll.lessonsDone, total: roll.lessonsTotal })}
                              </span>
                            ) : null;
                          })()}
                          {termSubjects.length === 0 ? (
                            <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("hub.noSubjects")}</span>
                          ) : null}
                        </div>
                        {termSubjects.length > 0 ? (
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 14 }}>
                            {termSubjects.map((s, idx) => {
                              const palette = SUBJECT_PALETTE[idx % SUBJECT_PALETTE.length];
                              return (
                                <Link
                                  key={s.id}
                                  href={`/rtt/subject/${s.id}`}
                                  className="card card-hi"
                                  style={{ padding: 0, overflow: "hidden", textDecoration: "none", color: "inherit", display: "block" }}
                                >
                                  <div style={{ height: 4, background: palette.stripe }} />
                                  <div style={{ padding: 16 }}>
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                      <span className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                                        {s.code ?? `${p.label}/${term.name}`}
                                      </span>
                                      {s.active ? (
                                        <span className={`chip ${palette.chip}`}>EN</span>
                                      ) : (
                                        // Only an administrator is shown one.
                                        <span className="chip chip-rust">{t("common.inactive")}</span>
                                      )}
                                    </div>
                                    <div style={{ fontFamily: "var(--serif)", fontSize: 20, marginTop: 8, letterSpacing: "-0.01em", lineHeight: 1.2 }}>
                                      {s.name}
                                    </div>
                                    {(() => {
                                      const pr = progressOf.get(s.id);
                                      if (!pr) return null;
                                      return (
                                        <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
                                          {pr.lessonsTotal > 0 ? (
                                            <ProgressBar
                                              done={pr.lessonsDone}
                                              total={pr.lessonsTotal}
                                              label={t("subject.barLabel", { name: s.name })}
                                              text={t("subject.lessonsDoneOf", { done: pr.lessonsDone, total: pr.lessonsTotal })}
                                            />
                                          ) : null}
                                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                            {pr.quizzesTotal > 0 ? (
                                              <span className="chip">{t("hub.chipAssessments", { done: pr.quizzesPassed, total: pr.quizzesTotal })}</span>
                                            ) : null}
                                            {pr.modulesTotal > 0 ? (
                                              <span className="chip">{t("hub.chipScorm", { done: pr.modulesCompleted, total: pr.modulesTotal })}</span>
                                            ) : null}
                                            {pr.sessionsMarked > 0 ? (
                                              <span className="chip">{t("hub.chipSessions", { done: pr.sessionsPresent, total: pr.sessionsMarked })}</span>
                                            ) : null}
                                          </div>
                                        </div>
                                      );
                                    })()}
                                    {kept.has(s.id) ? (
                                      <span className="chip chip-indigo" style={{ marginTop: 8 }} data-testid="kept-subject">
                                        {t("hub.keptSubject")}
                                      </span>
                                    ) : null}
                                  </div>
                                </Link>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
