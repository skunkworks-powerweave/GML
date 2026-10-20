// /admin/programmes/cohorts/[id] — one cohort (spec 172, R7: AR-01): who is
// enrolled and their standing -- sessions attended of those held, phases,
// required tasks done, consent -- with the totals, and for each open
// enrolment the form that records her outcome. The indicators beside it are
// warnings, never a gate (no completion rule is decided: BQ-25). Below them,
// who is staffed on each session, removed duties included (TA-09).

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { cohorts, programmes } from "@gml/db/schema";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { cohortAllocation } from "@/lib/programmes/allocation";
import { completionIndicators, requiredTasks } from "@/lib/programmes/completion";
import { cohortProgress } from "@/lib/programmes/progress";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { completionAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("cohort.metaTitle") };
}

const DONE = new Set(["completed", "not_completed"]);
const ERRORS = new Set(["invalid", "not_found", "not_open", "reason_required", "forbidden", "own_request"]);

export default async function CohortPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const sp = await searchParams;
  const t = await getTranslations("admin");
  const [cohort] = await db
    .select({ label: cohorts.label, programme: programmes.name })
    .from(cohorts)
    .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
    .where(eq(cohorts.id, id))
    .limit(1);
  if (!cohort) notFound();
  // One clock, so the header's "held" and the allocation's agree on a session at the boundary.
  const now = new Date();
  const progress = await cohortProgress(db, id, now);
  const tasks = await requiredTasks(db, progress.enrolments.map((e) => e.enrolmentId));
  const allocation = await cohortAllocation(db, id, now);
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const done = sp.done && DONE.has(sp.done) ? sp.done : null;
  const error = sp.error && ERRORS.has(sp.error) ? sp.error : null;
  const tot = progress.totals;

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("cohort.back")}</Link>
        <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-3)" }}>{cohort.programme}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{cohort.label}</h1>
        <p style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4 }} data-testid="cohort-totals">
          {t("cohort.totals", { enrolments: tot.enrolments, withdrawn: tot.withdrawn, held: tot.sessions.held, attended: tot.attended, possible: tot.possible })}
        </p>
        {/* A plain link: a prefetch would download, and audit, the report. */}
        <a href={`/api/admin/programmes/cohorts/${id}/report`} className="btn btn-sm" style={{ marginTop: 6 }}>
          {t("cohort.download")}
        </a>
        <a href={`/api/admin/programmes/cohorts/${id}/allocation`} className="btn btn-sm" style={{ marginTop: 6, marginInlineStart: 6 }}>
          {t("cohort.allocation.download")}
        </a>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 12 }}>
        {done ? <p role="status" style={{ margin: 0, fontSize: 12, color: "var(--lichen)" }}>{t(`cohort.done.${done}`)}</p> : null}
        {error ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{t(`cohort.error.${error}`)}</p> : null}
        {progress.enrolments.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("cohort.empty")}</p> : null}
        <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {progress.enrolments.map((e, i) => {
            const req = tasks.get(e.enrolmentId);
            const warnings = completionIndicators(e, req);
            const open = e.status === "active" || e.status === "paused";
            return (
              <li key={e.enrolmentId} data-enrolment-id={e.enrolmentId} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "grid", gap: 6 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                  {/* An ASCEND participant's name opens her page (AS-06); an RTT teacher has none here. */}
                  {e.participantId ? (
                    <Link href={`/admin/programmes/participants/${e.participantId}`} style={{ fontWeight: 500, fontSize: 13 }}>{e.name}</Link>
                  ) : (
                    <span style={{ fontWeight: 500, fontSize: 13 }}>{e.name}</span>
                  )}
                  <span className="chip">{t(`cohort.status.${e.status}`)}</span>
                  <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
                    {t("cohort.attended", { attended: e.attended, held: e.sessions.held })}
                    {req && req.required ? ` · ${t("cohort.tasks", { done: req.done, required: req.required })}` : null}
                    {" · "}
                    {t(`cohort.consent.${e.consent.state}`)}
                  </span>
                </div>
                {e.phases.length ? (
                  <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
                    {e.phases.map((ph) => `${ph.label}: ${t(`cohort.phase.${ph.status}`)}`).join(" · ")}
                  </div>
                ) : null}
                {open ? (
                  <>
                    {warnings.length ? (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: "var(--saffron)" }} data-testid="indicators">
                        {warnings.map((w) => (
                          <li key={w.key}>{w.key === "consent" ? t(`cohort.indicator.consent.${w.state}`) : t(`cohort.indicator.${w.key}`, { count: w.count })}</li>
                        ))}
                      </ul>
                    ) : null}
                    <form action={completionAction} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <input type="hidden" name="cohortId" value={id} />
                      <input type="hidden" name="enrolmentId" value={e.enrolmentId} />
                      <input name="reason" maxLength={240} aria-label={t("cohort.reason")} placeholder={t("cohort.reason")} style={{ fontSize: 12, padding: "4px 8px" }} />
                      <SubmitButton name="outcome" value="completed" className="btn btn-sm btn-primary">{t("cohort.complete")}</SubmitButton>
                      <SubmitButton name="outcome" value="not_completed" className="btn btn-sm">{t("cohort.notComplete")}</SubmitButton>
                    </form>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
        <section className="card" data-section="allocation">
          <h2 className="label" style={{ padding: "12px 14px 0" }}>{t("cohort.allocation.title")}</h2>
          {allocation.sessions.length === 0 ? (
            <p style={{ margin: 0, padding: "8px 14px 12px", fontSize: 13, color: "var(--ink-3)" }}>{t("cohort.allocation.noSessions")}</p>
          ) : (
            <>
              {allocation.people.length ? (
                <div style={{ padding: "8px 14px", display: "grid", gap: 4 }} data-testid="allocation-people">
                  <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("cohort.allocation.people")}</div>
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 13 }}>
                    {allocation.people.map((p) => (
                      <li key={p.userId} data-user-id={p.userId} data-live={p.live}>
                        {p.person} · {t("cohort.allocation.live", { count: p.live })}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {allocation.sessions.map((s) => (
                  <li key={s.id} data-session-id={s.id} style={{ padding: "10px 14px", borderTop: "1px solid var(--line)", display: "grid", gap: 6 }}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                      <span style={{ fontWeight: 500, fontSize: 13 }}>{s.title}</span>
                      {s.scheduledAt ? <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{when(s.scheduledAt)}</span> : null}
                      <span className="chip">{t(`cohort.allocation.sessionStatus.${s.state}`)}</span>
                    </div>
                    {s.duties.length ? (
                      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
                        {s.duties.map((d) => (
                          <li key={d.id} data-duty-id={d.id} data-removed={d.removedAt ? "true" : "false"} style={{ display: "grid", gap: 2 }}>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                              <span style={{ fontSize: 13 }}>{d.person}</span>
                              <span className="chip">{t(`cohort.allocation.role.${d.responsibility}`)}</span>
                              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
                                {t("cohort.allocation.programmeRole", {
                                  role: t(`cohort.allocation.role.${d.staffRole}`),
                                  engagement: t(`cohort.allocation.engagement.${d.engagement}`),
                                })}
                              </span>
                            </div>
                            <div style={{ fontSize: 11, color: d.removedAt ? "var(--rust)" : "var(--ink-3)" }}>
                              {t("cohort.allocation.assigned", { when: when(d.assignedAt) })}
                              {d.removedAt ? ` · ${t("cohort.allocation.removed", { when: when(d.removedAt), reason: d.removalReason ?? "" })}` : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("cohort.allocation.unstaffed")}</p>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
