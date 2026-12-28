// /attendance/[rttSessionId] — teachers' attendance at one RTT session.
//
// The roster is the active teachers the session's RTT subject is taught to
// (the whole programme, a district or a zone -- lib/rtt/scope.ts), plus anyone
// already marked here; lib/rtt/attendance.ts. Each teacher is marked present,
// late, absent or excused, and each mark says who took it and when. "Mark all
// present" saves the choices made and marks everyone left unmarked present. A
// cohort's webinar adds the minutes each one attended (FLOW-7).
//
// GML administrators record and correct it here (spec 172, AP-D; the action
// checks again, ./actions.ts); a refused save comes back as typed, with the
// reason (./sheet-form.tsx). A trainer or an assistant staffed on the session
// reads the same sheet, with no form: each row's mark, minutes and who took it.
// One column at phone width: a teacher's name, then her four choices (or her
// mark), which wrap under it.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireAttendanceViewer } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { MARKING_ORDER, markingSession, PROGRAMME_TIME_ZONE, sessionRoster } from "@/lib/rtt/attendance";
import { placeLabel } from "@/lib/rtt/scope";
import type { AttendanceStatus } from "@/lib/rtt/progress";
import type { VisibleParticipant } from "@/lib/programmes/visibility";
import { cohortRoster, cohortSession, maxMinutes, REASON_LIMIT, takesMinutes } from "@/lib/training/attendance";
import { SheetForm, SheetInput } from "./sheet-form";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rtt");
  return { title: t("marking.metaTitle") };
}

/** rtt_sessions.type values with a label under rtt.sessionType. */
const SESSION_TYPES = new Set(["synchronous", "asynchronous", "webinar", "quiz", "in_person"]);

/** A chosen status's colour, as the other RTT pages show it. */
const CHOSEN: Record<string, { bg: string; ink: string }> = {
  present: { bg: "var(--lichen-soft)", ink: "var(--lichen)" },
  late: { bg: "var(--saffron-soft)", ink: "var(--amber-text)" },
  absent: { bg: "var(--rust-soft)", ink: "var(--rust)" },
  excused: { bg: "var(--paper-2)", ink: "var(--ink-2)" },
};

export default async function AttendanceSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ rttSessionId: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  // A malformed id is a session that does not exist, not a Postgres 500.
  const id = uuidOrNotFound((await params).rttSessionId);
  const { canEdit, viewer, session: actor } = await requireAttendanceViewer(id);
  // Nobody is on her own roster, an admin included (no self-marking; ./actions.ts refuses it too).
  const except = actor.user.id;
  const sp = await searchParams;
  const t = await getTranslations("rtt");
  const tt = await getTranslations("training");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];

  // An RTT session, whose subject's place decides the roster, or a cohort's,
  // whose open enrolments do (spec 172, AS-07; lib/training/attendance.ts).
  const rtt = await markingSession(db, id);
  const cohort = rtt ? null : await cohortSession(db, id);
  const session = rtt ?? cohort;
  if (!session) notFound();
  type Row = { key: string; who: VisibleParticipant; status: AttendanceStatus | null; markedAt: Date | null; markedBy: string | null; onRoster: boolean; minutes: number | null };
  const roster: Row[] = rtt
    ? (await sessionRoster(db, rtt, viewer, except)).map((r) => ({ ...r, key: r.teacherId, minutes: null }))
    : (await cohortRoster(db, cohort!, viewer, except)).map((r) => ({ ...r, key: r.enrolmentId }));

  const tally = { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 };
  for (const r of roster) tally[r.status ?? "unmarked"] += 1;
  const saved = sp.saved !== undefined && /^\d+$/.test(sp.saved) ? Number(sp.saved) : null;
  const when = (d: Date) =>
    new Date(d).toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  // Whatever of where she works, her designation and her training language she may be shown (lib/programmes/visibility.ts).
  const about = (w: VisibleParticipant) =>
    [w.institution, w.place, w.designation, w.trainingLanguage && t("marking.trainingLanguage", { language: t(`marking.language.${w.trainingLanguage}`) })]
      .filter(Boolean)
      .join(" · ");
  const person = (w: VisibleParticipant) => (
    <>
      <span style={{ fontWeight: 500, fontSize: 13 }}>{w.name?.en}</span>
      {w.name?.hi ? <span style={{ fontFamily: "var(--deva)", color: "var(--ink-3)", marginLeft: 8, fontSize: 12 }}>{w.name.hi}</span> : null}
      {about(w) || w.consent ? (
        <span style={{ display: "block", fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
          {about(w)}
          {w.consent ? <span className="chip" style={{ marginLeft: about(w) ? 6 : 0 }}>{t(`marking.consent.${w.consent}`)}</span> : null}
        </span>
      ) : null}
    </>
  );
  const stamp = (r: Row) => (
    <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
      {r.status && r.markedAt ? t("marking.markedBy", { name: r.markedBy ?? t("marking.someone"), when: when(r.markedAt) }) : t("marking.notMarked")}
      {r.onRoster ? null : <span className="chip" style={{ marginLeft: 6 }}>{t("marking.offRoster")}</span>}
    </div>
  );

  // The roster: radios for an admin, each row's mark for a reader.
  const card = (
    <section data-tour="attendance-roster" className="card card-hi">
      <div style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
        <h2 style={{ fontWeight: 600, fontSize: 13, margin: 0 }}>{t(cohort ? "marking.rosterTitleCohort" : "marking.rosterTitle", { count: roster.length })}</h2>
        <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
          {cohort
            ? t("marking.rosterIntroCohort", { cohort: cohort.cohortLabel })
            : rtt!.place
              ? t("marking.rosterIntroPlace", { place: placeLabel(rtt!.place) })
              : t("marking.rosterIntroWhole")}
        </div>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {roster.map((r, i) => (
          <li
            key={r.key}
            {...(rtt ? { "data-teacher-id": r.key } : { "data-enrolment-id": r.key })}
            style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none" }}
          >
            {canEdit ? (
              // The legend names the teacher for each of her four
              // choices; it has to be the fieldset's first child.
              <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "grid", gap: 6 }}>
                <legend style={{ padding: 0 }}>{person(r.who)}</legend>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {MARKING_ORDER.map((status) => {
                    const chosen = r.status === status;
                    return (
                      <label
                        key={status}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          padding: "5px 9px",
                          minHeight: 32,
                          borderRadius: 999,
                          border: "1px solid var(--line-2)",
                          background: chosen ? CHOSEN[status]!.bg : "var(--card-hi)",
                          color: chosen ? CHOSEN[status]!.ink : "var(--ink-2)",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        <SheetInput type="radio" name={`status:${r.key}`} value={status} defaultChecked={chosen} />
                        {t(`attendance.${status}`)}
                      </label>
                    );
                  })}
                </div>
                {cohort && takesMinutes(cohort) ? (
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--ink-2)" }}>
                    {t("marking.minutes")}
                    <span style={{ color: "var(--ink-3)" }}>{t("marking.minutesHint")}</span>
                    <SheetInput
                      type="number"
                      name={`minutes:${r.key}`}
                      inputMode="numeric"
                      min={0}
                      max={maxMinutes(cohort)}
                      step={1}
                      defaultValue={r.minutes ?? ""}
                      style={{ width: 84, minHeight: 32, padding: "5px 9px", border: "1px solid var(--line-2)", borderRadius: 8, background: "var(--card-hi)", fontSize: 12 }}
                    />
                  </label>
                ) : null}
                {cohort?.ascend && r.status ? (
                  <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--ink-2)", maxWidth: 420 }}>
                    {tt("correction.label")}
                    <SheetInput
                      type="text"
                      name={`reason:${r.key}`}
                      maxLength={REASON_LIMIT}
                      autoComplete="off"
                      style={{ minHeight: 44, padding: "8px 10px", border: "1px solid var(--line-2)", borderRadius: 8, background: "var(--card-hi)", fontSize: 13 }}
                    />
                  </label>
                ) : null}
                {stamp(r)}
              </fieldset>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                <div>{person(r.who)}</div>
                {r.status ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", fontSize: 12, color: "var(--ink-2)" }}>
                    <span className="chip" style={{ background: CHOSEN[r.status]!.bg, color: CHOSEN[r.status]!.ink }}>
                      {t(`attendance.${r.status}`)}
                    </span>
                    {r.minutes !== null ? <span>{t("common.minutes", { minutes: r.minutes })}</span> : null}
                  </div>
                ) : null}
                {stamp(r)}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div>
      <div className="page-header">
        {/* /attendance lists RTT sessions only; an admin reaches a cohort's from the sessions table. */}
        <Link href={!canEdit ? "/training" : rtt ? "/attendance" : "/admin/data/rtt-sessions"} className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>
          {t("marking.back")}
        </Link>
        <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-3)" }}>
          {rtt ? rtt.subjectName : `${cohort!.programmeName} · ${cohort!.cohortLabel}`}
        </div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{session.title}</h1>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4, display: "flex", flexWrap: "wrap", gap: 6 }}>
          <span className="mono">{session.scheduledAt ? when(session.scheduledAt) : t("common.unscheduled")}</span>
          {session.type ? (
            <span>· {SESSION_TYPES.has(session.type) ? t(`sessionType.${session.type}`) : session.type}</span>
          ) : null}
          {session.durationMin ? <span>· {t("common.minutes", { minutes: session.durationMin })}</span> : null}
          {rtt ? <span>· {rtt.place ? t("subject.onlyIn", { place: placeLabel(rtt.place) }) : t("placePicker.whole")}</span> : null}
        </div>
      </div>

      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {canEdit ? null : (
          <p role="note" style={{ margin: 0, fontSize: 12, color: "var(--ink-2)" }}>
            {t("marking.readOnly")}
          </p>
        )}
        {saved !== null ? (
          <p
            role="status"
            style={{ margin: 0, padding: "8px 12px", background: "var(--lichen-soft)", color: "var(--lichen)", borderRadius: "var(--r-2)", fontSize: 12 }}
          >
            {t("marking.saved", { count: saved })}
          </p>
        ) : null}

        {canEdit && cohort?.ascend ? (
          <p role="note" style={{ margin: 0, fontSize: 12, color: "var(--ink-2)" }}>
            {tt("correction.note")}
          </p>
        ) : null}

        <p style={{ margin: 0, fontSize: 12, color: "var(--ink-2)" }} data-testid="attendance-tally">
          {t("marking.tally", tally)}
        </p>

        {session.status === "cancelled" ? (
          <p role="status" style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("marking.cancelled")}</p>
        ) : roster.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t(rtt ? "marking.noTeachers" : "marking.noEnrolments")}</p>
        ) : canEdit ? (
          <SheetForm style={{ display: "grid", gap: 12 }}>
            <input type="hidden" name="rttSessionId" value={session.id} />
            {card}
            <div data-tour="attendance-save" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <SubmitButton name="intent" value="save" className="btn btn-primary">
                {t("marking.save")}
              </SubmitButton>
              <SubmitButton name="intent" value="all_present" className="btn">
                {t("marking.allPresent")}
              </SubmitButton>
              <span style={{ fontSize: 11, color: "var(--ink-3)", flex: "1 1 200px" }}>{t("marking.allPresentHint")}</span>
            </div>
          </SheetForm>
        ) : (
          card
        )}
      </div>
    </div>
  );
}
