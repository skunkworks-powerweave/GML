// /admin/programmes/cohorts/[id] — one cohort (spec 172, R7: AR-01; AP-J): who
// is enrolled, with her designation, and their standing -- sessions attended
// of those held, phases, required tasks done, consent -- with the totals.
// Under each enrolment, every completion rule that applies to her: its figures
// and what is still needed, as the database counts them (the CSV reads the
// same), what an inactive rule would decide, and her completion record with
// its Revoke form; an active cycle rule (RTT) offers a cycle completion by
// hand. For each open enrolment the form that records her outcome, with a
// reason either way; the indicators beside it are warnings, never a gate. An
// RTT enrolment has it too: an administrator may close one by hand, and it
// then stays as she left it (PLAN section 7, decision 4; area 1 A).
// "Check completion now" runs the cohort's sweep. Below them, who is staffed
// on each session, removed duties included (TA-09).

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq, inArray } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, ascendParticipants, cohorts, programmes } from "@gml/db/schema";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { cohortAllocation } from "@/lib/programmes/allocation";
import { completionIndicators, completionStatus, requiredTasks, type CompletionRecord } from "@/lib/programmes/completion";
import { cohortProgress } from "@/lib/programmes/progress";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { completionAction, recheckAction, revokeCompletionAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("cohort.metaTitle") };
}

const DONE = new Set(["completed", "not_completed", "revoked", "rechecked"]);
const ERRORS = new Set([
  "invalid",
  "not_found",
  "not_open",
  "reason_required",
  "forbidden",
  "own_request",
  "revoke_reason_required",
  "not_live",
  "other_open",
  "rule_not_applicable",
  "super_admin_only",
]);

export default async function CohortPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const sp = await searchParams;
  const t = await getTranslations("admin");
  const [cohort] = await db
    .select({ label: cohorts.label, programme: programmes.name, programmeId: cohorts.programmeId })
    .from(cohorts)
    .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
    .where(eq(cohorts.id, id))
    .limit(1);
  if (!cohort) notFound();
  // One clock, so the header's "held", the rules' figures and the allocation agree on a session at the boundary.
  const now = new Date();
  const progress = await cohortProgress(db, id, now);
  const enrolmentIds = progress.enrolments.map((e) => e.enrolmentId);
  const tasks = await requiredTasks(db, enrolmentIds);
  const completion = await completionStatus(db, enrolmentIds, now);
  const participantIds = progress.enrolments.flatMap((e) => (e.participantId ? [e.participantId] : []));
  const designations = new Map(
    participantIds.length
      ? (
          await db
            .select({ id: ascendParticipants.id, designation: ascendParticipants.designation })
            .from(ascendParticipants)
            .where(inArray(ascendParticipants.id, participantIds))
        ).map((p) => [p.id, p.designation])
      : [],
  );
  const allocation = await cohortAllocation(db, id, now);
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const dayOf = (d: Date) => d.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const done = sp.done && DONE.has(sp.done) ? sp.done : null;
  const error = sp.error && ERRORS.has(sp.error) ? sp.error : null;
  const tot = progress.totals;
  // Wide enough for its own hint: a default input cut "Reason (required for either outcome)" (I-04).
  const small = { fontSize: 12, padding: "4px 8px", width: 260, maxWidth: "100%" };
  const formRow = { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" } as const;
  /** A completion record, lapsed or not, and the form that revokes it; not for whom revokeCompletion would refuse (spec 175, D2). */
  const recordLine = (c: CompletionRecord, e: { name: string; status: string }) => (
    <div data-completion-id={c.id} data-method={c.method} style={{ display: "grid", gap: 4 }}>
      <div style={{ color: "var(--lichen)" }}>
        {c.method === "auto"
          ? t("cohort.completion.auto", { date: day(c.completedOn) })
          : t("cohort.completion.admin", { date: day(c.completedOn), reason: c.reason ?? "" })}
      </div>
      {c.lapsedAt ? (
        <div role="alert" style={{ color: "var(--rust)" }} data-testid="lapsed">
          {t("cohort.completion.lapsed", { date: dayOf(c.lapsedAt) })}
        </div>
      ) : null}
      {c.closedEnrolment && e.status === "completed" && cohort.programmeId === ASCEND_PROGRAMME_ID && session.user.role !== "super_admin" ? (
        <div style={{ color: "var(--ink-3)" }} data-testid="revoke-super-admin-only">{t("cohort.error.super_admin_only")}</div>
      ) : (
        <form action={revokeCompletionAction} style={formRow}>
          <input type="hidden" name="cohortId" value={id} />
          <input type="hidden" name="completionId" value={c.id} />
          <input name="reason" required maxLength={240} aria-label={t("cohort.completion.revokeReason")} placeholder={t("cohort.completion.revokeReason")} style={small} />
          <SubmitButton action="completionRevoke" who={e.name} className="btn btn-sm">{t("cohort.completion.revoke")}</SubmitButton>
        </form>
      )}
    </div>
  );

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
        <a data-tour="cohort-download" href={`/api/admin/programmes/cohorts/${id}/report`} className="btn btn-sm" style={{ marginTop: 6 }}>
          {t("cohort.download")}
        </a>
        <a href={`/api/admin/programmes/cohorts/${id}/allocation`} className="btn btn-sm" style={{ marginTop: 6, marginInlineStart: 6 }}>
          {t("cohort.allocation.download")}
        </a>
        <form action={recheckAction} style={{ display: "inline", marginInlineStart: 6 }}>
          <input type="hidden" name="cohortId" value={id} />
          <SubmitButton action="completionCheck" className="btn btn-sm" style={{ marginTop: 6 }}>{t("cohort.recheck")}</SubmitButton>
        </form>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 12 }}>
        {done ? <p role="status" style={{ margin: 0, fontSize: 12, color: "var(--lichen)" }}>{t(`cohort.done.${done}`)}</p> : null}
        {error ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{t(`cohort.error.${error}`)}</p> : null}
        {progress.enrolments.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("cohort.empty")}</p> : null}
        <ul data-tour="cohort-people" className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {progress.enrolments.map((e, i) => {
            const req = tasks.get(e.enrolmentId);
            const warnings = completionIndicators(e, req);
            const open = e.status === "active" || e.status === "paused";
            const status = completion.get(e.enrolmentId);
            const designation = e.participantId ? designations.get(e.participantId) : null;
            return (
              <li key={e.enrolmentId} data-enrolment-id={e.enrolmentId} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "grid", gap: 6 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                  {/* An ASCEND participant's name opens her page (AS-06); an RTT teacher has none here. */}
                  {e.participantId ? (
                    <Link href={`/admin/programmes/participants/${e.participantId}`} style={{ fontWeight: 500, fontSize: 13 }}>{e.name}</Link>
                  ) : (
                    <span style={{ fontWeight: 500, fontSize: 13 }}>{e.name}</span>
                  )}
                  {designation ? <span style={{ fontSize: 12, color: "var(--ink-2)" }} data-testid="designation">{designation}</span> : null}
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
                {status?.rules.map((r) => {
                  const pending = r.sessions.required - r.sessions.held;
                  const missing = [...r.phases.missing, ...r.tasks.missing];
                  return (
                    <div
                      key={r.ruleId}
                      data-rule-id={r.ruleId}
                      data-met={r.met}
                      data-active={r.active}
                      style={{ display: "grid", gap: 2, fontSize: 11, color: "var(--ink-3)", borderInlineStart: "2px solid var(--line)", paddingInlineStart: 8 }}
                    >
                      <div style={{ fontWeight: 500, color: "var(--ink-2)" }}>{t("cohort.rule.heading", { rule: r.label })}</div>
                      {r.active ? null : <div>{t("cohort.rule.off")}</div>}
                      {r.minAttendancePct > 0 ? (
                        <div>
                          {t("cohort.rule.attendance", {
                            attended: r.sessions.attended,
                            required: r.sessions.required,
                            pct: r.sessions.required ? Math.floor((r.sessions.attended * 100) / r.sessions.required) : 0,
                            min: r.minAttendancePct,
                          })}
                          {pending > 0 ? ` · ${t("cohort.rule.pending", { count: pending })}` : null}
                        </div>
                      ) : null}
                      {r.phases.required ? <div>{t("cohort.rule.phases", { done: r.phases.done, required: r.phases.required })}</div> : null}
                      {r.tasks.required ? <div>{t("cohort.rule.tasks", { done: r.tasks.done, required: r.tasks.required })}</div> : null}
                      {missing.length ? <div style={{ color: "var(--amber-text)" }}>{t("cohort.rule.outstanding", { items: missing.join(", ") })}</div> : null}
                      {/* The dry run promises only what turning the rule on does: the sweep completes an active enrolment, never one revoked under it before. */}
                      {r.met && !r.completion && !r.ownAdmin ? (
                        <div>{r.active || e.status !== "active" || r.revokedBefore ? t("cohort.rule.met") : t("cohort.rule.wouldComplete")}</div>
                      ) : null}
                      {r.ownAdmin && !r.completion ? <div>{t("cohort.rule.ownAdmin")}</div> : null}
                      {r.revokedBefore && !r.completion ? <div>{t("cohort.rule.revokedBefore")}</div> : null}
                      {r.completion ? recordLine(r.completion, e) : null}
                      {r.active && !r.closesEnrolment && !r.completion && e.status === "active" ? (
                        <form action={completionAction} style={formRow}>
                          <input type="hidden" name="cohortId" value={id} />
                          <input type="hidden" name="enrolmentId" value={e.enrolmentId} />
                          <input type="hidden" name="ruleId" value={r.ruleId} />
                          <input name="reason" required maxLength={240} aria-label={t("cohort.reason")} placeholder={t("cohort.reason")} style={small} />
                          <SubmitButton action="completionCycle" who={e.name} name="outcome" value="completed" className="btn btn-sm">{t("cohort.completion.recordCycle")}</SubmitButton>
                        </form>
                      ) : null}
                    </div>
                  );
                })}
                {status?.noRule ? <div style={{ fontSize: 11 }}>{recordLine(status.noRule, e)}</div> : null}
                {open ? (
                  <>
                    {warnings.length ? (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: "var(--amber-text)" }} data-testid="indicators">
                        {warnings.map((w) => (
                          <li key={w.key}>{w.key === "consent" ? t(`cohort.indicator.consent.${w.state}`) : t(`cohort.indicator.${w.key}`, { count: w.count })}</li>
                        ))}
                      </ul>
                    ) : null}
                    <form data-tour="cohort-decide" action={completionAction} style={formRow}>
                      <input type="hidden" name="cohortId" value={id} />
                      <input type="hidden" name="enrolmentId" value={e.enrolmentId} />
                      <input name="reason" required maxLength={240} aria-label={t("cohort.reason")} placeholder={t("cohort.reason")} style={small} />
                      <SubmitButton action="completionDone" who={e.name} name="outcome" value="completed" className="btn btn-sm btn-primary">{t("cohort.complete")}</SubmitButton>
                      <SubmitButton action="completionNot" who={e.name} name="outcome" value="not_completed" className="btn btn-sm">{t("cohort.notComplete")}</SubmitButton>
                    </form>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
        <section data-tour="cohort-allocation" className="card" data-section="allocation">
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
