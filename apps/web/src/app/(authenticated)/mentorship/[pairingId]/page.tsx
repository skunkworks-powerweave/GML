// /mentorship/[pairingId] — pairing detail: concept note + meetings + feedback lifecycle.
//
// Spec 118 (Workflow Run 9 — frontend parity Tier C) wired the action buttons:
//   - "Log meeting"   → native form POSTs to logMeetingAction (actions.ts).
//   - "WhatsApp"      → external link to wa.me/<phone>?text=<msg>.
//   - "Message"       → /inbox link (internal messaging deferred; see
//                       specs/118-.../research.md design deviations).
//   - Q1-Q4 strip     → links to /forms/<kind>-<audience>-1?pairingId=&quarter=.
//   - Commitments     → persisted on mentor_pairings.commitments. This used
//                       to render a hardcoded array of four placeholder
//                       strings, identical for every pairing, with a toggle
//                       that wrote an audit row and changed nothing.
//   - "Complete"      → completePairingAction (super_admin + programme_admin).
//   - Videos          → "Attach recording" on each past meeting, and the
//                       Quarterly videos card, link /uploads bound to that
//                       meeting, or to this pairing and the quarter (F50).
//                       Each meeting lists every recording stored for it.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { actorFrom, assertCanAccessPairing, pairingClosed } from "@/lib/authz";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { and, asc, eq, desc, inArray, sql } from "drizzle-orm";
import { db } from "@gml/db";
import {
  mentors,
  teachers,
  mentorMeetings,
  feedbackForms,
  feedbackResponses,
  users,
  videoSubmissions,
  files,
} from "@gml/db/schema";
import { uploadHref } from "@/app/(authenticated)/uploads/context";
import { auth } from "@/auth";
import { hasAnyRole } from "@gml/shared/auth/roles";
import { getDeviceType } from "@/lib/device";
import { lookupOwn } from "@/lib/lookup";
import { parsePage } from "@/lib/observation/list";
import { QUARTER_TO_KIND, quarterlyVersionByKind } from "@/lib/forms/quarterly";
import { loadEnabledNotificationKinds } from "@/lib/notification-kinds";
import { countedMeeting } from "@/lib/mentor-meetings";
import { MobileDetailFrame } from "@/components/shells";
import {
  logMeetingAction,
  cancelMeetingAction,
  setMeetingOutcomeAction,
  completePairingAction,
  toggleCommitmentAction,
  addCommitmentAction,
} from "./actions";
import { IST } from "@/lib/ist";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("mentorship");
  return { title: t("pairing.metaTitle") };
}

const QUARTERS = ["baseline", "progress_1", "progress_2", "final"] as const;

/** A meeting's month, as keys under mentorship.pairing.meetings.month ("JAN" in English). */
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

/**
 * EVERY ?error= actions.ts CAN REDIRECT WITH, and its message key under
 * mentorship.pairing.errors. Read with lookupOwn: a code that is the name of
 * something every object inherits is an unknown code.
 */
const PAIRING_ERRORS: Record<string, string> = {
  invalid_meeting: "invalidMeeting",
  invalid_meeting_time: "invalidMeetingTime",
  invalid_pairing: "invalidPairing",
  pairing_not_found: "pairingNotFound",
  invalid_commitment: "invalidCommitment",
  empty_commitment: "emptyCommitment",
  // The rule the action applies: 50 OPEN commitments (done ones do not
  // count), within a record of at most 500.
  commitments_full: "commitmentsFull",
  meetings_mentor_only: "meetingsMentorOnly",
  invalid_duration: "invalidDuration",
  meeting_not_found: "meetingNotFound",
  meeting_has_recording: "meetingHasRecording",
  pairing_closed: "pairingClosed",
};

/** A meeting still to come is cancelled, not removed, and has nothing to record yet. */
function isUpcoming(scheduledAt: Date): boolean {
  return scheduledAt.getTime() > Date.now();
}

// THE FORM SLUG IS RESOLVED FROM THE DATABASE, NOT ASSEMBLED FROM CONSTANTS.
//
// What stood here was `DEFAULT_AUDIENCE = "mentor"` and `FORM_VERSION = "1"`,
// and both were wrong in a way that silently broke the quarter strip:
//
//   VERSION   progress_2 is seeded at version "2" for BOTH audiences, so the
//             Q3 link pointed at a slug matching no feedback_forms row and
//             rendered the "Form not found" shell. Q3 has never been openable
//             from this page.
//
//   AUDIENCE  Hardcoding "mentor" assumed a mentor-first surface, but this page
//             is reachable by the MENTEE -- assertCanAccessPairing admits the
//             teacher on the pairing, by design, and the mentee's own contact
//             card is rendered on it. A teacher clicking any quarter was sent
//             to a mentor-audience form, where the runner's audience check
//             bounced them to /forbidden. Their own quarterly form is the
//             mentee-audience one.
//
// A lookup also means the next version bump does not silently break this page
// again, which a corrected constant would not have prevented.

/** Meetings a page on the pairing record, newest first. */
const MEETINGS_PAGE_SIZE = 20;

export default async function PairingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ pairingId: string }>;
  searchParams?: Promise<{ logMeeting?: string; error?: string; confirmCancel?: string; meetings?: string }>;
}) {
  const { pairingId } = await params;
  const sp = (await searchParams) ?? {};
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const canComplete = hasAnyRole(session.user.role, ["programme_admin", "super_admin"]);
  const showLogMeetingForm = sp.logMeeting === "1";
  const t = await getTranslations("mentorship");
  const tAction = await getTranslations("action");
  const intl = INTL_LOCALE[normalizeLocale(await getLocale())];

  // All the ?error= codes were silent: the actions bounced back here on
  // failure and the page rendered nothing, so a rejected "Log meeting" or "Add
  // commitment" looked exactly like a successful one that had not appeared
  // yet. Unknown codes fall through to a generic sentence rather than
  // rendering the raw code (PAIRING_ERRORS above).
  const pairingError = sp.error
    ? t(`pairing.errors.${lookupOwn(PAIRING_ERRORS, sp.error) ?? "unknown"}`)
    : null;

  // OWNERSHIP GATE. auth() above only established that SOMEONE is signed in.
  // The page then loaded the pairing by id and rendered the mentee teacher's
  // row -- including their phone number, straight into a wa.me deep link -- so
  // any authenticated user could read any mentee's contact details from a
  // guessed UUID.
  const pairingActor = actorFrom(session);
  if (!pairingActor) redirect("/login");
  const pairing = await assertCanAccessPairing(pairingActor, pairingId);

  // Which audience's forms does THIS viewer answer? A mentor answers the
  // mentor-audience form about their mentee; the mentee answers the
  // mentee-audience one. Admins preview the mentor side -- a real preview now:
  // their links carry no pairingId, because a submission with one was filed
  // as this pairing's feedback.
  const formAudience = session.user.role === "teacher" ? "mentee" : "mentor";
  const viewerIsAdmin = hasAnyRole(session.user.role, ["programme_admin", "super_admin"]);

  // Active QUARTERLY form versions for that audience, keyed by kind.
  //
  // This was `new Map(activeForms.map(f => [f.kind, f.version]))` over rows
  // with no ORDER BY, and the School visit checklist and Endline survey share
  // a kind with a quarter's form (they differ only by schema.purpose), so the
  // last row Postgres returned won: the mentor's Q1 opened the school-visit
  // checklist. lib/forms/quarterly.ts skips forms with a purpose and picks the
  // highest version, whatever the row order.
  const activeForms = await db
    .select({
      kind: feedbackForms.kind,
      version: feedbackForms.version,
      purpose: sql<string | null>`${feedbackForms.schema}->>'purpose'`,
    })
    .from(feedbackForms)
    .where(and(eq(feedbackForms.audience, formAudience), eq(feedbackForms.active, true)));
  const versionByKind = quarterlyVersionByKind(activeForms);
  const [mentor] = await db.select().from(mentors).where(eq(mentors.id, pairing.mentorId)).limit(1);
  const [teacher] = await db.select().from(teachers).where(eq(teachers.id, pairing.teacherId)).limit(1);

  // assertCanAccessPairing returns the pairing row, so the commitments come
  // along with the ownership check rather than costing a second query.
  const commitments = Array.isArray(pairing.commitments) ? pairing.commitments : [];

  // THE OTHER PERSON ON THE PAIRING, from where the viewer stands. This was
  // always the mentee, so a teacher opening her own pairing got a WhatsApp
  // chat with her own number greeting herself, and no way to reach her
  // mentor. The mentor's number is her user profile's (mentors has none).
  // Phone may be NULL.
  const viewerIsMentee = session.user.role === "teacher";
  const [mentorUser] =
    viewerIsMentee && mentor?.userId
      ? await db.select({ phone: users.phone }).from(users).where(eq(users.id, mentor.userId)).limit(1)
      : [];
  const contactPhone = viewerIsMentee ? (mentorUser?.phone ?? null) : (teacher?.phone ?? null);
  const contactName = viewerIsMentee
    ? (mentor?.name ?? t("pairing.contactMentor"))
    : (teacher?.fullName ?? t("pairing.contactMentee"));
  // The greeting the chat opens with, in the sender's language.
  const waText = t("pairing.whatsappText", { name: contactName });
  const waHref =
    contactPhone && contactPhone.replace(/[^0-9]/g, "").length >= 10
      ? `https://wa.me/${contactPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(waText)}`
      : null;
  // The mentee does not log meetings: "Mentor logs every contact", and a
  // mistaken entry by her could not be removed by anyone.
  // A completed or ended pairing is a closed record: nothing is logged,
  // added or ticked on it (the actions refuse too; lib/authz pairingClosed).
  const closed = pairingClosed(pairing);
  const canLogMeeting = !viewerIsMentee && !closed;

  // WHETHER A CANCELLATION REACHES ANYONE. cancelMeetingAction always writes
  // the meeting.cancelled notice, but /inbox and the bell show only the kinds
  // switched on in /admin/system-settings. The confirmation promised "will be
  // told" regardless, and a mentee can travel to a meeting her mentor thinks
  // she knows is off. `null` is "settings unreadable", which shows every kind
  // (lib/notification-kinds.ts), so the promise holds then too. Read only when
  // a confirmation is on screen.
  const cancelIsShown = sp.confirmCancel
    ? await loadEnabledNotificationKinds().then((kinds) => kinds === null || kinds.includes("meeting.cancelled"))
    : true;

  // PAGED (?meetings=<page>), newest first. This was the newest 20 and no
  // more: with weekly contact every meeting past the 20th dropped off the page
  // with its recording controls, and the chip counted only the 20.
  //
  // Two totals: the pager walks every row listed, while the headline and the
  // chip count only the meetings that count (a cancelled or a missed one is
  // listed and not counted), as the list page does from meetings_count.
  const [{ listed: meetingsListed, n: meetingTotal }] = await db
    .select({ listed: sql<number>`count(*)::int`, n: sql<number>`(count(*) FILTER (WHERE ${countedMeeting}))::int` })
    .from(mentorMeetings)
    .where(eq(mentorMeetings.pairingId, pairingId));
  const meetingPages = Math.max(1, Math.ceil(meetingsListed / MEETINGS_PAGE_SIZE));
  const meetingPage = Math.min(parsePage(sp.meetings), meetingPages);
  const meetings = await db
    .select()
    .from(mentorMeetings)
    .where(eq(mentorMeetings.pairingId, pairingId))
    .orderBy(desc(mentorMeetings.scheduledAt), desc(mentorMeetings.id))
    .limit(MEETINGS_PAGE_SIZE)
    .offset((meetingPage - 1) * MEETINGS_PAGE_SIZE);
  const meetingsHref = (page: number) => `/mentorship/${pairingId}${page > 1 ? `?meetings=${page}` : ""}`;

  // EVERY RECORDING OF EACH MEETING, not only recording_video_id. A meeting
  // can have several: a long one sent over WhatsApp arrives in parts (a video
  // message stops at 16 MB), and a first upload can be the wrong file or fail
  // to transcode. recording_video_id holds the first, and while the page read
  // only that column every later recording was accepted -- its sender told it
  // would be on the meeting -- and then shown nowhere. A 'mentor_meeting'
  // submission names its meeting; as for the quarterly videos below, only one
  // whose bytes have arrived is listed.
  const meetingIds = meetings.map((m) => m.id);
  const recordingRows =
    meetingIds.length === 0
      ? []
      : await db
          .select({ id: videoSubmissions.id, meetingId: videoSubmissions.contextId, status: videoSubmissions.status })
          .from(videoSubmissions)
          .innerJoin(files, eq(files.id, videoSubmissions.fileId))
          .where(
            and(
              eq(videoSubmissions.contextType, "mentor_meeting"),
              inArray(videoSubmissions.contextId, meetingIds),
              eq(files.status, "stored"),
            ),
          )
          .orderBy(asc(videoSubmissions.createdAt));
  const recordingsOf = (m: { id: string; recordingVideoId: string | null }): Array<{ id: string; status: string | null }> => {
    const own = recordingRows.filter((r) => r.meetingId === m.id);
    // A recording linked on the meeting row but not found above is still shown.
    return m.recordingVideoId && !own.some((r) => r.id === m.recordingVideoId)
      ? [{ id: m.recordingVideoId, status: null }, ...own]
      : own;
  };

  // THE MENTEE'S QUARTERLY VIDEOS. The Mentorship surface is meeting
  // recordings plus these, and the page showed neither: nothing could attach a
  // quarterly video to a pairing (F50). A 'mentee_quarterly' submission names
  // this pairing and its quarter (1 or 4). Only one whose bytes have arrived is
  // a video; a reservation still uploading, or one given up on, is not listed.
  const quarterlyVideos = await db
    .select({
      id: videoSubmissions.id,
      quarter: videoSubmissions.contextQuarter,
      status: videoSubmissions.status,
      createdAt: videoSubmissions.createdAt,
    })
    .from(videoSubmissions)
    .innerJoin(files, eq(files.id, videoSubmissions.fileId))
    .where(
      and(
        eq(videoSubmissions.contextType, "mentee_quarterly"),
        eq(videoSubmissions.contextId, pairingId),
        eq(files.status, "stored"),
      ),
    )
    .orderBy(desc(videoSubmissions.createdAt))
    .limit(20);

  const feedback = await db.select().from(feedbackResponses).where(eq(feedbackResponses.pairingId, pairingId));

  // The quarterly forms THIS viewer has already sent for the pairing. Only the
  // mentor's form closes a quarter, so a mentee who has sent hers waits for
  // the mentor -- and her card should say "submitted", not ask again.
  const answeredByViewer = new Set(
    (
      await db
        .select({ kind: feedbackForms.kind, purpose: sql<string | null>`${feedbackForms.schema}->>'purpose'` })
        .from(feedbackResponses)
        .innerJoin(feedbackForms, eq(feedbackForms.id, feedbackResponses.formId))
        .where(and(eq(feedbackResponses.pairingId, pairingId), eq(feedbackResponses.respondentUserId, session.user.id)))
    )
      .filter((r) => !r.purpose)
      .map((r) => r.kind as string),
  );
  const feedbackByKind = new Set(
    feedback.map((f) => {
      // We have form_id but not kind here; query+join would be cleaner, but
      // for display we just count which kinds are present via form_id table.
      // Until spec 056 wires feedback lifecycle, show count only.
      return f.formId;
    }),
  );

  const currentQuarter = pairing.currentQuarter ?? 1;
  const feedbackPct = Math.min(100, Math.round((feedbackByKind.size / 8) * 100));

  // Spec 137 — device-aware adoption of MobileDetailFrame. On mobile the
  // existing two-column desktop JSX is wrapped in the thin-header + back-arrow
  // chrome the JSX prototype defines; on desktop the page renders unchanged.
  // Data-fetching, audit, and role-gate logic above stay untouched.
  const device = await getDeviceType();
  const mobileTitle = `${mentor?.name ?? "—"} ↔ ${teacher?.fullName ?? "—"}`;

  const body = (
    <div>
      {/* Rendered inside the shared `body`, so it reaches the mobile frame and
          the desktop layout alike -- a banner added to only one of them would
          be invisible on exactly the device most meetings are logged from. */}
      {pairingError ? (
        <div
          role="alert"
          data-testid="pairing-error"
          style={{
            background: "var(--rust-soft)",
            color: "var(--rust)",
            border: "1px solid var(--rust)",
            borderRadius: "var(--r-2)",
            padding: 12,
            fontSize: 13,
            margin: "0 0 12px",
          }}
        >
          {pairingError}
        </div>
      ) : null}
      <div className="page-header">
        <Link href="/mentorship" className="btn btn-sm btn-ghost" style={{ marginBottom: 6, display: "inline-flex" }}>
          {t("pairing.backToAll")}
        </Link>
        {/* The row wraps, so a phone puts the buttons under the name. The name
            breaks lines at 240 px and shrinks, so on a desktop a long name
            wraps inside it and the buttons stay beside it. */}
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 16 }}>
          <div style={{ flex: "1 1 240px", minWidth: 0 }}>
            <div className="label">{t("pairing.eyebrow")}</div>
            <h1 style={{ fontFamily: "var(--serif)", fontSize: 28, marginTop: 4, lineHeight: 1.15 }}>
              {mentor?.name ?? "—"}{" "}
              <span style={{ color: "var(--ink-3)", fontWeight: 400 }}>↔</span>{" "}
              {teacher?.fullName ?? "—"}
              {teacher?.hindiName ? (
                <span style={{ fontFamily: "var(--deva)", color: "var(--ink-3)", marginLeft: 10, fontSize: 18 }}>
                  {teacher.hindiName}
                </span>
              ) : null}
            </h1>
            <p style={{ color: "var(--ink-3)", marginTop: 4, fontSize: 13 }}>
              <span className="chip chip-ink" style={{ marginRight: 8 }}>{t("pairingStatus", { status: pairing.status })}</span>
              {t("pairing.headline", {
                quarter: currentQuarter,
                date: new Date(pairing.startedAt).toLocaleDateString(intl, {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                }),
                count: meetingTotal,
              })}
            </p>
          </div>

          {/* Action buttons (spec 118) — Message / WhatsApp / Log meeting / Complete */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {/* No "Message" button: it linked /inbox?to=<id>, and the inbox is a
                notification feed that reads no `to` and has no messaging. It
                landed everyone on an empty feed. WhatsApp is the channel. */}
            {waHref ? (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
                aria-label={t("pairing.whatsappAria")}
              >
                WhatsApp
              </a>
            ) : (
              <span
                className="btn btn-sm"
                style={{ opacity: 0.45, cursor: "not-allowed" }}
                title={t("pairing.noPhone", { who: viewerIsMentee ? "mentor" : "mentee" })}
                aria-disabled="true"
              >
                WhatsApp
              </span>
            )}
            {canLogMeeting ? (
              <Link
                data-tour="pairing-log"
                href={`/mentorship/${pairingId}?logMeeting=1`}
                className="btn btn-sm btn-primary"
                aria-label={t("pairing.logMeetingAria")}
              >
                {t("pairing.logMeeting")}
              </Link>
            ) : null}
            {canComplete && pairing.status !== "complete" ? (
              <form data-tour="pairing-complete" action={completePairingAction}>
                <input type="hidden" name="pairingId" value={pairingId} />
                <SubmitButton
                  action="pairingComplete"
                  className="btn btn-sm"
                  pendingLabel={tAction("saving")}
                  aria-label={t("pairing.completeAria")}
                  style={{ background: "var(--lichen)", color: "white", borderColor: "var(--lichen)" }}
                >
                  {t("pairing.complete")}
                </SubmitButton>
              </form>
            ) : null}
          </div>
        </div>

        {/* Inline "Log meeting" form — shown when ?logMeeting=1 */}
        {showLogMeetingForm && canLogMeeting ? (
          <form
            action={logMeetingAction}
            className="card"
            style={{ padding: 14, marginTop: 12, background: "var(--paper-2)", display: "grid", gap: 10 }}
          >
            <input type="hidden" name="pairingId" value={pairingId} />
            {/* "When" stacks above "Duration" below 640 px: beside a 120 px
                column the date-and-time picker was ~75 px wide on a phone. */}
            <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-[minmax(0,1fr)_120px]">
              <label style={{ fontSize: 12 }}>
                <div className="label" style={{ marginBottom: 4 }}>{t("pairing.meetingForm.when")}</div>
                <input
                  type="datetime-local"
                  name="scheduledAt"
                  required
                  style={{
                    width: "100%",
                    padding: "6px 8px",
                    border: "1px solid var(--line)",
                    borderRadius: 4,
                  }}
                />
              </label>
              <label style={{ fontSize: 12 }}>
                <div className="label" style={{ marginBottom: 4 }}>{t("pairing.meetingForm.duration")}</div>
                <input
                  type="number"
                  name="durationMin"
                  min={1}
                  max={600}
                  step={1}
                  inputMode="numeric"
                  placeholder="42"
                  style={{
                    width: "100%",
                    padding: "6px 8px",
                    border: "1px solid var(--line)",
                    borderRadius: 4,
                  }}
                />
              </label>
              <label style={{ fontSize: 12 }}>
                <div className="label" style={{ marginBottom: 4 }}>{t("pairing.meetingForm.mode")}</div>
                <select name="mode" defaultValue="" style={{ width: "100%", padding: "6px 8px", border: "1px solid var(--line)", borderRadius: 4 }}>
                  <option value="">{t("pairing.meetingForm.modeUnset")}</option>
                  <option value="in_person">{t("pairing.meetings.mode.in_person")}</option>
                  <option value="phone">{t("pairing.meetings.mode.phone")}</option>
                  <option value="video">{t("pairing.meetings.mode.video")}</option>
                </select>
              </label>
            </div>
            <label style={{ fontSize: 12 }}>
              <div className="label" style={{ marginBottom: 4 }}>{t("pairing.meetingForm.notes")}</div>
              <textarea
                name="notes"
                rows={3}
                placeholder={t("pairing.meetingForm.notesPlaceholder")}
                style={{
                  width: "100%",
                  padding: "6px 8px",
                  border: "1px solid var(--line)",
                  borderRadius: 4,
                  resize: "vertical",
                }}
              />
            </label>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <Link href={`/mentorship/${pairingId}`} className="btn btn-sm btn-ghost">
                {tAction("cancel")}
              </Link>
              <SubmitButton className="btn btn-sm btn-primary" pendingLabel={tAction("saving")}>
                {t("pairing.meetingForm.save")}
              </SubmitButton>
            </div>
          </form>
        ) : null}

        {/* Quarterly progress strip. One quarter per row on a phone, two from
            640 px, four from 768 px. It was an inline repeat(4, 1fr), which
            holds at every width: ~80 px cards, with Q3 and Q4 -- and the
            "Fill progress form" link -- off the right edge of a phone. */}
        <div
          data-testid="quarter-strip"
          className="grid grid-cols-1 gap-[10px] sm:grid-cols-2 md:grid-cols-4"
          style={{ marginTop: 18 }}
        >
          {QUARTERS.map((q, i) => {
            const qNum = i + 1;
            const state = currentQuarter >= qNum ? (qNum < currentQuarter ? "done" : "current") : "future";
            const subtitle = t(`pairing.quarter.subtitle${qNum}`);
            const formKind = QUARTER_TO_KIND[qNum];
            // No active form for this quarter yet -> no link, rather than a
            // link to a "Form not found" shell.
            const formVersion = versionByKind.get(formKind);
            const formHref = !formVersion
              ? null
              : viewerIsAdmin
                ? `/forms/${formKind}-${formAudience}-${formVersion}`
                : `/forms/${formKind}-${formAudience}-${formVersion}?pairingId=${pairingId}&quarter=${qNum}`;
            return (
              <div
                key={q}
                className="card"
                style={{
                  padding: 12,
                  background: state === "current" ? "var(--paper-2)" : "var(--card)",
                  borderColor: state === "current" ? "var(--ink)" : "var(--line)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      background:
                        state === "done"
                          ? "var(--lichen)"
                          : state === "current"
                            ? "var(--ink)"
                            : "var(--paper-3)",
                      color: state === "future" ? "var(--ink-3)" : "white",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontFamily: "var(--mono)",
                      fontSize: 11,
                      fontWeight: 600,
                    }}
                  >
                    {state === "done" ? "✓" : qNum}
                  </div>
                  <span style={{ fontWeight: 500, fontSize: 12 }}>Q{qNum}</span>
                  <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--ink-3)" }}>
                    {t(`pairing.quarter.${state}`)}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 6 }}>{subtitle}</div>
                {state === "done" && formHref && !viewerIsAdmin && !answeredByViewer.has(formKind) ? (
                  // CLOSED, BUT NOT BY HER. Only the mentor's form closes a
                  // quarter, so it can close before the mentee has sent hers.
                  // "View responses" then led her to a record that shows her
                  // only her own answers -- none -- and this page, where her
                  // quarterly forms live, no longer led to the form at all.
                  <Link
                    href={formHref}
                    className="btn btn-sm"
                    style={{ marginTop: 10, fontSize: 11, display: "inline-flex" }}
                    aria-label={t("pairing.quarter.fillClosedAria", { quarter: qNum })}
                  >
                    {t("pairing.quarter.fillClosed", { quarter: qNum })}
                  </Link>
                ) : state === "done" ? (
                  // The READ-ONLY record. This opened the live form, where
                  // each visit could file another copy and nobody but the
                  // respondent could see the answers at all.
                  <Link
                    href={`/mentorship/${pairingId}/responses`}
                    className="btn btn-sm btn-ghost"
                    style={{ marginTop: 10, fontSize: 11, display: "inline-flex" }}
                    aria-label={t("pairing.quarter.viewResponsesAria", { quarter: qNum })}
                  >
                    {t("pairing.quarter.viewResponses")}
                  </Link>
                ) : !formHref ? (
                  // No active form published for this quarter and audience.
                  // Saying so beats a link into a "Form not found" shell.
                  state === "future" ? null : (
                    <span style={{ marginTop: 10, fontSize: 11, color: "var(--ink-3)", display: "inline-flex" }}>
                      {t("pairing.quarter.noForm")}
                    </span>
                  )
                ) : state !== "current" ? null : viewerIsAdmin ? (
                  <Link
                    href={formHref}
                    className="btn btn-sm btn-ghost"
                    style={{ marginTop: 10, fontSize: 11, display: "inline-flex" }}
                    aria-label={t("pairing.quarter.previewAria", { quarter: qNum })}
                  >
                    {t("pairing.quarter.preview")}
                  </Link>
                ) : answeredByViewer.has(formKind) ? (
                  <Link
                    href={`/mentorship/${pairingId}/responses`}
                    className="btn btn-sm btn-ghost"
                    style={{ marginTop: 10, fontSize: 11, display: "inline-flex" }}
                    aria-label={t("pairing.quarter.submittedAria", { quarter: qNum })}
                  >
                    {t("pairing.quarter.submitted")}
                  </Link>
                ) : (
                  <Link
                    href={formHref}
                    className="btn btn-sm"
                    style={{ marginTop: 10, fontSize: 11, display: "inline-flex" }}
                    aria-label={t("pairing.quarter.fillAria", { quarter: qNum })}
                  >
                    {t("pairing.quarter.fill")}
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Meetings above feedback and commitments below 768 px, beside them
          above. This was an inline "1.5fr 1fr", which held on a phone: a
          ~130 px right-hand column holding the whole commitment register. */}
      <div className="page-body grid grid-cols-1 gap-[18px] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div style={{ display: "grid", gap: 14 }}>
          <div data-tour="pairing-meetings" className="card card-hi">
            <div
              style={{
                padding: "14px 16px",
                borderBottom: "1px solid var(--line)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div>
                <h2 style={{ fontFamily: "var(--serif)", fontSize: 16, margin: 0 }}>
                  {t("pairing.meetings.title")}
                </h2>
                <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                  {t("pairing.meetings.subtitle")}
                </div>
              </div>
              <span className="chip">{meetingTotal}</span>
            </div>
            {meetings.length === 0 ? (
              <p style={{ padding: 16, fontSize: 12, color: "var(--ink-3)", margin: 0 }}>
                {t("pairing.meetings.empty")}
              </p>
            ) : (
              <div>
                {meetings.map((m, i) => {
                  const d = new Date(m.scheduledAt);
                  const day = String(d.getDate()).padStart(2, "0");
                  const mon = t(`pairing.meetings.month.${MONTH_KEYS[d.getMonth()]}`);
                  const recordings = recordingsOf(m);
                  const upcoming = isUpcoming(d);
                  const cancelled = m.status === "cancelled";
                  // A meeting whose time has passed is held unless the mentor
                  // said it was missed (setMeetingOutcomeAction), so one logged
                  // in advance does not stay "Scheduled" for good.
                  const status = m.status === "scheduled" && !upcoming ? "held" : m.status;
                  const when = d.toLocaleDateString(intl, { day: "numeric", month: "long" });
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: "grid",
                        // minmax(0, ...): a bare 1fr is at least as wide as its
                        // content, so a pasted link in the notes widened the page.
                        gridTemplateColumns: "60px minmax(0, 1fr)",
                        gap: 14,
                        padding: 16,
                        borderTop: i ? "1px solid var(--line)" : "none",
                      }}
                    >
                      <div style={{ textAlign: "center" }}>
                        <div style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--ink-3)" }}>{day}</div>
                        <div style={{ fontSize: 10, color: "var(--ink-4)", textTransform: "uppercase" }}>{mon}</div>
                      </div>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontWeight: 500 }}>
                            {d.toLocaleTimeString(intl, { hour: "numeric", minute: "2-digit", timeZone: IST })} IST
                          </span>
                          {cancelled || !upcoming ? (
                            <span className="chip" data-meeting-status={status}>{t(`pairing.meetings.status.${status}`)}</span>
                          ) : null}
                          {m.mode ? <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t(`pairing.meetings.mode.${m.mode}`)}</span> : null}
                          {m.durationMinutes ?? m.durationMin ? (
                            <span className="chip" style={{ marginLeft: "auto" }}>
                              {t("pairing.meetings.minutes", { minutes: m.durationMinutes ?? m.durationMin ?? "" })}
                            </span>
                          ) : null}
                        </div>
                        {m.notes ? (
                          <p style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 6, lineHeight: 1.5, overflowWrap: "anywhere" }}>
                            {m.notes}
                          </p>
                        ) : null}
                        {recordings.length > 0 ? (
                          <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0", display: "grid", gap: 2 }}>
                            {recordings.map((r, n) => (
                              <li key={r.id}>
                                <Link href={`/videos/${r.id}`} style={{ fontSize: 11, color: "var(--indigo)" }}>
                                  {recordings.length === 1
                                    ? t("pairing.meetings.openRecording")
                                    : t("pairing.meetings.openRecordingN", { n: n + 1 })}
                                </Link>
                                {r.status && r.status !== "ready" ? (
                                  <span className="chip" style={{ marginLeft: 6 }}>{t("videoStatus", { status: r.status })}</span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {canLogMeeting && !cancelled && !upcoming ? (
                          // Held or missed (spec 172, AR-05).
                          <form action={setMeetingOutcomeAction} style={{ display: "inline-flex", gap: 6, marginTop: 4, marginRight: 6 }}>
                            <input type="hidden" name="pairingId" value={pairingId} />
                            <input type="hidden" name="meetingId" value={m.id} />
                            <SubmitButton
                              name="outcome"
                              value={m.status === "missed" ? "held" : "missed"}
                              className="btn btn-sm btn-ghost"
                              style={{ fontSize: 11 }}
                            >
                              {m.status === "missed" ? t("pairing.meetings.markHeld") : t("pairing.meetings.markMissed")}
                            </SubmitButton>
                          </form>
                        ) : null}
                        {!canLogMeeting || cancelled ? null : recordings.length > 0 ? (
                          // The next part of a long meeting, or a replacement
                          // for a wrong file or a failed transcode. A meeting
                          // with a recording is kept: no Cancel or Remove.
                          upcoming ? null : (
                            <Link
                              href={uploadHref({ contextType: "mentor_meeting", contextId: m.id })}
                              className="btn btn-sm"
                              style={{ fontSize: 11, marginTop: 4, display: "inline-flex" }}
                              aria-label={t("pairing.meetings.attachAnotherAria", { when })}
                            >
                              {t("pairing.meetings.attachAnother")}
                            </Link>
                          )
                        ) : (
                          // A meeting logged by mistake, or called off, could
                          // never be removed. Kept when a recording is attached.
                          // An upcoming one is CANCELLED (the other party is
                          // told); one whose time has passed is cancelled
                          // quietly and kept on the record. The button only
                          // asks: it cannot be reinstated, and it happens from
                          // the confirmation (?confirmCancel=).
                          (() => {
                            if (sp.confirmCancel !== m.id) {
                              return (
                                <>
                                  {/* A meeting that has happened can have its
                                      recording attached: /uploads, bound to
                                      THIS meeting (and offering its MM- code
                                      for WhatsApp). Nothing attached one
                                      before, so "Open recording" never
                                      appeared (F50). */}
                                  {upcoming ? null : (
                                    <Link
                                      href={uploadHref({ contextType: "mentor_meeting", contextId: m.id })}
                                      className="btn btn-sm"
                                      style={{ fontSize: 11, marginTop: 4, marginRight: 6, display: "inline-flex" }}
                                      aria-label={t("pairing.meetings.attachAria", { when })}
                                    >
                                      {t("pairing.meetings.attach")}
                                    </Link>
                                  )}
                                  <Link
                                    href={`/mentorship/${pairingId}?confirmCancel=${m.id}`}
                                    className="btn btn-sm btn-ghost"
                                    style={{ fontSize: 11, marginTop: 4, display: "inline-flex" }}
                                    aria-label={
                                      upcoming
                                        ? t("pairing.meetings.cancelAria", { when })
                                        : t("pairing.meetings.removeAria", { when })
                                    }
                                  >
                                    {upcoming ? t("pairing.meetings.cancel") : t("pairing.meetings.remove")}
                                  </Link>
                                </>
                              );
                            }
                            return (
                              <form
                                action={cancelMeetingAction}
                                role="alert"
                                style={{ marginTop: 6, padding: 10, border: "1px solid var(--rust)", borderRadius: "var(--r-2)", background: "var(--rust-soft)", fontSize: 12 }}
                              >
                                <input type="hidden" name="pairingId" value={pairingId} />
                                <input type="hidden" name="meetingId" value={m.id} />
                                <input type="hidden" name="confirm" value="1" />
                                <p style={{ margin: 0, color: "var(--ink-2)" }}>
                                  {upcoming
                                    ? cancelIsShown
                                      ? t("pairing.meetings.confirmCancel", { when })
                                      : t("pairing.meetings.confirmCancelSilent", { when })
                                    : t("pairing.meetings.confirmRemove", { when })}
                                </p>
                                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                                  <SubmitButton className="btn btn-sm" style={{ fontSize: 11 }} pendingLabel={tAction("saving")}>
                                    {upcoming ? t("pairing.meetings.yesCancel") : t("pairing.meetings.yesRemove")}
                                  </SubmitButton>
                                  <Link href={`/mentorship/${pairingId}`} className="btn btn-sm btn-ghost" style={{ fontSize: 11 }}>
                                    {t("pairing.meetings.keep")}
                                  </Link>
                                </div>
                              </form>
                            );
                          })()
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {meetingPages > 1 ? (
              <nav
                aria-label={t("pairing.meetings.pagesLabel")}
                style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--line)" }}
              >
                {meetingPage > 1 ? (
                  <Link href={meetingsHref(meetingPage - 1)} className="btn btn-sm">
                    {t("pairing.meetings.newer")}
                  </Link>
                ) : null}
                {meetingPage < meetingPages ? (
                  <Link href={meetingsHref(meetingPage + 1)} className="btn btn-sm">
                    {t("pairing.meetings.older")}
                  </Link>
                ) : null}
              </nav>
            ) : null}
          </div>
        </div>

        <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
          {/* The mentee's Q1 (baseline) and Q4 (endline) videos, for both sides
              of the pairing. Each quarter links /uploads bound to this pairing
              and that quarter; Q4 opens with the pairing's last quarter, as the
              upload itself does (uploads/context.ts). */}
          <div className="card card-hi" data-testid="quarterly-videos">
            <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)" }}>
              <h2 style={{ fontFamily: "var(--serif)", fontSize: 16, margin: 0 }}>{t("pairing.videos.title")}</h2>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                {t("pairing.videos.subtitle")}
              </div>
            </div>
            <div style={{ padding: 14, display: "grid", gap: 12, fontSize: 12 }}>
              {([1, 4] as const).map((q) => {
                const videos = quarterlyVideos.filter((v) => v.quarter === q);
                const open = q === 1 || currentQuarter >= 4;
                return (
                  <div key={q}>
                    <div style={{ fontWeight: 500 }}>{q === 1 ? t("pairing.videos.q1") : t("pairing.videos.q4")}</div>
                    {videos.length === 0 ? (
                      <div style={{ color: "var(--ink-3)", marginTop: 2 }}>{t("pairing.videos.notSent")}</div>
                    ) : (
                      <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0", display: "grid", gap: 2 }}>
                        {videos.map((v) => (
                          <li key={v.id}>
                            <Link href={`/videos/${v.id}`} style={{ color: "var(--indigo)" }}>
                              {t("pairing.videos.videoOf", {
                                date: new Date(v.createdAt).toLocaleDateString(intl, { day: "numeric", month: "long", year: "numeric" }),
                              })}
                            </Link>
                            {v.status === "ready" ? null : (
                              <span className="chip" style={{ marginLeft: 6 }}>{t("videoStatus", { status: v.status })}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {open ? (
                      <Link
                        href={uploadHref({ contextType: "mentee_quarterly", contextId: pairingId, quarter: q })}
                        className="btn btn-sm"
                        style={{ fontSize: 11, marginTop: 6, display: "inline-flex" }}
                      >
                        {videos.length === 0
                          ? t("pairing.videos.upload", { quarter: q })
                          : t("pairing.videos.uploadAnother", { quarter: q })}
                      </Link>
                    ) : (
                      <div style={{ color: "var(--ink-3)", marginTop: 2 }}>{t("pairing.videos.opensInQ4")}</div>
                    )}
                  </div>
                );
              })}
              {quarterlyVideos.some((v) => v.quarter !== 1 && v.quarter !== 4) ? (
                // Sent before the quarter was recorded (migration 0039).
                <div>
                  <div style={{ fontWeight: 500 }}>{t("pairing.videos.noQuarter")}</div>
                  <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0", display: "grid", gap: 2 }}>
                    {quarterlyVideos
                      .filter((v) => v.quarter !== 1 && v.quarter !== 4)
                      .map((v) => (
                        <li key={v.id}>
                          <Link href={`/videos/${v.id}`} style={{ color: "var(--indigo)" }}>
                            {t("pairing.videos.videoOf", {
                              date: new Date(v.createdAt).toLocaleDateString(intl, { day: "numeric", month: "long", year: "numeric" }),
                            })}
                          </Link>
                        </li>
                      ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>

          <div className="card card-hi">
            <div
              style={{
                padding: "14px 16px",
                borderBottom: "1px solid var(--line)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div>
                <h2 style={{ fontFamily: "var(--serif)", fontSize: 16, margin: 0 }}>
                  {t("pairing.feedback.title", { quarter: currentQuarter })}
                </h2>
                <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                  {t("pairing.feedback.subtitle")}
                </div>
              </div>
              <span className="chip chip-saffron">{feedbackByKind.size}/8</span>
            </div>
            <div style={{ padding: 14, fontSize: 12 }}>
              <p style={{ color: "var(--ink-2)", lineHeight: 1.5, margin: 0 }}>
                {t("pairing.feedback.body")}
              </p>
              <div
                style={{
                  marginTop: 10,
                  display: "flex",
                  justifyContent: "space-between",
                  color: "var(--ink-3)",
                }}
              >
                <span>{t("pairing.feedback.completed")}</span>
                <span style={{ fontFamily: "var(--mono)" }}>{t("pairing.feedback.done", { count: feedbackByKind.size })}</span>
              </div>
              <div className="bar" style={{ marginTop: 6 }}>
                <div style={{ width: `${feedbackPct}%` }} />
              </div>
              {feedbackByKind.size > 0 ? (
                <Link
                  href={`/mentorship/${pairingId}/responses`}
                  style={{ display: "inline-block", marginTop: 10, fontSize: 12, color: "var(--indigo)" }}
                >
                  {t("pairing.feedback.read")}
                </Link>
              ) : null}
            </div>
          </div>

          {pairing.conceptNote ? (
            <div className="card card-hi">
              <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)" }}>
                <h2 style={{ fontFamily: "var(--serif)", fontSize: 16, margin: 0 }}>{t("pairing.concept.title")}</h2>
              </div>
              <div style={{ padding: 14 }}>
                <div className="label" style={{ marginBottom: 6 }}>{t("pairing.concept.goal")}</div>
                <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.5, margin: 0 }}>
                  {pairing.conceptNote}
                </p>
              </div>
            </div>
          ) : null}

          {/* Commitments register.
              Until now this rendered a HARDCODED array of four placeholder
              strings -- the same four for every mentor and every teacher -- and
              the toggle wrote an audit row while persisting nothing. A mentor
              could tick an item, see nothing change, reload, and find it
              untouched. It was the one place in the application that showed
              invented content as real programme data. */}
          <div data-tour="pairing-commitments" className="card card-hi">
            <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)" }}>
              <h2 style={{ fontFamily: "var(--serif)", fontSize: 16, margin: 0 }}>
                {t("pairing.commitments.title")}
              </h2>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                {t("pairing.commitments.subtitle")}
              </div>
            </div>

            <div style={{ padding: 4 }}>
              {commitments.length === 0 ? (
                <p style={{ padding: "12px 14px", fontSize: 12, color: "var(--ink-3)", margin: 0 }}>
                  {closed ? t("pairing.commitments.emptyClosed") : t("pairing.commitments.empty")}
                </p>
              ) : (
                commitments.map((c, i) => (
                  <form
                    key={c.id}
                    action={toggleCommitmentAction}
                    style={{
                      display: "grid",
                      // minmax(0, ...) and overflow-wrap below: as with the
                      // meeting notes, one long word was as wide as the column.
                      gridTemplateColumns: "20px minmax(0, 1fr) 60px",
                      gap: 10,
                      padding: "8px 12px",
                      borderTop: i ? "1px solid var(--line)" : "none",
                      fontSize: 12,
                      alignItems: "center",
                    }}
                  >
                    <input type="hidden" name="pairingId" value={pairingId} />
                    {/* BY ID, not by index: an index is unstable the moment
                        anything is added or removed, so two mentors editing at
                        once would toggle each other's items. */}
                    <input type="hidden" name="commitmentId" value={c.id} />
                    <SubmitButton
                      pendingLabel=""
                      disabled={closed}
                      aria-label={t(c.done ? "pairing.commitments.unmarkAria" : "pairing.commitments.markAria", { text: c.text })}
                      style={{
                        width: 16,
                        height: 16,
                        border: "1px solid var(--ink-3)",
                        background: c.done ? "var(--ink)" : "var(--card)",
                        borderRadius: 3,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    />
                    <div style={{ overflowWrap: "anywhere" }}>
                      <div
                        style={{
                          color: c.done ? "var(--ink-3)" : "var(--ink)",
                          textDecoration: c.done ? "line-through" : "none",
                        }}
                      >
                        {c.text}
                      </div>
                      <div style={{ fontSize: 10, color: "var(--ink-3)" }}>
                        {/* Whose it is (mentor / mentee) in words; the due note is as typed. */}
                        {c.due
                          ? t("pairing.commitments.whoDue", { who: c.who, due: c.due })
                          : t("pairing.commitments.who", { who: c.who })}
                      </div>
                    </div>
                    <span
                      className="mono"
                      style={{ fontSize: 10, color: "var(--ink-3)", textAlign: "right", overflowWrap: "anywhere" }}
                    >
                      {c.done ? t("pairing.commitments.done") : (c.due ?? "")}
                    </span>
                  </form>
                ))
              )}
            </div>

            {/* The text on a row of its own, who / due / Add beneath it. This
                was one "1fr 90px 70px auto" row: 90 + 70 px of fixed columns
                and the button left the text box a few pixels on a phone, and
                pushed the row past the right edge. Beneath it the Add button
                keeps its label's width and the due box takes what is left: a
                "90px 70px 1fr" track left the button 34 px on a 360 px phone.
                One minmax(0, 1fr) column: an implicit one is as wide as the
                row's content, which counts the due box at its default ~20
                characters, and that pushed the page 16 px past the edge. */}
            {closed ? null : (
              <form
                action={addCommitmentAction}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr)",
                  gap: 6,
                  padding: "10px 12px",
                  borderTop: "1px solid var(--line)",
                }}
              >
                <input type="hidden" name="pairingId" value={pairingId} />
                {/* aria-labels: the row has no visible labels, and a placeholder
                    names a box only until something is typed in it; the who
                    select had no name at all. */}
                <input
                  name="text"
                  required
                  maxLength={500}
                  placeholder={t("pairing.commitments.addPlaceholder")}
                  aria-label={t("pairing.commitments.addAria")}
                  style={{
                    width: "100%",
                    padding: "6px 8px",
                    border: "1px solid var(--line-2)",
                    borderRadius: 6,
                    fontSize: 12,
                    background: "var(--card)",
                  }}
                />
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <select
                    name="who"
                    defaultValue="mentee"
                    aria-label={t("pairing.commitments.whoAria")}
                    style={{
                      flex: "0 0 90px",
                      padding: "6px 4px",
                      border: "1px solid var(--line-2)",
                      borderRadius: 6,
                      fontSize: 11,
                      background: "var(--card)",
                    }}
                  >
                    <option value="mentee">{t("pairing.commitments.mentee")}</option>
                    <option value="mentor">{t("pairing.commitments.mentor")}</option>
                  </select>
                  <input
                    name="due"
                    maxLength={40}
                    placeholder={t("pairing.commitments.duePlaceholder")}
                    aria-label={t("pairing.commitments.dueAria")}
                    style={{
                      flex: "1 1 0",
                      minWidth: 0,
                      padding: "6px 6px",
                      border: "1px solid var(--line-2)",
                      borderRadius: 6,
                      fontSize: 11,
                      background: "var(--card)",
                    }}
                  />
                  <SubmitButton
                    pendingLabel={tAction("saving")}
                    style={{
                      flex: "none",
                      padding: "6px 12px",
                      border: "none",
                      borderRadius: 6,
                      background: "var(--ink)",
                      color: "var(--paper)",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    {t("pairing.commitments.add")}
                  </SubmitButton>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return device === "mobile" ? (
    <MobileDetailFrame title={mobileTitle} backHref="/mentorship">
      {body}
    </MobileDetailFrame>
  ) : (
    body
  );
}
