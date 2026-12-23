// /programmes -- an ASCEND participant's own view (spec 172, R5: AS-08).
//
// Her enrolments with their progress (lib/programmes/progress.ts) and, under
// each, where she stands on the completion rule that applies to it (the
// database's figures, as the cohort page and its CSV read them: no method, no
// revoke), her sessions with her own attendance mark, and her consent form.
// The workbook has its own pages under /programmes/learn (BD-3b, spec 174); one
// card here leads to the next activity.
//
// Whose data: the signed-in login's own ascend_participants row, found by
// user_id. Nothing in the URL or a form names a participant, so there is no id
// to change; a login with no row gets the 404 page. The consent file is
// linked through /api/documents/[id], which decides again who may open it.
//
// The consent section is in English whatever the page's language (AP-K): GML's
// consent wording is English-first, and a Hindi or Bhoti draft of it is not a
// reviewed one. Everything else on the page is in her language.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, consentDocuments } from "@gml/db/schema";
import { CONSENT_CHROME } from "@gml/shared/mel/consent-form-chrome";
import { auth } from "@/auth";
import { Stepper } from "@/components/ui/Stepper";
import { INTL_LOCALE, loadMessages, type Locale } from "@/i18n/config";
import { participantTasks } from "@/lib/mel/tasks";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { completionStatus } from "@/lib/programmes/completion";
import { myParticipant, participantSessions } from "@/lib/programmes/participant";
import { ascendJourney, type JourneyStep } from "@/lib/programmes/journey";
import { consentFor, participantProgress } from "@/lib/programmes/progress";
import { ConsentUpload } from "./consent-upload";
import { AssessmentsCard } from "./AssessmentsCard";
import { WorkbookCard } from "./WorkbookCard";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("programmes"))("metaTitle") };
}

/** A link a person typed is followed only if it is a web address. */
const isWebLink = (s: string) => /^https?:\/\//i.test(s);

export default async function ProgrammesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const me = await myParticipant(db, session.user.id);
  if (!me) notFound();

  const t = await getTranslations("programmes");
  const te = await getTranslations({ locale: "en", namespace: "programmes" });
  // The upload form is a client component: it reads these from the provider around it, not from the page's language.
  const consentForm = (loadMessages("en").programmes as unknown as { client: { consent: AbstractIntlMessages } }).client.consent;
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const now = new Date();
  const tm = await getTranslations("mel");
  // The consent row is English whatever the page's language, like the consent block below it (AP-K).
  const tme = await getTranslations({ locale: "en", namespace: "mel" });
  const [enrolments, sessions, consent, tasks] = await Promise.all([
    participantProgress(db, me.id, now),
    participantSessions(db, me.id),
    consentFor(db, me.id, ASCEND_PROGRAMME_ID),
    participantTasks(db, session.user.id),
  ]);
  // One clock for the figures and the rules' (the cohort page's too).
  const completion = await completionStatus(db, enrolments.map((e) => e.enrolmentId), now);
  // The stored original of her consent may be gone under the retention policy; its status stays.
  const [original] = consent.fileId
    ? await db
        .select({ deletedAt: consentDocuments.originalDeletedAt })
        .from(consentDocuments)
        .where(and(eq(consentDocuments.fileId, consent.fileId), eq(consentDocuments.participantId, me.id)))
    : [];

  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const upcoming = sessions.filter((s) => !s.scheduledAt || s.scheduledAt >= now);
  const earlier = sessions.filter((s) => s.scheduledAt && s.scheduledAt < now).reverse();
  const manyCohorts = new Set(sessions.map((s) => s.cohort)).size > 1;

  const sessionList = (rows: typeof sessions, past: boolean) => (
    <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {rows.map((s, i) => (
        <li key={s.id} data-session-id={s.id} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "grid", gap: 4 }}>
          <div style={{ fontWeight: 500, fontSize: 13 }}>{s.title}</div>
          <div style={{ fontSize: 11, color: "var(--ink-3)", display: "flex", flexWrap: "wrap", gap: 6 }}>
            <span className="mono">{s.scheduledAt ? when(s.scheduledAt) : t("sessions.unscheduled")}</span>
            {manyCohorts ? <span>· {s.cohort}</span> : null}
            {s.type ? <span className="chip">{t(`sessions.type.${s.type}`)}</span> : null}
            {s.status === "cancelled" ? (
              <span className="chip">{t("sessions.cancelled")}</span>
            ) : s.mark || past ? (
              <span className="chip" data-mark={s.mark ?? "unmarked"}>
                {t("sessions.yourAttendance", { mark: t(`sessions.mark.${s.mark ?? "unmarked"}`) })}
              </span>
            ) : null}
          </div>
          {s.venue ? <div style={{ fontSize: 12 }}>{t("sessions.venue", { venue: s.venue })}</div> : null}
          {s.link && s.status !== "cancelled" ? (
            <div style={{ fontSize: 12, overflowWrap: "anywhere" }}>
              {isWebLink(s.link) ? (
                <a href={s.link} target="_blank" rel="noopener noreferrer">
                  {t("sessions.link")}
                </a>
              ) : (
                s.link
              )}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );

  /**
   * Where she stands on the rule that applies to an enrolment, and when it was
   * completed. The rule the cohort page and its CSV lead with (completionStatus's
   * first) leads here too, but its figures are shown only while it is on (one
   * that is off decides nothing, and its figures would promise what it does
   * not) or holds her record. "Completed on D" is said only of the record that
   * closed the enrolment: that rule's, else hers under no rule. A completion
   * under a rule that does not close it (a cycle, a milestone) is named, as the
   * CSV names it. A withdrawn enrolment has none. "All requirements met" is
   * said only while the enrolment is open and the rule can still complete it
   * (not after a revocation, nor for an administrator's own).
   */
  const completionBlock = (e: (typeof enrolments)[number]) => {
    const status = completion.get(e.enrolmentId);
    if (!status || e.status === "withdrawn") return null;
    const [lead] = status.rules;
    const rule = lead?.active || lead?.completion ? lead : undefined;
    const closed = (lead?.closesEnrolment ? lead.completion : null) ?? status.noRule;
    const named = status.rules.filter((r) => r.completion && r.completion !== closed);
    if (!rule && !closed && !named.length) return null;
    const open = e.status === "active" || e.status === "paused";
    const pending = rule ? rule.sessions.required - rule.sessions.held : 0;
    const missing = rule ? [...rule.phases.missing, ...rule.tasks.missing] : [];
    return (
      <div data-completion style={{ display: "grid", gap: 4 }}>
        <h3 className="label">{t("completion.heading")}</h3>
        <div style={{ display: "grid", gap: 2, fontSize: 13 }}>
          {rule && rule.minAttendancePct > 0 ? (
            <div>
              {t("completion.attendance", {
                attended: rule.sessions.attended,
                required: rule.sessions.required,
                pct: rule.sessions.required ? Math.floor((rule.sessions.attended * 100) / rule.sessions.required) : 0,
                min: rule.minAttendancePct,
              })}
              {pending > 0 ? ` · ${t("completion.pending", { count: pending })}` : null}
            </div>
          ) : null}
          {rule?.phases.required ? <div>{t("completion.phases", { done: rule.phases.done, required: rule.phases.required })}</div> : null}
          {rule?.tasks.required ? <div>{t("completion.tasks", { done: rule.tasks.done, required: rule.tasks.required })}</div> : null}
          {missing.length ? <div style={{ color: "var(--amber-text)" }}>{t("completion.outstanding", { items: missing.join(", ") })}</div> : null}
          {rule?.met && !rule.completion && !closed && open && !rule.ownAdmin && !rule.revokedBefore ? <div>{t("completion.met")}</div> : null}
          {closed ? <div style={{ color: "var(--lichen)" }}>{t("completion.completedOn", { date: day(closed.completedOn) })}</div> : null}
          {named.map((r) => (
            <div key={r.ruleId}>{t("completion.cycle", { rule: r.label, date: day(r.completion!.completedOn) })}</div>
          ))}
        </div>
      </div>
    );
  };

  // Her ASCEND journey, from the records above: shown only while she has (or had) an ASCEND enrolment.
  const ascendEnrolment =
    enrolments.find((e) => e.programmeId === ASCEND_PROGRAMME_ID && (e.status === "active" || e.status === "paused")) ??
    enrolments.find((e) => e.programmeId === ASCEND_PROGRAMME_ID && e.status !== "withdrawn");
  const journey =
    tasks && ascendEnrolment
      ? ascendJourney({ enrolmentStatus: ascendEnrolment.status, tasks, phaseStatuses: ascendEnrolment.phases.map((p) => p.status) })
      : null;
  const journeyLabel = (k: JourneyStep["key"]) =>
    k === "consent" ? (
      <span lang="en">{tme("tasks.consent")}</span>
    ) : k === "baseline" || k === "endline" ? (
      tm(`tasks.${k}`)
    ) : (
      t(`journey.${k}`)
    );
  const journeyHint = (step: JourneyStep) => {
    const h = step.hint;
    if (!h) return undefined;
    if ("task" in h) return step.key === "consent" ? <span lang="en">{tme(`tasks.state.${h.task}`)}</span> : tm(`tasks.state.${h.task}`);
    if ("phases" in h) return t("journey.phasesDone", h.phases);
    return t(`journey.status.${h.status}`);
  };

  const stat = (label: string, value: number) => (
    <div key={label} style={{ minWidth: 90 }}>
      <div className="label">{label}</div>
      <div className="serif" style={{ fontSize: 22 }}>
        {value.toLocaleString(intl)}
      </div>
    </div>
  );

  return (
    <div>
      <div className="page-header">
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("intro")}</p>
        <p data-tour="prog-links" style={{ marginTop: 8 }}>
          <Link href="/programmes/profile" className="btn btn-sm">
            {t("profileLink")}
          </Link>{" "}
          <Link href="/programmes/assignments" className="btn btn-sm">
            {t("tasksLink")}
          </Link>
        </p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {/* Called, not rendered: this page has no component that waits inside it, and stays drawable in one go. */}
        {await WorkbookCard({ userId: session.user.id })}
        {await AssessmentsCard({ userId: session.user.id })}
        {journey ? (
          <section data-tour="prog-journey" className="card" data-journey style={{ padding: 14, display: "grid", gap: 10 }}>
            <h2 className="label">{t("journey.heading")}</h2>
            <Stepper label={t("journey.label")} steps={journey.map((st) => ({ label: journeyLabel(st.key), state: st.state, hint: journeyHint(st) }))} />
          </section>
        ) : null}
        {tasks ? (
          <section data-tour="prog-tasks" className="card" data-mel-tasks style={{ padding: 14, display: "grid", gap: 8 }}>
            <h2 className="label">{tm("tasks.heading")}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
              {tasks.map((k) => {
                const tt = k.key === "consent" ? tme : tm;
                return (
                  <li key={k.key} data-task={k.key} data-state={k.state} lang={k.key === "consent" ? "en" : undefined} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                      <span style={{ fontWeight: 500, fontSize: 13 }}>{tt(`tasks.${k.key}`)}</span>
                      <span className="chip">{tt(`tasks.state.${k.state}`)}</span>
                    </span>
                    {/* A plain link: the pages it opens are dynamic and audited, so no prefetch. */}
                    {k.action ? (
                      <a href={k.href} className="btn btn-sm">
                        {tt(`tasks.action.${k.action}`)}
                      </a>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {enrolments.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("noEnrolments")}</p> : null}
        {enrolments.map((e) => (
          <section data-tour="prog-enrolment" key={e.enrolmentId} className="card" data-enrolment-id={e.enrolmentId} style={{ padding: 14, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
              <h2 style={{ fontWeight: 500, fontSize: 15 }}>
                {e.programmeName} · {e.cohortLabel}
              </h2>
              <span className="chip" data-status={e.status}>
                {t(`enrolmentStatus.${e.status}`)}
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
              {stat(t("stats.held"), e.sessions.held)}
              {stat(t("stats.attended"), e.attended)}
              {stat(t("stats.absent"), e.absent)}
              {stat(t("stats.excused"), e.excused)}
              {stat(t("stats.unmarked"), e.unmarked)}
              {stat(t("stats.minutes"), e.minutesAttended)}
              {stat(t("stats.upcoming"), e.sessions.scheduled)}
              {stat(t("stats.cancelled"), e.sessions.cancelled)}
            </div>
            {e.phases.length ? (
              <div style={{ display: "grid", gap: 4 }}>
                <h3 className="label">{t("phases")}</h3>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
                  {e.phases.map((p) => (
                    <li key={p.phaseId} data-phase-id={p.phaseId} style={{ fontSize: 13, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                      <span>{p.label}</span>
                      <span className="chip" data-status={p.status}>
                        {t(`phaseStatus.${p.status}`)}
                      </span>
                      {p.completedOn ? <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("completedOn", { date: day(p.completedOn) })}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {completionBlock(e)}
          </section>
        ))}

        {/* English whatever the page's language (AP-K), the upload form's words too. */}
        <section data-tour="prog-consent" className="card" data-consent={consent.state} lang="en" style={{ padding: 14, display: "grid", gap: 8 }}>
          <h2 className="label">{te("consent.title")}</h2>
          <p style={{ fontSize: 13 }}>{te(`consent.${consent.state}`)}</p>
          {consent.state === "rejected" && consent.reviewNote ? <p style={{ fontSize: 13 }}>{te("consent.reason", { note: consent.reviewNote })}</p> : null}
          {original?.deletedAt ? (
            // /api/documents answers 410 for it, so no link; the status above is what the retention policy kept.
            <p style={{ fontSize: 13 }} data-original-deleted>
              {te("consent.originalDeleted", {
                date: original.deletedAt.toLocaleDateString(INTL_LOCALE.en, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }),
              })}
            </p>
          ) : consent.fileId ? (
            // A plain link, not <Link>: prefetching would "view" (and audit) the file.
            <a href={`/api/documents/${consent.fileId}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13 }}>
              {te("consent.view")}
            </a>
          ) : consent.source === "digital" ? (
            // A digital consent has no file: her own record is read on its page (also audited, so also not prefetched).
            <a href="/programmes/consent" style={{ fontSize: 13 }} data-digital-record>
              {CONSENT_CHROME.viewRecord.en} / {CONSENT_CHROME.viewRecord.hi}
            </a>
          ) : null}
          {/* storeConsent files only for a programme she is enrolled in (SEC-4): without an ASCEND enrolment the post would be a 404. */}
          {(consent.state === "none" || consent.state === "rejected") && enrolments.some((e) => e.programmeId === ASCEND_PROGRAMME_ID) ? (
            <div style={{ display: "grid", gap: 6 }}>
              <a href="/programmes/consent" className="btn" data-digital-consent style={{ justifySelf: "start" }}>
                {CONSENT_CHROME.fillOnline.en} / {CONSENT_CHROME.fillOnline.hi}
              </a>
              <h3 style={{ fontWeight: 500, fontSize: 13 }}>{te("consent.uploadTitle")}</h3>
              <p style={{ fontSize: 12, color: "var(--ink-3)" }}>{te("consent.uploadHelp")}</p>
              <NextIntlClientProvider locale="en" messages={{ programmes: { client: { consent: consentForm } } }}>
                <ConsentUpload participantId={me.id} programmeId={ASCEND_PROGRAMME_ID} />
              </NextIntlClientProvider>
            </div>
          ) : null}
        </section>

        {sessions.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("sessions.none")}</p> : null}
        {upcoming.length ? (
          <section style={{ display: "grid", gap: 6 }} data-tour="prog-sessions">
            <h2 className="label">{t("sessions.upcoming")}</h2>
            {sessionList(upcoming, false)}
          </section>
        ) : null}
        {earlier.length ? (
          <section style={{ display: "grid", gap: 6 }} data-tour="prog-sessions">
            <h2 className="label">{t("sessions.earlier")}</h2>
            {sessionList(earlier, true)}
          </section>
        ) : null}
      </div>
    </div>
  );
}
