import "server-only";
import { and, eq, inArray, notInArray, or, type SQL } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@gml/db";
import {
  learningMedia,
  mentorMeetings,
  mentorPairings,
  observationCycles,
  sessions,
  videoSubmissions,
  workbookReleases,
  workbookVersionMedia,
} from "@gml/db/schema";
import { LEGACY_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
import { lessonVideoAccess, lessonVideoRow } from "./rtt/lesson-video";
import { modeOf, participantWork, trainerWorkbookAccess } from "./workbook/access";
import {
  activeGrant,
  cycleVisibility,
  isAdmin,
  menteeTeacherIds as menteeTeacherIdsIn,
  mentorIdFor as mentorIdIn,
  pairingVisibility,
  teacherIdFor as teacherIdIn,
  type Actor,
  type Db,
} from "./visibility";

/**
 * Object-level authorization.
 *
 * The app enforced ROLE but never OWNERSHIP. A role check answers "may a mentor
 * do this kind of thing"; it never asked "is this mentor's mentee". The schema
 * has carried the answer all along -- observation_cycles.observer_id and
 * .teacher_id, mentor_pairings.mentor_id and .teacher_id,
 * video_submissions.submitted_by_user_id -- and no code read it. So any
 * authenticated user could open any observation cycle, submit its forms, sign
 * it off, log meetings against any mentorship pairing, and play any video in
 * the programme from a guessed UUID.
 *
 * WHY notFound() AND NOT redirect("/forbidden"):
 * a role failure is honestly a 403 -- "you lack the role" -- and saying so
 * leaks nothing. An ownership failure is different: answering 403 for
 * /observation/<uuid> confirms that uuid names a real cycle, which is exactly
 * the enumeration signal we are trying to remove. Unauthorised rows must be
 * indistinguishable from absent ones.
 *
 * Each helper RETURNS the row it authorised, so call sites replace their
 * existing SELECT rather than paying for a second round-trip.
 */

// Ownership lookups and list predicates live in lib/visibility.ts, which takes
// the database as a parameter so the behaviour suite can execute them. These
// are the same functions bound to the app's db; every existing import of
// cycleVisibilityFilter / pairingVisibilityFilter / actorFrom is unchanged.
export type { Actor } from "./visibility";
export { actorFrom } from "./visibility";

const teacherIdFor = (actor: Actor) => teacherIdIn(db, actor);
const mentorIdFor = (actor: Actor) => mentorIdIn(db, actor);
const menteeTeacherIds = (mentorId: string) => menteeTeacherIdsIn(db, mentorId);

/**
 * Every id these helpers take arrives from a URL segment or a form body.
 *
 * Postgres raises 22P02 ("invalid input syntax for type uuid") when a
 * non-uuid string is compared against a uuid column, which surfaces as an
 * unhandled exception -- a 500, or a blank page before this codebase had any
 * error boundary. /observation/not-a-uuid did exactly that, on the same helper
 * whose entire design principle is that an unauthorised row must be
 * indistinguishable from an absent one. A 500 is very distinguishable.
 *
 * A malformed id cannot name a row, so notFound() is both the safe answer and
 * the correct one.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The same test, for callers that answer a malformed id themselves. */
export function isUuid(id: unknown): id is string {
  return typeof id === "string" && UUID_RE.test(id);
}

function assertUuid(id: string): void {
  if (!UUID_RE.test(id)) notFound();
}

/**
 * Authorise access to an observation cycle.
 *
 *   admin    -> any cycle
 *   observer -> cycles where they are the assigned observer
 *   teacher  -> cycles about them
 *   mentor   -> cycles about a teacher they are actively paired with
 */
export async function assertCanAccessCycle(actor: Actor, cycleId: string) {
  assertUuid(cycleId);
  const [cycle] = await db
    .select()
    .from(observationCycles)
    .where(eq(observationCycles.id, cycleId))
    .limit(1);
  if (!cycle) notFound();
  if (isAdmin(actor)) return cycle;

  if (actor.role === "observer" && cycle.observerId === actor.id) return cycle;

  if (actor.role === "teacher") {
    const tid = await teacherIdFor(actor);
    if (tid && tid === cycle.teacherId) return cycle;
  }

  if (actor.role === "mentor") {
    const mid = await mentorIdFor(actor);
    if (mid) {
      const [pair] = await db
        .select({ id: mentorPairings.id })
        .from(mentorPairings)
        .where(
          and(
            eq(mentorPairings.mentorId, mid),
            eq(mentorPairings.teacherId, cycle.teacherId),
            eq(mentorPairings.status, "active"),
          ),
        )
        .limit(1);
      if (pair) return cycle;
    }
  }

  notFound();
}

/**
 * Authorise access to a mentorship pairing.
 *
 *   admin    -> any pairing
 *   mentor   -> pairings they own
 *   teacher  -> pairings they are the mentee of
 *   observer -> denied; observers have no mentorship role
 */
export async function assertCanAccessPairing(actor: Actor, pairingId: string) {
  assertUuid(pairingId);
  const [pairing] = await db
    .select()
    .from(mentorPairings)
    .where(eq(mentorPairings.id, pairingId))
    .limit(1);
  if (!pairing) notFound();
  if (isAdmin(actor)) return pairing;

  if (actor.role === "mentor") {
    const mid = await mentorIdFor(actor);
    if (mid && mid === pairing.mentorId) return pairing;
  }

  if (actor.role === "teacher") {
    const tid = await teacherIdFor(actor);
    if (tid && tid === pairing.teacherId) return pairing;
  }

  notFound();
}

/**
 * Whether a pairing's record is closed: completed or ended. Its meetings,
 * forms, commitments and videos stay readable; nothing is added or changed.
 * 'complete' used to close nothing, so records kept arriving on a finished
 * mentorship (FR-12). 'paused' is not closed: it resumes.
 */
export function pairingClosed(pairing: { status: string }): boolean {
  return pairing.status === "complete" || pairing.status === "ended";
}

/**
 * May `actor` attach videos to, open and list the videos of, this classroom
 * session? The session's own teacher, and programme administrators.
 *
 * That is the line the Repository draws for a teacher's sessions
 * (lib/teaching/visibility.ts): a colleague's session is a 404, so is its
 * video. Mentors and observers keep the programme-wide session list but not
 * children's classroom videos. A malformed or unknown id names nothing: false.
 */
export async function sessionVideoAccess(actor: Actor, sessionId: string): Promise<boolean> {
  if (!UUID_RE.test(sessionId)) return false;
  const [row] = await db.select({ teacherId: sessions.teacherId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!row) return false;
  if (isAdmin(actor)) return true;
  if (actor.role !== "teacher") return false;
  const tid = await teacherIdFor(actor);
  return tid !== null && tid === row.teacherId;
}

/**
 * THE UPLOADER SHORTCUT, and who still holds it.
 *
 * Your own upload is yours to open, list and play without a section password
 * (see the gate notes below) -- while you still hold a role that owns the
 * surface it was made on. Every page that uploads or shows a video (/uploads,
 * /videos and its Upload button, /observation, /mentorship, /rtt) admits the
 * legacy roles only (LEGACY_ROLES, proxy.ts). A teacher or mentor whose own
 * record is deactivated but who keeps her login through a programme role is
 * `member` (BQ-20, approved as AP-C: an inactive record denies that record's
 * surfaces; area 1 C.3 closes /videos and /uploads to her). So every video she
 * uploaded there closes with her record -- a lesson recording she filed as
 * `generic`, attached to nothing, included -- and the context checks below
 * decide for her as for anyone else, and refuse a member.
 *
 * The one video the plan leaves a member is the WhatsApp clip she sends,
 * credited to her and attached to nothing (decisions.md BQ-20; area 1 C.2):
 * `generic`, source `whatsapp`, admin-and-sender. That is all a non-legacy
 * uploader keeps. The row does not record the role she sent it as, so a
 * WhatsApp clip that stayed generic while she was still a teacher (no code, or
 * a code refused) is kept with it.
 *
 * One rule, in all four places -- the single-video check, the gate, the list
 * predicate and the locked-section scope -- so a list never offers a video the
 * single-video check would refuse.
 */
type OwnUpload = { contextType: string; source: string; submittedByUserId: string | null };

function uploaderKeeps(actor: Actor, video: OwnUpload): boolean {
  if (!video.submittedByUserId || video.submittedByUserId !== actor.id) return false;
  return hasAnyRole(actor.role, LEGACY_ROLES) || (video.contextType === "generic" && video.source === "whatsapp");
}

/** uploaderKeeps as a WHERE predicate: the actor's own uploads that she still holds. */
function ownUploadsKept(actor: Actor): SQL {
  const own = eq(videoSubmissions.submittedByUserId, actor.id);
  if (hasAnyRole(actor.role, LEGACY_ROLES)) return own;
  return and(own, eq(videoSubmissions.contextType, "generic"), eq(videoSubmissions.source, "whatsapp")) as SQL;
}

/**
 * Authorise access to a video submission.
 *
 * Videos are the most sensitive surface here -- mentorship meeting recordings
 * and mentee quarterly videos live in the same table as cohort-wide
 * teach-backs. Access resolves through whatever the clip is ATTACHED to,
 * because context_id deliberately carries no foreign key.
 */
export async function assertCanAccessVideo(actor: Actor, videoId: string) {
  assertUuid(videoId);
  const [video] = await db
    .select()
    .from(videoSubmissions)
    .where(eq(videoSubmissions.id, videoId))
    .limit(1);
  if (!video) notFound();
  if (isAdmin(actor)) return video;

  // Your own upload, whatever it is attached to, while you hold its surface.
  if (uploaderKeeps(actor, video)) return video;

  switch (video.contextType) {
    case "observation_cycle":
      if (video.contextId) {
        // notFound()s from inside if the actor may not see the cycle.
        await assertCanAccessCycle(actor, video.contextId);
        return video;
      }
      break;

    case "mentee_quarterly":
      if (video.contextId) {
        await assertCanAccessPairing(actor, video.contextId);
        return video;
      }
      break;

    case "mentor_meeting":
      if (video.contextId) {
        const [meeting] = await db
          .select({ pairingId: mentorMeetings.pairingId })
          .from(mentorMeetings)
          .where(eq(mentorMeetings.id, video.contextId))
          .limit(1);
        if (meeting) {
          await assertCanAccessPairing(actor, meeting.pairingId);
          return video;
        }
      }
      break;

    case "teach_back":
      // Teach-backs are a cohort activity reviewed by mentors and observers.
      if (hasAnyRole(actor.role, ["mentor", "observer"])) return video;
      break;

    case "classroom_session":
      // The session's own teacher, whoever uploaded the clip.
      if (video.contextId && (await sessionVideoAccess(actor, video.contextId))) return video;
      break;

    default:
      // generic carries no ownership edge we can verify, so it stays
      // admin-or-submitter only (uploaderKeeps says which submitters).
      // Widen deliberately, never by default.
      break;
  }

  // Deliberate widenings, for a `generic` video only, so none can open any other context: one an
  // RTT lesson carries, for whoever is shown that lesson's subject (lib/rtt/lesson-video.ts), and one
  // the ASCEND workbook shows her, as a participant or as a trainer of the cohort (below).
  if (
    video.contextType === "generic" &&
    ((await lessonVideoAccess(db, actor, video.id)) || (await workbookVideoAccess(db, actor.id, video.id)) || (await workbookTrainerVideoAccess(db, actor.id, video.id)))
  )
    return video;

  notFound();
}

/**
 * May `userId` play this video because the workbook shows it to her? Only through a media record with approved rights, in the
 * version of an activity she sees now as a participant who works on it or reads it (a withdrawn enrolment plays nothing), and
 * only a video fit to be learning material (the lesson-video rule: generic, uploaded by an administrator, not from WhatsApp).
 */
export async function workbookVideoAccess(db: Db, userId: string, videoSubmissionId: string): Promise<boolean> {
  if (!isUuid(userId) || !isUuid(videoSubmissionId)) return false;
  const uses = await db
    .select({ versionId: workbookVersionMedia.versionId })
    .from(learningMedia)
    .innerJoin(workbookVersionMedia, eq(workbookVersionMedia.mediaId, learningMedia.id))
    .where(and(eq(learningMedia.videoSubmissionId, videoSubmissionId), eq(learningMedia.rightsStatus, "approved")));
  if (!uses.length || !(await lessonVideoRow(db, videoSubmissionId))) return false;
  const versions = new Set(uses.map((u) => u.versionId));
  // Who may play it needs no content, so no definition is read.
  return (await participantWork(db, userId)).some((w) => {
    const mode = modeOf(w);
    return mode !== null && mode !== "own" && versions.has(w.versionId);
  });
}

/**
 * Approval C: may `userId` play this video as a trainer? Only with the setting on, a trainer's role live today for a cohort
 * whose release shows it (trainerWorkbookAccess), approved rights and a video fit to be material.
 */
export async function workbookTrainerVideoAccess(db: Db, userId: string, videoSubmissionId: string): Promise<boolean> {
  if (process.env.WORKBOOK_TRAINER_ACCESS !== "on" || !isUuid(userId) || !isUuid(videoSubmissionId)) return false;
  const releases = await db
    .select({ activityId: workbookReleases.activityId, cohortId: workbookReleases.cohortId })
    .from(learningMedia)
    .innerJoin(workbookVersionMedia, eq(workbookVersionMedia.mediaId, learningMedia.id))
    .innerJoin(workbookReleases, eq(workbookReleases.versionId, workbookVersionMedia.versionId))
    .where(and(eq(learningMedia.videoSubmissionId, videoSubmissionId), eq(learningMedia.rightsStatus, "approved")));
  if (!releases.length || !(await lessonVideoRow(db, videoSubmissionId))) return false;
  for (const r of releases) if (await trainerWorkbookAccess(db, userId, r.activityId, r.cohortId)) return true;
  return false;
}

/**
 * WHERE predicate scoping a video LIST to what `actor` may see.
 *
 * Returns undefined for admins (no restriction). This must be ANDed into the
 * query rather than filtered in JS: /videos previously selected every row in
 * the table with no user predicate at all, so a teacher could page through the
 * entire programme's mentorship recordings.
 */
export async function videoVisibilityFilter(actor: Actor): Promise<SQL | undefined> {
  if (isAdmin(actor)) return undefined;

  const clauses: SQL[] = [ownUploadsKept(actor)];

  const cycleScope = (ids: string[]): SQL | undefined =>
    ids.length
      ? (and(
          eq(videoSubmissions.contextType, "observation_cycle"),
          inArray(videoSubmissions.contextId, ids),
        ) as SQL)
      : undefined;

  if (actor.role === "observer") {
    const rows = await db
      .select({ id: observationCycles.id })
      .from(observationCycles)
      .where(eq(observationCycles.observerId, actor.id));
    const scoped = cycleScope(rows.map((r) => r.id));
    if (scoped) clauses.push(scoped);
    clauses.push(eq(videoSubmissions.contextType, "teach_back"));
  }

  if (actor.role === "teacher") {
    const tid = await teacherIdFor(actor);
    if (tid) {
      const rows = await db
        .select({ id: observationCycles.id })
        .from(observationCycles)
        .where(eq(observationCycles.teacherId, tid));
      const scoped = cycleScope(rows.map((r) => r.id));
      if (scoped) clauses.push(scoped);

      // The clips attached to her sessions, whoever uploaded them. A subquery,
      // not an id list: a teacher can have a year of sessions.
      clauses.push(
        and(
          eq(videoSubmissions.contextType, "classroom_session"),
          inArray(videoSubmissions.contextId, db.select({ id: sessions.id }).from(sessions).where(eq(sessions.teacherId, tid))),
        ) as SQL,
      );
    }
  }

  if (actor.role === "mentor") {
    const mid = await mentorIdFor(actor);
    if (mid) {
      const teacherIds = await menteeTeacherIds(mid);
      if (teacherIds.length) {
        const rows = await db
          .select({ id: observationCycles.id })
          .from(observationCycles)
          .where(inArray(observationCycles.teacherId, teacherIds));
        const scoped = cycleScope(rows.map((r) => r.id));
        if (scoped) clauses.push(scoped);
      }

      const pairIds = (
        await db
          .select({ id: mentorPairings.id })
          .from(mentorPairings)
          .where(eq(mentorPairings.mentorId, mid))
      ).map((r) => r.id);

      if (pairIds.length) {
        clauses.push(
          and(
            eq(videoSubmissions.contextType, "mentee_quarterly"),
            inArray(videoSubmissions.contextId, pairIds),
          ) as SQL,
        );

        const meetingIds = (
          await db
            .select({ id: mentorMeetings.id })
            .from(mentorMeetings)
            .where(inArray(mentorMeetings.pairingId, pairIds))
        ).map((r) => r.id);

        if (meetingIds.length) {
          clauses.push(
            and(
              eq(videoSubmissions.contextType, "mentor_meeting"),
              inArray(videoSubmissions.contextId, meetingIds),
            ) as SQL,
          );
        }
      }
    }
    clauses.push(eq(videoSubmissions.contextType, "teach_back"));
  }

  // The "own uploads" clause is always present, so this is never an empty OR.
  return clauses.length === 1 ? clauses[0] : (or(...clauses) as SQL);
}

// ── The section gate, on the video surfaces ─────────────────────────────────
//
// Mentorship recordings, mentee quarterly videos and observation evidence
// belong to the two gated sections. The rule (lib/visibility.ts,
// observationAccess; lib/gated-reads.ts) is that a surface serving their data
// OUTSIDE the section applies BOTH controls: the ownership predicate above, and
// a live grant for the section. /videos, /videos/[id], /api/media/playlist/[id]
// and /api/videos/[id]/event applied only the first, so a user who had not
// unlocked mentorship -- or whose grant had expired, or been revoked by
// rotating the password (the rotate route deletes the grant rows) -- could
// still list and stream the product's most sensitive recordings.
//
// Admins are gated too, as the section layouts gate them. One exemption, on
// purpose: your OWN upload. The uploader already holds the bytes, and /uploads
// links each teacher to her own videos without sending her through a
// password she may never have been given. The exemption lasts as long as the
// uploader holds the surface (uploaderKeeps, above): not for a kept login.
//
// Order at each call site: assertCanAccessVideo first (an unauthorised id is a
// 404), then the gate -- so a gate answer never confirms a row exists to
// someone who may not see it.

type VideoGateSlug = "mentorship" | "observation";

const GATED_VIDEO_CONTEXTS: Record<VideoGateSlug, string[]> = {
  mentorship: ["mentor_meeting", "mentee_quarterly"],
  observation: ["observation_cycle"],
};

/** The gated section a video's context belongs to, or null. */
export function videoGateSlug(contextType: string): VideoGateSlug | null {
  if (GATED_VIDEO_CONTEXTS.mentorship.includes(contextType)) return "mentorship";
  if (GATED_VIDEO_CONTEXTS.observation.includes(contextType)) return "observation";
  return null;
}

/**
 * The section `actor` must unlock before this video may be served, or null.
 * Call after assertCanAccessVideo, with the row it returned.
 */
export async function videoGateRequired(actor: Actor, video: OwnUpload): Promise<VideoGateSlug | null> {
  const slug = videoGateSlug(video.contextType);
  if (!slug) return null;
  if (uploaderKeeps(actor, video)) return null;
  return (await activeGrant(db, actor.id, slug)) ? null : slug;
}

/**
 * WHERE predicate hiding the videos of every gated section `actor` has not
 * unlocked (the own uploads she still holds excepted). undefined when both are
 * unlocked. ANDed into a video list independently of videoVisibilityFilter,
 * which is undefined for admins.
 */
export async function lockedVideoScope(actor: Actor): Promise<SQL | undefined> {
  const slugs = Object.keys(GATED_VIDEO_CONTEXTS) as VideoGateSlug[];
  const grants = await Promise.all(slugs.map((slug) => activeGrant(db, actor.id, slug)));
  const locked = slugs.filter((_, i) => !grants[i]).flatMap((slug) => GATED_VIDEO_CONTEXTS[slug]);
  if (locked.length === 0) return undefined;
  return or(ownUploadsKept(actor), notInArray(videoSubmissions.contextType, locked)) as SQL;
}

/**
 * WHERE predicate scoping an observation-cycle LIST to what `actor` may see.
 *
 * The mirror of assertCanAccessCycle, for the list surface. /observation
 * selected every cycle in the programme with a WHERE built only from the
 * ?status= and ?kind= chips, so any user holding the observation section
 * password -- which is how a teacher is let in to view her OWN cycle -- was
 * served 80 rows of other teachers' names, subjects, evaluative cycle kinds and
 * real cycle UUIDs. The detail page at the far end of each of those links was
 * already guarded; the list was not.
 *
 * The section gate cannot substitute for this: it is one shared rotatable
 * password per section and answers "may you enter", never "whose rows". A
 * surface OUTSIDE the section needs both -- see observationAccess() in
 * lib/visibility.ts and the reads in lib/gated-reads.ts.
 *
 * Must be ANDed into the query. Filtering in JS would still transfer every row
 * out of Postgres and would leave the GROUP BY chip counts unscoped -- the same
 * half-fix /videos had to correct once already.
 */
export async function cycleVisibilityFilter(actor: Actor): Promise<SQL | undefined> {
  return cycleVisibility(db, actor);
}

/**
 * WHERE predicate scoping a mentorship-pairing LIST to what `actor` may see.
 *
 * The mirror of assertCanAccessPairing. /mentorship had the same defect as
 * /observation: the detail page refuses to show a teacher anyone else's
 * pairing, while the list showed her all of them -- every mentor's name and
 * base location, every mentee's name, meeting counts and last-meeting dates.
 *
 * Observers are denied outright rather than given a narrow scope, matching
 * assertCanAccessPairing: observers have no role in mentorship at all.
 */
export async function pairingVisibilityFilter(actor: Actor): Promise<SQL | undefined> {
  return pairingVisibility(db, actor);
}

