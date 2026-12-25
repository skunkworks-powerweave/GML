// Role-aware dashboard — 1:1 ports `LMS GML Frontend/dashboard.jsx`.
//
// Spec 125 — the time-of-day greeting and the two right-column card headings
// (What's next / Today, Confidentiality) come from the chrome's dashboard
// namespace; everything else on the page (stat cards, to-dos, the field map)
// from home.dashboard. It used to stay English "per the prototype's
// chrome-translates line", so a Hindi or Bhoti user got translated headings
// over English cards.
//
// Spec 127 — every stat-card value is a real DB count, scoped by role.
//   • teacher:         my uploads (7d), my cycles pending pre-form, my
//                      cycles awaiting video, open quizzes.
//   • observer:        cycles I am leading (active), pending observer forms
//                      I owe, my cycles awaiting the mentor's sign-off.
//   • mentor:          my active mentees, my pending video reviews (teach_back
//                      videos that are ready and unreviewed, on my pairings --
//                      lib/video/pending-review.ts), my scheduled meetings
//                      this week, Q-progress forms due (a meeting has been
//                      held since the pairing's last mentor form).
//   • programme_admin: active pairings, cycles in flight, recent uploads
//                      (24h), pending observer forms (programme-wide).
//   • super_admin:     same as programme_admin + total users + audit events
//                      (24h). Storage-used is a documented deviation: MinIO
//                      stats live behind credentials we don't carry on this
//                      page boundary, so the card shows the SUM(files.sizeBytes)
//                      proxy in MB instead.
//
// SECTION GATES. Counts and to-dos drawn from observation cycles or mentorship
// pairings are the gated sections' rows, re-served outside them, so they follow
// lib/visibility.ts's rule exactly as the nav badges do: without the viewer's
// grant the query does not run, the card reads "— · <Section> locked", and the
// to-do list offers the unlock instead of claiming "Nothing pending". It used
// to show them, cycle codes included, to anyone signed in.
//
// All counts run as a single Promise.all per variant so the page is a one-shot
// round-trip. The helper is wrapped in React.cache so the variant-builder and
// the TodayChecklist row builder share one materialisation per request.

import type { Metadata } from "next";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { cache } from "react";
import { db } from "@gml/db";
import { getLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import {
  mentorPairings,
  mentorMeetings,
  observationCycles,
  videoSubmissions,
  files,
  teachers,
  schools,
  zones,
  districts,
  mentors,
  feedbackForms,
  feedbackResponses,
  users,
  auditLog,
  phases,
  RTT_PROGRAMME_ID,
} from "@gml/db/schema";
import { redirect } from "next/navigation";
import Link from "next/link";
import { recordAudit } from "@/lib/audit";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { getActiveGrant } from "@/lib/gates";
import { countOpenAssessments } from "@/lib/rtt/assessments";
import { menteeAttention } from "@/lib/learning/attention";
import { recentFeedback, upcomingSessions } from "@/lib/learning/home";
import { nextActivity } from "@/lib/learning/progress";
import { pendingTeachBackReviewWhere } from "@/lib/video/pending-review";
import { programmePanel } from "@/lib/programmes/panel";
import { greetingKey, PROGRAMME_TIME_ZONE } from "./greeting";
import { FieldMapSection } from "./FieldMap";
import { ProgrammesPanel } from "./ProgrammesPanel";
import { HomeLearning } from "./HomeLearning";
import { programmeTodos } from "./programme-todos";
import { PhotoCard } from "@/components/ascend/PhotoCard";
import { WorkbookCard } from "../programmes/WorkbookCard";
// A teacher's own records (teaching-records design): the "My teaching" card.
import { myTeachingCard } from "../teaching/_components/MyTeachingCard";
import { Icon } from "@/components/nav/Icon";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("dashboard") };
}

type Stat = { label: string; value: string | number; hint?: string };

/** The home.dashboard translator, in the viewer's language. */
type Translate = Awaited<ReturnType<typeof getTranslations>>;

// ── section gates ────────────────────────────────────────────────────────────
type GatedSection = "observation" | "mentorship";

/** Whether the viewer holds a live grant for the section (one lookup per request). */
const sectionOpen = cache(async (userId: string, section: GatedSection): Promise<boolean> =>
  (await getActiveGrant(userId, section)) !== null,
);

/** A count from a gated section: null while that section is locked. */
type Gated = number | null;

/** Run `q` only when the section is open; a locked section runs no query. */
async function gatedCount(open: boolean, q: () => PromiseLike<Array<{ c: number }>>): Promise<Gated> {
  if (!open) return null;
  return (await q())[0]?.c ?? 0;
}

function gatedStat(t: Translate, label: string, value: Gated, hint: string, section: GatedSection): Stat {
  return value === null ? { label, value: "—", hint: t(`stats.${section}Locked`) } : { label, value, hint };
}

// ── time windows used in multiple counts ─────────────────────────────────────
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
// (No 48-hour constant: the mentor review card used one as a FILTER, which hid
// every overdue review. "< 48 h" is the card's hint, not its predicate.)
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;

// startOfWeek(monday-anchored) — keeps the "Scheduled meetings this week"
// count aligned with the prototype's "Mon 20 — Sun 26 May" caption.
function startOfWeekUtc(d = new Date()): Date {
  const out = new Date(d);
  out.setUTCHours(0, 0, 0, 0);
  const dow = out.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const shift = dow === 0 ? -6 : 1 - dow;
  out.setUTCDate(out.getUTCDate() + shift);
  return out;
}

function endOfWeekUtc(d = new Date()): Date {
  const start = startOfWeekUtc(d);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 7);
  return end;
}

function startOfDayUtc(d = new Date()): Date {
  const out = new Date(d);
  out.setUTCHours(0, 0, 0, 0);
  return out;
}

function endOfDayUtc(d = new Date()): Date {
  const start = startOfDayUtc(d);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return end;
}

// ── shared / programme-wide chrome ───────────────────────────────────────────
// Programme + super admins read the same broad set. Cached to coalesce queries
// fired from both the stat row and the today-checklist row builders.
const getProgrammeChrome = cache(async (userId: string) => {
  const since24h = new Date(Date.now() - ONE_DAY_MS);
  const [obsOpen, mentorshipOpen] = await Promise.all([
    sectionOpen(userId, "observation"),
    sectionOpen(userId, "mentorship"),
  ]);
  const [
    pairingsActive,
    cyclesInFlight,
    recentUploads,
    pendingObserverForms,
    totalUsers,
    auditEvents24h,
    storageBytes,
    schoolsTotal,
    mentorsTotal,
    teachersTotal,
  ] = await Promise.all([
    gatedCount(mentorshipOpen, () =>
      db.select({ c: count() }).from(mentorPairings).where(eq(mentorPairings.status, "active")),
    ),
    gatedCount(obsOpen, () =>
      db
        .select({ c: count() })
        .from(observationCycles)
        .where(inArray(observationCycles.status, ["nominated", "pre_submitted", "observed", "post_submitted"])),
    ),
    db.select({ c: count() }).from(videoSubmissions).where(gte(videoSubmissions.createdAt, since24h)),
    gatedCount(obsOpen, () =>
      db
        .select({ c: count() })
        .from(observationCycles)
        .where(eq(observationCycles.status, "pre_submitted")),
    ),
    db.select({ c: count() }).from(users).where(eq(users.active, true)),
    db.select({ c: count() }).from(auditLog).where(gte(auditLog.createdAt, since24h)),
    db.select({ b: sql<number>`COALESCE(SUM(${files.sizeBytes}), 0)` }).from(files).where(isNull(files.deletedAt)),
    db.select({ c: count() }).from(schools).where(eq(schools.active, true)),
    db.select({ c: count() }).from(mentors).where(eq(mentors.active, true)),
    db.select({ c: count() }).from(teachers).where(eq(teachers.active, true)),
  ]);
  return {
    pairingsActive,
    cyclesInFlight,
    recentUploads: recentUploads[0]?.c ?? 0,
    pendingObserverForms,
    totalUsers: totalUsers[0]?.c ?? 0,
    auditEvents24h: auditEvents24h[0]?.c ?? 0,
    storageMb: Math.round(Number(storageBytes[0]?.b ?? 0) / (1024 * 1024)),
    schoolsTotal: schoolsTotal[0]?.c ?? 0,
    mentorsTotal: mentorsTotal[0]?.c ?? 0,
    teachersTotal: teachersTotal[0]?.c ?? 0,
  };
});

// ── teacher chrome ───────────────────────────────────────────────────────────
const getTeacherChrome = cache(async (userId: string) => {
  // Resolve the teacher row that owns this user (may be null for users not yet
  // linked to a teacher record — programme-admin still seeded as teacher etc).
  const [teacherRow] = await db
    .select({ id: teachers.id })
    .from(teachers)
    .where(eq(teachers.userId, userId))
    .limit(1);
  const teacherId = teacherRow?.id ?? null;
  const since7d = new Date(Date.now() - SEVEN_DAYS_MS);
  const obsOpen = await sectionOpen(userId, "observation");
  // Her cycles at one stage, or null while observation is locked for her.
  const myCyclesAt = (status: "nominated" | "pre_submitted" | "observed", extra?: SQL) =>
    gatedCount(obsOpen, () =>
      teacherId
        ? db
            .select({ c: count() })
            .from(observationCycles)
            .where(and(eq(observationCycles.teacherId, teacherId), eq(observationCycles.status, status), extra))
        : Promise.resolve([{ c: 0 }]),
    );
  // A pre_submitted cycle whose lesson video is in (processing or ready) waits
  // for the observer, not for her: only the observer's form moves it on, so
  // counting it kept "Upload lesson video" up after she had sent it. A failed
  // video has to be sent again. Keyed on the video's context, as the
  // observation list's Video column is (lib/observation/list.ts).
  const noLessonVideoYet = notInArray(
    observationCycles.id,
    db
      .select({ id: videoSubmissions.contextId })
      .from(videoSubmissions)
      .where(
        and(
          eq(videoSubmissions.contextType, "observation_cycle"),
          isNotNull(videoSubmissions.contextId),
          ne(videoSubmissions.status, "failed"),
        ),
      ),
  );

  const [myUploads7d, pendingPre, awaitingVideo, awaitingPost, openQuizzes] = await Promise.all([
    // My uploads this week — every video_submission this user submitted in
    // the trailing 7 days, regardless of context (covers WhatsApp + direct +
    // teach_back). Matches the "My uploads" panel on the teacher dashboard.
    db
      .select({ c: count() })
      .from(videoSubmissions)
      .where(
        and(
          eq(videoSubmissions.submittedByUserId, userId),
          gte(videoSubmissions.createdAt, since7d),
        ),
      ),
    // Cycles pending pre-form — my cycles where I owe the pre-form. status
    // 'nominated' is the upstream gate before the pre-form submit (see
    // /observation/[cycleId]/actions.ts::submitPreFormAction).
    myCyclesAt("nominated"),
    // Cycles awaiting video — pre-form done, observation upload still owed.
    // 'pre_submitted' is the JSX prototype's "awaiting video" stage.
    myCyclesAt("pre_submitted", noLessonVideoYet),
    // Cycles awaiting her post-form — observed, reflection owed. This stage
    // had no to-do at all, so a teacher whose cycle reached 'observed' was
    // prompted for nothing and the cycle stalled before sign-off.
    myCyclesAt("observed"),
    // Open quizzes — the RTT quizzes the teacher has not yet submitted, as
    // /rtt lists them (the to-do below links there). It counted every active
    // quiz, including ones no learner page offers, so the to-do promised
    // quizzes /rtt could not show.
    countOpenAssessments(db, { id: userId, role: "teacher" }),
  ]);

  return {
    teacherId,
    myUploads7d: myUploads7d[0]?.c ?? 0,
    pendingPre,
    awaitingVideo,
    awaitingPost,
    openQuizzes,
  };
});

// ── observer chrome ──────────────────────────────────────────────────────────
const getObserverChrome = cache(async (userId: string) => {
  // Every card here is observation cycles: all null while the section is locked.
  const obsOpen = await sectionOpen(userId, "observation");
  const [leadingActive, pendingObserverForm, awaitingSignOff] = await Promise.all([
    // Cycles I am leading (active) — assigned observer, not yet complete.
    gatedCount(obsOpen, () =>
      db
        .select({ c: count() })
        .from(observationCycles)
        .where(
          and(
            eq(observationCycles.observerId, userId),
            inArray(observationCycles.status, ["nominated", "pre_submitted", "observed", "post_submitted"]),
          ),
        ),
    ),
    // Pending observer forms — the cycle is in 'pre_submitted' (teacher
    // shipped the pre-form, observer is up next). Filtered to my cycles.
    gatedCount(obsOpen, () =>
      db
        .select({ c: count() })
        .from(observationCycles)
        .where(
          and(
            eq(observationCycles.observerId, userId),
            eq(observationCycles.status, "pre_submitted"),
          ),
        ),
    ),
    // Cycles awaiting sign-off — post-form submitted, the MENTOR's sign-off
    // pending (observers cannot sign off). Mapped to status 'post_submitted'.
    gatedCount(obsOpen, () =>
      db
        .select({ c: count() })
        .from(observationCycles)
        .where(
          and(
            eq(observationCycles.observerId, userId),
            eq(observationCycles.status, "post_submitted"),
          ),
        ),
    ),
  ]);
  return { leadingActive, pendingObserverForm, awaitingSignOff };
});

// ── mentor chrome ────────────────────────────────────────────────────────────
const getMentorChrome = cache(async (userId: string) => {
  // Resolve the mentor row that owns this user. A user with role=mentor but
  // no matching mentors.user_id row sees zeros (rare; bootstrap edge case).
  const [mentorRow] = await db
    .select({ id: mentors.id })
    .from(mentors)
    .where(eq(mentors.userId, userId))
    .limit(1);
  const mentorId = mentorRow?.id ?? null;
  // Pairings, their meetings and their forms are mentorship rows: null while
  // that section is locked. Teach-back reviews are RTT's and are not gated.
  const mentorshipOpen = await sectionOpen(userId, "mentorship");
  if (!mentorId) {
    const none: Gated = mentorshipOpen ? 0 : null;
    return {
      mentorId: null,
      activeMentees: none,
      pendingVideoReviews: 0,
      scheduledMeetingsThisWeek: none,
      qProgressFormsDue: none,
    };
  }

  const weekStart = startOfWeekUtc();
  const weekEnd = endOfWeekUtc();

  const [activeMentees, pendingVideoReviews, scheduledMeetings, qProgressFormsDue] = await Promise.all([
    // Active mentees — pairings where I am the mentor and status='active'.
    gatedCount(mentorshipOpen, () =>
      db
        .select({ c: count() })
        .from(mentorPairings)
        .where(
          and(
            eq(mentorPairings.mentorId, mentorId),
            eq(mentorPairings.status, "active"),
          ),
        ),
    ),
    // Pending video reviews — teach_back clips on MY active pairings that are
    // playable and nobody has reviewed: the shared predicate in
    // lib/video/pending-review.ts, which the sidebar badge uses too.
    //
    // This was `status IN (received, queued, transcoding, review_pending) AND
    // created_at >= now() - 48h`. `review_pending` is written by nothing, so it
    // counted only clips a mentor cannot watch yet, and each clip left the count
    // the moment it became reviewable; the card read 0 while the badge and
    // /rtt/teach-back showed the backlog. The 48h window is gone rather than
    // corrected: it made an overdue review vanish from the card whose hint is
    // "target: < 48 h". The hint is a target, not a filter.
    //
    // The pairing joins stay: this card is for one mentor, the badge is
    // programme-wide. Test: tests/behaviour/pending-review.test.ts.
    db
      .select({ c: count() })
      .from(videoSubmissions)
      .innerJoin(teachers, eq(teachers.userId, videoSubmissions.submittedByUserId))
      .innerJoin(
        mentorPairings,
        and(
          eq(mentorPairings.teacherId, teachers.id),
          eq(mentorPairings.mentorId, mentorId),
          eq(mentorPairings.status, "active"),
        ),
      )
      .where(pendingTeachBackReviewWhere()),
    // Scheduled meetings this week — mentor_meetings where the pairing is
    // mine and scheduled_at lands in the current Mon-Sun window.
    gatedCount(mentorshipOpen, () =>
      db
        .select({ c: count() })
        .from(mentorMeetings)
        .innerJoin(mentorPairings, eq(mentorMeetings.pairingId, mentorPairings.id))
        .where(
          and(
            eq(mentorPairings.mentorId, mentorId),
            gte(mentorMeetings.scheduledAt, weekStart),
            lt(mentorMeetings.scheduledAt, weekEnd),
            ne(mentorMeetings.status, "cancelled"),
          ),
        ),
    ),
    // Q-progress forms due — my active pairings where a meeting has been HELD
    // (scheduled_at <= now) since the pairing's latest mentor form, or at all
    // when none has been filed yet, and whose final form is not in.
    //
    // NOT "the current quarter's form is missing". Quarters carry no dates;
    // submitting a form is what closes one: submitFormAction moves
    // current_quarter on in the same transaction that stores the response
    // (QUARTER_AFTER), so the current quarter's form is always the unfiled
    // one, and counting on it made submitting a form push the number UP. What
    // makes the next form owed is mentoring since the last one. current_quarter
    // is not read, so a pairing the admin grid created (NULL, i.e. Q1) counts
    // like any other. A meeting booked for later has not been held, nor has one
    // marked missed or cancelled. 'final' opens no quarter (completePairingAction closes the pairing).
    //
    // Before that the count was a proxy that never read feedback_responses,
    // and sat at 4 beside "Nothing pending — your queue is clear".
    gatedCount(mentorshipOpen, () =>
      db
        .select({ c: count() })
        .from(mentorPairings)
        .where(
          and(
            eq(mentorPairings.mentorId, mentorId),
            eq(mentorPairings.status, "active"),
            sql`EXISTS (
              SELECT 1 FROM ${mentorMeetings} m
              WHERE m.pairing_id = ${mentorPairings.id}
                AND m.status NOT IN ('cancelled', 'missed')
                AND m.scheduled_at <= now()
                AND m.scheduled_at > COALESCE((
                  SELECT max(r.submitted_at) FROM ${feedbackResponses} r
                  JOIN ${feedbackForms} f ON f.id = r.form_id
                  WHERE r.pairing_id = ${mentorPairings.id} AND f.audience = 'mentor'
                ), '-infinity'::timestamptz)
            )`,
            sql`NOT EXISTS (
              SELECT 1 FROM ${feedbackResponses} r
              JOIN ${feedbackForms} f ON f.id = r.form_id
              WHERE r.pairing_id = ${mentorPairings.id} AND f.audience = 'mentor' AND f.kind = 'final'
            )`,
          ),
        ),
    ),
  ]);

  return {
    mentorId,
    activeMentees,
    pendingVideoReviews: pendingVideoReviews[0]?.c ?? 0,
    scheduledMeetingsThisWeek: scheduledMeetings,
    qProgressFormsDue,
  };
});

// ── today-checklist rows (mentor variant) ────────────────────────────────────
// `id` is the React key where text and link can repeat (programme rows).
type TodoRow = { text: string; href: string; id?: string };

/**
 * What a locked section puts on the list in place of its to-dos: something may
 * be waiting there, and this is how to look -- without a count, a code or any
 * other row escaping the gate. The gate sends the user back to the dashboard.
 */
function unlockRow(t: Translate, section: GatedSection): TodoRow {
  return {
    text: t(section === "observation" ? "todos.unlockObservation" : "todos.unlockMentorship"),
    href: `/gate/${section}?next=${encodeURIComponent("/dashboard")}`,
  };
}

async function getMentorTodos(t: Translate, userId: string): Promise<TodoRow[]> {
  const chrome = await getMentorChrome(userId);
  if (!chrome.mentorId) return [];
  const mentorId = chrome.mentorId;
  const dayStart = startOfDayUtc();
  const dayEnd = endOfDayUtc();
  const [obsOpen, mentorshipOpen] = await Promise.all([
    sectionOpen(userId, "observation"),
    sectionOpen(userId, "mentorship"),
  ]);
  const [awaitingSignOff, pendingVideo, meetingsToday] = await Promise.all([
    // Cycles awaiting my mentor sign-off — teacher just shipped the post-form.
    // A cycle code is an observation row: not read while that gate is locked.
    obsOpen
      ? db
          .select({ id: observationCycles.id, code: observationCycles.code })
          .from(observationCycles)
          .innerJoin(teachers, eq(teachers.id, observationCycles.teacherId))
          .innerJoin(
            mentorPairings,
            and(
              eq(mentorPairings.teacherId, teachers.id),
              eq(mentorPairings.mentorId, mentorId),
              eq(mentorPairings.status, "active"),
            ),
          )
          .where(eq(observationCycles.status, "post_submitted"))
          .orderBy(desc(observationCycles.updatedAt))
          .limit(1)
      : Promise.resolve([] as Array<{ id: string; code: string }>),
    // Mentee video ready and not yet reviewed. Same shared predicate as the
    // stat card; the old never-written `review_pending` set meant this to-do
    // row could not fire for a clip the mentor could actually watch.
    db
      .select({ id: videoSubmissions.id })
      .from(videoSubmissions)
      .innerJoin(teachers, eq(teachers.userId, videoSubmissions.submittedByUserId))
      .innerJoin(
        mentorPairings,
        and(
          eq(mentorPairings.teacherId, teachers.id),
          eq(mentorPairings.mentorId, mentorId),
          eq(mentorPairings.status, "active"),
        ),
      )
      .where(pendingTeachBackReviewWhere())
      .orderBy(desc(videoSubmissions.createdAt))
      .limit(1),
    // Meetings scheduled today.
    mentorshipOpen
      ? db
          .select({ id: mentorMeetings.id })
          .from(mentorMeetings)
          .innerJoin(mentorPairings, eq(mentorMeetings.pairingId, mentorPairings.id))
          .where(
            and(
              eq(mentorPairings.mentorId, mentorId),
              gte(mentorMeetings.scheduledAt, dayStart),
              lt(mentorMeetings.scheduledAt, dayEnd),
              ne(mentorMeetings.status, "cancelled"),
            ),
          )
          .orderBy(mentorMeetings.scheduledAt)
          .limit(1)
      : Promise.resolve([] as Array<{ id: string }>),
  ]);

  const todos: TodoRow[] = [];
  if (awaitingSignOff.length > 0) {
    todos.push({
      text: t("todos.signOffCycle", { code: awaitingSignOff[0].code }),
      href: `/observation/${awaitingSignOff[0].id}`,
    });
  }
  if (pendingVideo.length > 0) {
    todos.push({
      text: t("todos.reviewTeachBack"),
      href: `/rtt/teach-back`,
    });
  }
  if (meetingsToday.length > 0) {
    todos.push({
      text: t("todos.meetingToday"),
      href: `/mentorship`,
    });
  }
  // A form that is due is something waiting on the mentor; the stat card alone
  // left "Nothing pending" beside a non-zero "forms due".
  const formsDue = chrome.qProgressFormsDue ?? 0;
  if (formsDue > 0) {
    todos.push({
      text: t("todos.submitQuarterlyForms", { count: formsDue }),
      href: `/mentorship`,
    });
  }
  // Mentees with no learning for 30 days, or none ever (lib/learning/attention.ts). A mentee is a pairing:
  // mentorship data, so only while that section is unlocked. A failed read leaves the row out.
  if (mentorshipOpen) {
    const rows = await menteeAttention(db, { id: userId, role: "mentor" }).catch(() => null);
    const flagged = (rows ?? []).filter((r) => r.flags.length > 0).length;
    if (flagged > 0) todos.push({ text: t("todos.menteesAttention", { count: flagged }), href: "/mentorship/attention" });
  }
  if (!obsOpen) todos.push(unlockRow(t, "observation"));
  if (!mentorshipOpen) todos.push(unlockRow(t, "mentorship"));
  return todos;
}

// ── today-checklist rows (programme/super-admin variant) ─────────────────────
async function getAdminTodos(t: Translate, userId: string): Promise<TodoRow[]> {
  const chrome = await getProgrammeChrome(userId);
  const todos: TodoRow[] = [];
  if (chrome.recentUploads > 0) {
    todos.push({
      text: t("todos.reviewUploads", { count: chrome.recentUploads }),
      href: "/videos",
    });
  }
  if (chrome.pendingObserverForms !== null && chrome.pendingObserverForms > 0) {
    todos.push({
      text: t("todos.cyclesWaitingObserver", { count: chrome.pendingObserverForms }),
      href: "/observation",
    });
  }
  if (chrome.cyclesInFlight !== null && chrome.cyclesInFlight > 0) {
    todos.push({
      text: t("todos.cyclesInFlight", { count: chrome.cyclesInFlight }),
      href: "/observation",
    });
  }
  if (chrome.cyclesInFlight === null) todos.push(unlockRow(t, "observation"));
  return todos;
}

// ── today-checklist rows (teacher variant) ───────────────────────────────────
async function getTeacherTodos(t: Translate, userId: string): Promise<TodoRow[]> {
  const chrome = await getTeacherChrome(userId);
  const todos: TodoRow[] = [];
  if (chrome.pendingPre !== null && chrome.pendingPre > 0) {
    todos.push({
      text: t("todos.submitPreForm", { count: chrome.pendingPre }),
      href: "/observation",
    });
  }
  if (chrome.awaitingVideo !== null && chrome.awaitingVideo > 0) {
    todos.push({
      text: t("todos.uploadLessonVideo", { count: chrome.awaitingVideo }),
      href: "/uploads",
    });
  }
  if (chrome.awaitingPost !== null && chrome.awaitingPost > 0) {
    todos.push({
      text: t("todos.submitPostForm", { count: chrome.awaitingPost }),
      href: "/observation",
    });
  }
  if (chrome.openQuizzes > 0) {
    todos.push({
      text: t("todos.openQuizzes", { count: chrome.openQuizzes }),
      href: "/rtt",
    });
  }
  if (chrome.pendingPre === null) todos.push(unlockRow(t, "observation"));
  return todos;
}

// ── today-checklist rows (observer variant) ──────────────────────────────────
async function getObserverTodos(t: Translate, userId: string): Promise<TodoRow[]> {
  const chrome = await getObserverChrome(userId);
  const todos: TodoRow[] = [];
  if (chrome.pendingObserverForm === null) return [unlockRow(t, "observation")];
  if (chrome.pendingObserverForm > 0) {
    todos.push({
      text: t("todos.fillObserverForm", { count: chrome.pendingObserverForm }),
      href: "/observation",
    });
  }
  // NO SIGN-OFF ROW. This list used to offer "Sign off N completed cycles" for
  // the observer's post_submitted cycles. Sign-off is mentor/admin only
  // (signOffCycleAction's requireRole; the cycle page shows an observer no such
  // control), and a post_submitted cycle is not complete -- so the observer
  // followed the link to find nothing to press, on a to-do they could never
  // clear. The count stays on the stat card, as information.
  return todos;
}

// ── FieldMap data — real schools, replaces the hardcoded 10-marker SVG ───────
const getFieldMapSchools = cache(async () => {
  return db
    .select({
      id: schools.id,
      code: schools.code,
      name: schools.name,
      // The school's real district, via its zone: the map colours and places
      // by it (./FieldMap.tsx), no longer by a guess from the school code.
      districtCode: districts.code,
    })
    .from(schools)
    .innerJoin(zones, eq(schools.zoneId, zones.id))
    .innerJoin(districts, eq(zones.districtId, districts.id))
    .where(eq(schools.active, true))
    .orderBy(schools.code)
    .limit(120);
});

export default async function DashboardPage({ searchParams }: { searchParams?: Promise<{ programme?: string | string[] }> } = {}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const role = session.user.role;
  const tDash = await getTranslations("dashboard");
  const t = await getTranslations("home.dashboard");
  const tRole = await getTranslations("role");
  const intl = INTL_LOCALE[normalizeLocale(await getLocale())];
  const name = session.user.name ?? session.user.email ?? t("nameFallback");
  // A session's time as the programme keeps it (same clock as the greeting).
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  // Build the role-specific stat row + the today-checklist rows.
  let stats: Stat[] = [];
  let todos: TodoRow[] = [];

  if (role === "super_admin" || role === "programme_admin") {
    const chrome = await getProgrammeChrome(session.user.id);
    const base: Stat[] = [
      gatedStat(t, t("stats.activePairings"), chrome.pairingsActive, t("stats.mentorsHint", { count: chrome.mentorsTotal }), "mentorship"),
      gatedStat(t, t("stats.cyclesInFlight"), chrome.cyclesInFlight, t("stats.thisTerm"), "observation"),
      { label: t("stats.recentUploads"), value: chrome.recentUploads, hint: t("stats.acrossAllSources") },
      gatedStat(t, t("stats.pendingObserverForms"), chrome.pendingObserverForms, t("stats.waitingOnObserver"), "observation"),
    ];
    if (role === "super_admin") {
      base.push(
        { label: t("stats.totalUsers"), value: chrome.totalUsers, hint: t("stats.activeAccounts") },
        { label: t("stats.auditEvents"), value: chrome.auditEvents24h, hint: t("stats.rollingWindow") },
        // The hint was the SQL behind the number, "SUM(files.size_bytes)".
        { label: t("stats.storageUsed"), value: chrome.storageMb, hint: t("stats.allStoredFiles") },
      );
    }
    stats = base;
    todos = await getAdminTodos(t, session.user.id);
  } else if (role === "mentor") {
    const chrome = await getMentorChrome(session.user.id);
    stats = [
      gatedStat(t, t("stats.activeMentees"), chrome.activeMentees, t("stats.paired"), "mentorship"),
      { label: t("stats.pendingVideoReviews"), value: chrome.pendingVideoReviews, hint: t("stats.reviewTarget") },
      gatedStat(t, t("stats.meetingsThisWeek"), chrome.scheduledMeetingsThisWeek, t("stats.monSun"), "mentorship"),
      gatedStat(t, t("stats.formsDue"), chrome.qProgressFormsDue, t("stats.metSinceLastForm"), "mentorship"),
    ];
    todos = await getMentorTodos(t, session.user.id);
  } else if (role === "observer") {
    const chrome = await getObserverChrome(session.user.id);
    stats = [
      gatedStat(t, t("stats.leadingActive"), chrome.leadingActive, t("stats.assignedToMe"), "observation"),
      gatedStat(t, t("stats.pendingObserverForms"), chrome.pendingObserverForm, t("stats.iOwe"), "observation"),
      gatedStat(t, t("stats.awaitingSignOff"), chrome.awaitingSignOff, t("stats.postFormIn"), "observation"),
    ];
    todos = await getObserverTodos(t, session.user.id);
  } else if (role === "member") {
    // spec 172: a member has no records of her own here; her work is her
    // training duties and, for an ASCEND participant, her programme items.
    // A failed read leaves her Home without them, not broken.
    todos = await programmeTodos(t, session.user.id, when).catch(() => []);
  } else {
    // teacher
    const chrome = await getTeacherChrome(session.user.id);
    stats = [
      { label: t("stats.myUploads"), value: chrome.myUploads7d, hint: t("stats.last7Days") },
      gatedStat(t, t("stats.pendingPre"), chrome.pendingPre, t("stats.needsReflection"), "observation"),
      gatedStat(t, t("stats.awaitingVideo"), chrome.awaitingVideo, t("stats.readyToUpload"), "observation"),
      { label: t("stats.openQuizzes"), value: chrome.openQuizzes, hint: t("stats.notYetTaken") },
    ];
    // Plus the staff and participant items of a teacher who is also a trainer or an ASCEND participant (none for a plain teacher).
    todos = [...(await getTeacherTodos(t, session.user.id)), ...(await programmeTodos(t, session.user.id, when).catch(() => []))];
  }

  // Where "Continue learning" leads: the next lesson, reading, quiz or SCORM module she can open
  // (lib/learning/progress.ts). A failure falls back to the old card, which links to /rtt.
  const next = role === "teacher" ? await nextActivity(db, { id: session.user.id, role }).catch(() => null) : null;

  // Her own next fortnight and latest feedback (lib/learning/home.ts); a failed read leaves the cards out, not Home broken.
  const learner = role === "teacher" || role === "member";
  const homeSessions = learner ? await upcomingSessions(db, { id: session.user.id, role }, new Date()).catch(() => []) : [];
  const homeFeedback = learner ? await recentFeedback(db, session.user.id).catch(() => []) : [];

  // Best-effort dashboard view audit (does not block render on failure).
  void recordAudit({
    action: "dashboard.viewed",
    entityType: "dashboard",
    entityId: role,
    // role is "member" for a login whose teacher (mentor) record is inactive (BQ-20): say why.
    metadata: session.user.recordInactive ? { role, recordInactive: true } : { role },
  });

  // In IST, not UTC: see ./greeting.ts.
  const greeting = tDash(greetingKey(new Date()));

  const firstName = name.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.|Mohd\.)\s+/i, "").split(/\s+/)[0];

  // The role by name, in the viewer's language (role.*): this printed the raw
  // slug, "super admin", in every locale.
  const roleLabel = tRole.has(role) ? tRole(role) : role.replace("_", " ");

  // The phase that contains today, by date. Falls back to null -- and the
  // subtitle then simply omits the phase -- rather than guessing, because a
  // programme with no dated phase has no current phase to report.
  const [currentPhase] = await db
    .select({ label: phases.label })
    .from(phases)
    .where(
      and(
        eq(phases.programmeId, RTT_PROGRAMME_ID),
        isNotNull(phases.startDate),
        lte(phases.startDate, new Date()),
        or(isNull(phases.endDate), gte(phases.endDate, new Date())),
      ),
    )
    .orderBy(desc(phases.sequence))
    .limit(1);

  // FieldMap is only meaningful for programme + super admins.
  const showFieldMap = role === "super_admin" || role === "programme_admin";
  const fieldMapSchools = showFieldMap ? await getFieldMapSchools() : [];
  // The programme filter is ?programme=<id> (or "all"); anything else is the default.
  const asked = (await searchParams)?.programme;
  // Best effort, like the programme to-dos: a failed read drops the panel, never the admin's Home.
  const panel = showFieldMap ? await programmePanel(db, typeof asked === "string" ? asked : undefined).catch(() => null) : null;
  // Render only from here: the quick actions' and the Continue card's labels,
  // existing keys wherever the words are the same.
  const tNav = await getTranslations("nav");
  const tTeaching = await getTranslations("teaching");
  const tVideo = await getTranslations("video");
  const tRtt = await getTranslations("rtt");

  return (
    <div>
      <div className="page-header">
        {/* The date line (and the phase and role) over the greeting, as the
            Goldenmile Home has it. */}
        <p style={{ margin: 0, fontSize: 13, color: "var(--slate)" }}>
          {/* The phase comes from the phases table, by date.
              This line used to read "Term 2 Week 7 of 12 · RTT Phase 2" for every
              user on every date, hardcoded -- so the dashboard confidently
              reported a programme position that was fixed at whatever was true on
              the day it was typed, and would still say Week 7 in the middle of
              Phase 3 two years later.

              The phase IS derivable: phases carries start_date and end_date.
              "Term 2 Week 7 of 12" is NOT -- the terms table has a name and a
              sequence and no dates at all, so there is nothing to compute a week
              number from. Rather than swap one invented number for another, that
              half is dropped. */}
          {t("subtitle", {
            date: new Date().toLocaleDateString(intl, {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              // The programme's date, not the server process's (same clock as the greeting).
              timeZone: PROGRAMME_TIME_ZONE,
            }),
            hasPhase: currentPhase ? "yes" : "no",
            // The phase's label is data (the phases table), shown as stored.
            phase: currentPhase?.label ?? "",
            showRole: role === "teacher" ? "no" : "yes",
            role: roleLabel,
          })}
        </p>
        <h1
          style={{
            margin: "10px 0 0",
            fontFamily: "var(--serif)",
            fontWeight: 500,
            fontSize: "clamp(27px, 4vw, 36px)",
            lineHeight: 1.15,
            letterSpacing: "-0.01em",
            color: "var(--navy)",
            textWrap: "balance",
          }}
        >
          {t("headline", { greeting, name: firstName })}
        </h1>
      </div>

      <div className="page-body" style={{ display: "grid", gap: "clamp(16px, 2vw, 24px)" }}>
        {/* A teacher's everyday starting points: pages she already has, one
            tap from Home. */}
        {role === "teacher" ? (
          <QuickActions
            t={t}
            tNav={tNav}
            planLabel={tTeaching("sessions.planTitle")}
            uploadLabel={tVideo("sessionVideos.upload")}
          />
        ) : null}

        {/* One card, the counts side by side inside it -- none for a role with no counts (a member). */}
        {stats.length ? (
          <section className="card card-hi" style={{ padding: "14px 20px" }} data-tour="home-counts">
            <div
              style={{
                display: "grid",
                // The prototype's 140px + 24px: one column at 360, 2x2 at 390.
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 140px), 1fr))",
                gap: "12px 24px",
              }}
            >
              {stats.map((s) => (
                <div key={s.label} style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, color: "var(--slate-2)" }}>{s.label}</div>
                  <div style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2, marginTop: 4, color: "var(--navy)", fontVariantNumeric: "tabular-nums" }}>
                    {s.value}
                  </div>
                  {s.hint ? (
                    <div style={{ fontSize: 12, color: "var(--slate-3)", marginTop: 2 }}>{s.hint}</div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* A participant's workbook (spec 174): nothing for anyone without one. */}
        {learner ? <WorkbookCard userId={session.user.id} /> : null}
        {learner ? <PhotoCard userId={session.user.id} /> : null}

        {/* Stacked below 768 px: an inline "1.4fr 1fr" held on a phone too. */}
        <section className="gml-home-band grid grid-cols-1 gap-[18px] md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <article className="card card-hi" data-tour="home-tasks">
            <header style={{ padding: "18px 20px 12px" }}>
              <h2 style={{ fontFamily: "var(--serif)", fontSize: 21, fontWeight: 500, color: "var(--navy)" }}>
                {role === "teacher" ? tDash("whatsNext") : tDash("today")}
              </h2>
              <div style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 4 }}>
                {role === "teacher" ? t("queueTeacher") : t("queueOthers")}
              </div>
            </header>
            <div style={{ padding: "0 8px 8px", display: "flex", flexDirection: "column", gap: 0 }}>
              {todos.length === 0 ? (
                <div style={{ padding: "4px 8px 8px", fontSize: 14, color: "var(--ink-3)" }}>
                  {t("nothingPending")}
                </div>
              ) : (
                todos.map((todo) => <TodoRow key={todo.id ?? todo.href + todo.text} text={todo.text} href={todo.href} />)
              )}
            </div>
          </article>

          {/* Stretched, so its one card ends level with the to-do card. */}
          <div style={{ display: "grid", gap: 18, alignContent: "stretch", minWidth: 0 }}>
            {role === "teacher" ? (
              <ContinueLearning t={t} title={currentPhase?.label ?? tNav("rttTraining")} button={tRtt("result.continue")} next={next} />
            ) : null}
            {role === "super_admin" || role === "programme_admin" ? <AdminQuickActions t={t} tNav={tNav} tDash={tDash} /> : null}
          </div>
        </section>

        {learner && (role === "teacher" || homeSessions.length > 0 || homeFeedback.length > 0) ? (
          <HomeLearning t={t} sessions={homeSessions} feedback={homeFeedback} when={when} />
        ) : null}

        {panel ? <ProgrammesPanel t={t} panel={panel} /> : null}

        {showFieldMap ? <FieldMapSection schools={fieldMapSchools} /> : null}

        {role === "teacher" ? await myTeachingCard(session.user.id) : null}

        {/* Last on the page, for every role. */}
        <article className="card card-hi">
          <header style={{ padding: "18px 20px 10px" }}>
            <h2 style={{ fontFamily: "var(--serif)", fontSize: 21, fontWeight: 500, color: "var(--navy)" }}>
              {tDash("confidentiality")}
            </h2>
            <div style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 4 }}>
              {tDash("reminderForViewer")}
            </div>
          </header>
          <div style={{ padding: "0 20px 18px" }}>
            {/* What is true. This said "downloads are disabled": playback
                links are bearer URLs that work until they expire, and the
                anti-download guard deters rather than prevents. */}
            <p style={{ fontSize: 14, color: "var(--ink-2)", lineHeight: 1.55, margin: 0 }}>
              {t("confidentialityNote")}
            </p>
            <Link
              href="/inbox"
              style={{ fontSize: 14, fontWeight: 600, color: "var(--teal-deep)", display: "inline-block", marginTop: 12 }}
            >
              {t("notificationsLink")}
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}

function TodoRow({ text, href }: { text: string; href: string }) {
  return (
    <Link
      href={href}
      className="gml-row-link"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "14px 12px",
        borderTop: "1px solid var(--paper-2)",
        fontSize: 14,
        fontWeight: 600,
        color: "var(--ink)",
        textDecoration: "none",
      }}
    >
      <span
        aria-hidden="true"
        style={{ flex: "none", display: "grid", placeItems: "center", width: 36, height: 36, borderRadius: 9, background: "var(--teal-tint-2)", color: "var(--teal-deep)" }}
      >
        <Icon name="checkSq" size={18} stroke={1.7} />
      </span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{text}</span>
      <span aria-hidden="true" style={{ flex: "none", display: "inline-flex", color: "var(--teal-deep)" }}>
        <Icon name="arrow" size={16} stroke={1.8} />
      </span>
    </Link>
  );
}

/** Home's quick actions for a teacher: links to pages she already has. */
function QuickActions({ t, tNav, planLabel, uploadLabel }: { t: Translate; tNav: Translate; planLabel: string; uploadLabel: string }) {
  const actions = [
    { href: "/teaching/sessions", icon: "calPlus", label: planLabel, primary: true },
    { href: "/teaching/classes", icon: "school", label: tNav("classes") },
    { href: "/teaching/sessions", icon: "checkSq", label: t("quick.markAttendance") },
    { href: "/teaching/progress", icon: "chart", label: tNav("studentProgress") },
    { href: "/uploads", icon: "upload", label: uploadLabel },
  ];
  return (
    <nav aria-label={t("quick.label")}>
      <ul
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))",
          gap: 12,
        }}
      >
        {actions.map((a) => (
          <li key={a.label} style={{ minWidth: 0 }}>
            <Link
              href={a.href}
              className={a.primary ? "gml-tile gml-tile-primary" : "gml-tile"}
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 14,
                minHeight: 96,
                height: "100%",
                padding: "14px 16px",
                borderRadius: 12,
                border: `1px solid ${a.primary ? "var(--teal)" : "var(--line)"}`,
                background: a.primary ? "var(--teal)" : "var(--card-hi)",
                color: a.primary ? "#ffffff" : "var(--ink)",
                fontSize: 14,
                lineHeight: 1.3,
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  display: "grid",
                  placeItems: "center",
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  background: a.primary ? "rgba(255, 255, 255, 0.16)" : "var(--teal-tint-2)",
                  color: a.primary ? "#ffffff" : "var(--teal-deep)",
                }}
              >
                <Icon name={a.icon} size={18} stroke={1.7} />
              </span>
              <span>{a.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * An administrator's quick actions (the Goldenmile admin Home): the pages
 * they reach most, each one already in their menu, under its menu label
 * (Approvals reads as the action, "Review approvals").
 */
function AdminQuickActions({ t, tNav, tDash }: { t: Translate; tNav: Translate; tDash: Translate }) {
  const actions = [
    { href: "/approvals", icon: "approvals", label: tDash("reviewApprovals"), primary: true },
    { href: "/repo/schools", icon: "school", label: tNav("schoolsClasses") },
    { href: "/admin/users", icon: "userPlus", label: tNav("peopleAccounts") },
    { href: "/admin/data/rtt-attendance", icon: "table", label: tNav("trainingAttendance") },
    { href: "/progress/students", icon: "chart", label: tNav("studentProgress") },
    { href: "/admin", icon: "grid", label: tNav("allTables") },
  ];
  return (
    <article className="card card-hi" data-tour="home-quick">
      <header style={{ padding: "18px 20px 6px" }}>
        <h2 style={{ fontFamily: "var(--serif)", fontSize: 21, fontWeight: 500, color: "var(--navy)" }}>{t("quick.label")}</h2>
      </header>
      <nav aria-label={t("quick.label")} style={{ padding: "10px 20px 20px" }}>
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 10,
          }}
        >
          {actions.map((a) => (
            <li key={a.href} style={{ minWidth: 0 }}>
              <Link
                href={a.href}
                className={a.primary ? "gml-tile gml-tile-primary" : "gml-tile"}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: 12,
                  minHeight: 84,
                  height: "100%",
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: `1px solid ${a.primary ? "var(--teal)" : "var(--line)"}`,
                  background: a.primary ? "var(--teal)" : "var(--card-hi)",
                  color: a.primary ? "#ffffff" : "var(--ink)",
                  fontSize: 13.5,
                  fontWeight: 600,
                  textDecoration: "none",
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    display: "grid",
                    placeItems: "center",
                    width: 30,
                    height: 30,
                    borderRadius: 8,
                    background: a.primary ? "rgba(255, 255, 255, 0.16)" : "var(--teal-tint-2)",
                    color: a.primary ? "#ffffff" : "var(--teal-deep)",
                  }}
                >
                  <Icon name={a.icon} size={16} stroke={1.7} />
                </span>
                <span style={{ overflowWrap: "anywhere" }}>{a.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </article>
  );
}

/** The navy "Continue learning" card: the current RTT phase, and the way back in. */
const NEXT_KEY = { lesson: "nextLesson", reading: "nextReading", quiz: "nextQuiz", scorm: "nextScorm" } as const;

function ContinueLearning({
  t,
  title,
  button,
  next,
}: {
  t: Translate;
  title: string;
  button: string;
  next: Awaited<ReturnType<typeof nextActivity>>;
}) {
  const target = next && next !== "done" ? next : null;
  // "done" is not "100% complete": it says only that nothing is left to open in the subjects she is shown.
  const heading = target ? target.title : next === "done" ? t("continue.allDone") : title;
  const sub = target
    ? `${t(`continue.${NEXT_KEY[target.kind]}`)} · ${t("continue.inSubject", { subject: target.subjectName })}`
    : next === "done"
      ? t("continue.allDoneHint")
      : null;
  return (
    <article
      data-tour="home-continue"
      style={{
        position: "relative",
        overflow: "hidden",
        display: "grid",
        // Continue sits at the bottom when the band is taller than the card.
        gridTemplateRows: sub ? "auto auto auto 1fr" : "auto auto 1fr",
        gap: 10,
        padding: "18px 20px 20px",
        borderRadius: 12,
        background: "var(--navy)",
        color: "#ffffff",
      }}
    >
      <div style={{ fontSize: 11.5, letterSpacing: "0.12em", textTransform: "uppercase", color: "#afc0db" }}>{t("continue.label")}</div>
      {/* The current phase's label is data (the phases table), shown as stored. */}
      <div style={{ fontFamily: "var(--serif)", fontSize: 24, fontWeight: 500, lineHeight: 1.2, overflowWrap: "anywhere" }}>
        {heading}
      </div>
      {sub ? <div style={{ fontSize: 13, color: "#afc0db", position: "relative" }}>{sub}</div> : null}
      <svg viewBox="0 0 400 90" preserveAspectRatio="none" aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, bottom: 0, width: "100%", height: 90, pointerEvents: "none" }}>
        <path d="M0 70 L60 40 L100 58 L170 18 L230 60 L290 34 L350 62 L400 44 L400 90 L0 90 Z" fill="rgba(255,255,255,0.05)" />
      </svg>
      <div style={{ position: "relative", marginTop: 6, alignSelf: "end" }}>
        <Link href={target?.href ?? "/rtt"} className="btn" style={{ background: "#ffffff", color: "var(--navy)", borderColor: "#ffffff" }}>
          {button}
          <Icon name="arrow" size={16} stroke={1.8} />
        </Link>
      </div>
    </article>
  );
}
