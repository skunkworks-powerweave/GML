// What a cohort is given (spec 174; plan E3, E4): releases, their tasks,
// exemptions and a participant's own move to a newer version.
//
// Every function here is for programme_admin and super_admin only, checked
// inside it and audited in its transaction, except `moveToNewVersion`, which is
// the participant's own and writes no audit row.
//
// A release and its task say the same thing (cohort, review, due date, open or
// closed): both change in one transaction, the task first. Locks, in order:
// content (module, then activity), the release's turn (`releaseTurn`: shared to
// write work, alone to change the release), then that of _post/030: task,
// attempt, enrolment, the attempts' advisory lock, release, progress. A confirm
// activity has no task or attempt: her progress row is what a move of version and a
// write take turns on.

import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import {
  ascendParticipants,
  ASCEND_PROGRAMME_ID,
  assignmentSubmissions,
  assignments,
  cohorts,
  learningMedia,
  programmeEnrolments,
  teachers,
  workbookActivities,
  workbookActivityVersions,
  workbookModules,
  workbookProgress,
  workbookReleases,
} from "@gml/db/schema";
import { fieldsOf, mediaIds, moveAnswers, textFor, type Activity, type Answers } from "@gml/shared/workbook";
import { istDayRange, keepStoredPrecision, parseAdminDate, toIstDate } from "@/admin/dates";
import { isUuid } from "@/lib/ids";
import { notifyLocalized } from "@/lib/notify-localized";
import { matchKey, personal } from "../programmes/names";
import type { Actor, Db } from "../visibility";
import { definitionsOf, isOpenStatus, workbookAccess, type AttemptRow } from "./access";
import { asAdmin, audit, ids, line, lockContent, NO_KEY_UPDATE, policyOf, refuse, sessionPhaseOf, type AdminRefused } from "./curriculum";
import { AGAIN, keepCopy, releaseTurn, startedProgress, type Tx } from "./draft";
import { refused, safely, type Refused } from "./errors";
import { attemptFiles, takesFiles } from "./files";
import { carriesPaperMark, PAPER_MARK, paperDone } from "./paper";
import { stateOf } from "./state";

type More = { activityId?: string };
type Policy = ReturnType<typeof policyOf>;

export type ReleaseItem = {
  activityId: string;
  versionId: string;
  required: boolean;
  /** The next four default to what the activity offers; `opensAt` to now, `dueOn` to none. */
  position?: number;
  sessionPhase?: string | null;
  donePolicy?: string;
  opensAt?: string | null;
  dueOn?: string | null;
};

// ── what came in ────────────────────────────────────────────────────────────

const positionOf = (v: unknown, more: More = {}) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 32767 ? (v as number) : refuse("invalid", more));

/** A time as an administrator types it, India's where it names no zone; null when not given. */
function opensOf(v: unknown, more: More = {}): Date | null {
  if (v === undefined || v === null || v === "") return null;
  const d = typeof v === "string" ? parseAdminDate(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : refuse("invalid", more);
}

/** A calendar day, "YYYY-MM-DD"; null when not given. */
function dueOf(v: unknown, more: More = {}): string | null {
  if (v === undefined || v === null || v === "") return null;
  return typeof v === "string" && istDayRange(v) ? v.trim() : refuse("invalid", more);
}

const reasonOf = (v: unknown) => line(v, 240);

// ── locks and facts ─────────────────────────────────────────────────────────

async function lockCohort(tx: Tx, cohortId: string) {
  ids(cohortId);
  const [row] = await tx.select({ programmeId: cohorts.programmeId }).from(cohorts).where(eq(cohorts.id, cohortId)).for("share");
  if (row?.programmeId !== ASCEND_PROGRAMME_ID) refuse("bad_cohort");
}

/** To change a release: its turn, then its task, then the release itself. */
async function lockReleaseRows(tx: Tx, releaseId: string) {
  ids(releaseId);
  await releaseTurn(tx, releaseId, "alone");
  const [found] = await tx.select({ assignmentId: workbookReleases.assignmentId }).from(workbookReleases).where(eq(workbookReleases.id, releaseId));
  if (!found) refuse("not_found");
  if (found.assignmentId) await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, found.assignmentId)).for(NO_KEY_UPDATE);
  const [row] = await tx
    .select({ release: workbookReleases, opened: sql<boolean>`${workbookReleases.opensAt} <= now()` })
    .from(workbookReleases)
    .where(eq(workbookReleases.id, releaseId))
    .for("update");
  return row ?? refuse("not_found");
}

async function publishedVersion(tx: Tx, activityId: string, versionId: string, more: More = {}) {
  if (!isUuid(versionId)) refuse("invalid", more);
  const [v] = await tx
    .select({ id: workbookActivityVersions.id, versionNo: workbookActivityVersions.versionNo, publishedAt: workbookActivityVersions.publishedAt })
    .from(workbookActivityVersions)
    .where(and(eq(workbookActivityVersions.id, versionId), eq(workbookActivityVersions.activityId, activityId)));
  if (!v?.publishedAt) refuse("version_unknown", more);
  return { id: v.id, versionNo: v.versionNo, definition: (await definitionsOf(tx, [v.id])).get(v.id)! };
}

const definitionOf = async (tx: Tx, versionId: string) => (await definitionsOf(tx, [versionId])).get(versionId)!;

/** `confirm` has nothing to hand answers or files in to; `submit` and `approve` need answers to hand in. */
function fits(definition: Activity, policy: string, more: More = {}) {
  const asks = fieldsOf(definition).length > 0;
  if (policy === "confirm" && (asks || takesFiles(definition))) refuse("has_questions", more);
  if (policy !== "confirm" && !asks) refuse("no_questions", more);
}

/** How many people a change reaches. */
export async function peopleOf(tx: Tx, cohortId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(programmeEnrolments)
    .where(and(eq(programmeEnrolments.cohortId, cohortId), inArray(programmeEnrolments.status, ["active", "paused"])));
  return row!.n;
}

/** The cohort was given something on an earlier day (India): what comes now is added to a course under way. */
export async function underWay(tx: Tx, cohortId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT EXISTS (SELECT 1 FROM workbook_releases
                    WHERE cohort_id = ${cohortId} AND (stopped_at IS NULL OR stopped_at > opens_at)
                      AND (greatest(created_at, opens_at) AT TIME ZONE 'Asia/Kolkata')::date < (now() AT TIME ZONE 'Asia/Kolkata')::date) AS yes`);
  return (rows[0] as { yes: boolean }).yes;
}

/** Nobody is newly given media whose rights are not approved. The share lock makes a withdrawal wait, or be seen. */
async function approvedMedia(tx: Tx, definition: Activity, more: More = {}) {
  const wanted = mediaIds(definition);
  if (!wanted.length) return;
  const rows = await tx
    .select({ id: learningMedia.id, rights: learningMedia.rightsStatus })
    .from(learningMedia)
    .where(inArray(learningMedia.id, wanted))
    .orderBy(asc(learningMedia.id))
    .for("share");
  const approved = new Set(rows.filter((x) => x.rights === "approved").map((x) => x.id));
  const lost = wanted.filter((id) => !approved.has(id));
  if (lost.length) refuse("media_not_approved", { ...more, mediaIds: lost });
}

const titleOf = (definition: Activity) => Array.from(definition.title.en).slice(0, 200).join("");

/** The workbook's own task for a release. It never counts for a certificate (approval F). */
async function newTask(tx: Tx, actor: Actor, task: { programmeId: string; cohortId: string; definition: Activity; policy: string; dueOn: string | null }) {
  const [row] = await tx
    .insert(assignments)
    .values({
      programmeId: task.programmeId,
      cohortId: task.cohortId,
      title: titleOf(task.definition),
      requiresReview: task.policy === "approve",
      requiredForCompletion: false,
      dueOn: task.dueOn,
      createdByUserId: actor.id,
    })
    .returning({ id: assignments.id });
  return row!.id;
}

/**
 * Tells the cohort what changed while its course was running (D-17). In the change's own transaction: a change
 * people could not be told of is not made.
 */
async function tellCohort(tx: Tx, cohortId: string, releaseId: string, definition: Activity, what: "added" | "required" | "optional", reason: string) {
  const people = await tx
    .select({ userId: ascendParticipants.userId })
    .from(programmeEnrolments)
    .innerJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .where(and(eq(programmeEnrolments.cohortId, cohortId), inArray(programmeEnrolments.status, ["active", "paused"]), isNotNull(ascendParticipants.userId)));
  const rows = people.map((p) => ({
    userId: p.userId!,
    kind: "workbook",
    entityType: "workbook_release",
    entityId: releaseId,
    text: (t: (key: string, values?: Record<string, string>) => string, intl: string) => ({
      subject: t(`participantNotice.${what}`, { title: textFor(definition.title, intl.slice(0, 2), definition.reviewed).text }),
      body: t("participantNotice.reason", { reason }),
    }),
  }));
  if ((await notifyLocalized(tx as unknown as Db, "workbookAdmin", rows)) !== rows.length) throw new Error("workbook: participants could not be told of the change");
}

// ── releasing ───────────────────────────────────────────────────────────────

type Cohort = { cohortId: string; people: number; underWay: boolean; reason: string | null };

async function cohortFacts(tx: Tx, cohortId: string, reason: unknown): Promise<Cohort> {
  await lockCohort(tx, cohortId);
  return { cohortId, people: await peopleOf(tx, cohortId), underWay: await underWay(tx, cohortId), reason: reasonOf(reason) };
}

async function releaseOne(tx: Tx, actor: Actor, cohort: Cohort, item: ReleaseItem, more: More = {}) {
  const activity = await lockContent(tx, item.activityId, NO_KEY_UPDATE, more);
  if (typeof item.required !== "boolean") refuse("invalid", more);
  const position = item.position === undefined ? activity.position : positionOf(item.position, more);
  const sessionPhase = item.sessionPhase === undefined ? activity.sessionPhase : sessionPhaseOf(item.sessionPhase, more);
  const donePolicy: Policy = policyOf(item.donePolicy ?? activity.donePolicy, more);
  const given = opensOf(item.opensAt, more);
  // A release is not backdated: that would show it to people who had already left.
  const later = given && given.getTime() > Date.now() ? given : null;
  const dueOn = dueOf(item.dueOn, more);
  const version = await publishedVersion(tx, activity.id, item.versionId, more);
  fits(version.definition, donePolicy, more);
  if (dueOn && dueOn < toIstDate(later ?? new Date())) refuse("due_before_open", more);
  const { cohortId, people } = cohort;
  const done = { activityId: activity.id, people };

  const [had] = await tx
    .select({ release: workbookReleases, opened: sql<boolean>`${workbookReleases.opensAt} <= now()` })
    .from(workbookReleases)
    .where(and(eq(workbookReleases.activityId, activity.id), eq(workbookReleases.cohortId, cohortId)));
  if (had) {
    const r = had.release;
    const same =
      r.versionId === version.id &&
      r.donePolicy === donePolicy &&
      r.required === item.required &&
      r.position === position &&
      r.sessionPhase === sessionPhase &&
      r.dueOn === dueOn &&
      !r.stoppedAt &&
      (later ? r.opensAt.getTime() === later.getTime() : had.opened);
    return same ? { ...done, releaseId: r.id, changed: false } : refuse("already_released", more);
  }
  if (cohort.underWay && !cohort.reason) refuse("reason_required", more);
  await approvedMedia(tx, version.definition, more);

  const assignmentId =
    donePolicy === "confirm" ? null : await newTask(tx, actor, { programmeId: activity.programmeId, cohortId, definition: version.definition, policy: donePolicy, dueOn });
  const [row] = await tx
    .insert(workbookReleases)
    .values({
      programmeId: activity.programmeId,
      activityId: activity.id,
      cohortId,
      versionId: version.id,
      position,
      required: item.required,
      sessionPhase,
      donePolicy,
      opensAt: later ?? sql`now()`,
      dueOn,
      assignmentId,
    })
    .returning({ id: workbookReleases.id, opensAt: workbookReleases.opensAt });
  await audit(tx, actor, "released", "workbook_release", row!.id, {
    activityId: activity.id,
    cohortId,
    versionId: version.id,
    versionNo: version.versionNo,
    required: item.required,
    donePolicy,
    opensAt: row!.opensAt.toISOString(),
    dueOn,
    people,
    ...(cohort.reason ? { reason: cohort.reason } : {}),
  });
  if (cohort.underWay) await tellCohort(tx, cohortId, row!.id, version.definition, "added", cohort.reason!);
  return { ...done, releaseId: row!.id, changed: true };
}

/** One activity, one version, to one cohort. `reason` is needed once the cohort is under way. */
export function releaseActivity(db: Db, actor: Actor, input: ReleaseItem & { cohortId: string; reason?: string }) {
  return asAdmin(db, actor, async (tx) => releaseOne(tx, actor, await cohortFacts(tx, input.cohortId, input.reason), input));
}

/** Several activities of a module at once: all of them, or none. `opensAt` and `dueOn` serve each that names none. */
export function releaseModule(
  db: Db,
  actor: Actor,
  input: { moduleId: string; cohortId: string; activities: ReleaseItem[]; opensAt?: string | null; dueOn?: string | null; reason?: string },
) {
  return asAdmin(db, actor, async (tx) => {
    const list = input.activities;
    if (!Array.isArray(list) || !list.length || new Set(list.map((i) => i?.activityId)).size !== list.length) refuse("invalid");
    ids(input.moduleId);
    const [parent] = await tx.select({ id: workbookModules.id }).from(workbookModules).where(eq(workbookModules.id, input.moduleId)).for("share");
    if (!parent) refuse("not_found");
    const cohort = await cohortFacts(tx, input.cohortId, input.reason);
    const releases = [];
    // The same order for every caller, so two of these cannot deadlock on each other's activities.
    for (const item of [...list].sort((a, b) => String(a.activityId).localeCompare(String(b.activityId)))) {
      const more = { activityId: item.activityId };
      const [mine] = isUuid(item.activityId) ? await tx.select({ moduleId: workbookActivities.moduleId }).from(workbookActivities).where(eq(workbookActivities.id, item.activityId)) : [];
      if (mine && mine.moduleId !== parent.id) refuse("invalid", more);
      releases.push(await releaseOne(tx, actor, cohort, { ...item, opensAt: item.opensAt ?? input.opensAt, dueOn: item.dueOn ?? input.dueOn }, more));
    }
    return { releases };
  });
}

// ── changing a release ──────────────────────────────────────────────────────

/**
 * Order, required (with a reason; the answer says how many people), dates and,
 * before the opening only, `submit` or `approve` (`confirm` stays what it is:
 * its versions ask nothing). The opening date is fixed once it has passed: a
 * later one would hide the work of everybody who has started (`stopRelease` closes).
 */
export function updateRelease(
  db: Db,
  actor: Actor,
  input: {
    releaseId: string;
    position?: number;
    required?: boolean;
    sessionPhase?: string | null;
    donePolicy?: string;
    opensAt?: string | null;
    dueOn?: string | null;
    reason?: string;
  },
) {
  return asAdmin(db, actor, async (tx) => {
    const { release: was, opened } = await lockReleaseRows(tx, input.releaseId);
    const given = opensOf(input.opensAt);
    // A form posts the stored time cut to the minute: that is not a new opening.
    const opens = given && (keepStoredPrecision({ opensAt: was.opensAt }, { opensAt: given }).opensAt as Date);
    const moved = opens !== null && opens.getTime() !== was.opensAt.getTime();
    if (moved && opened) refuse("opened");
    const later = moved && opens.getTime() > Date.now() ? opens : null;
    const next = {
      position: input.position === undefined ? was.position : positionOf(input.position),
      required: input.required === undefined ? was.required : typeof input.required === "boolean" ? input.required : refuse("invalid"),
      sessionPhase: input.sessionPhase === undefined ? was.sessionPhase : sessionPhaseOf(input.sessionPhase),
      donePolicy: input.donePolicy === undefined ? was.donePolicy : policyOf(input.donePolicy),
      dueOn: input.dueOn === undefined ? was.dueOn : dueOf(input.dueOn),
    };
    if (next.dueOn && (moved || next.dueOn !== was.dueOn) && next.dueOn < toIstDate(moved ? (later ?? new Date()) : was.opensAt)) refuse("due_before_open");
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== was[k]);
    const people = await peopleOf(tx, was.cohortId);
    if (!changed.length && !moved) return { people, changed: false };
    const reason = reasonOf(input.reason);
    if (changed.includes("required") && !reason) refuse("reason_required");

    if (changed.includes("donePolicy")) {
      if (opened) refuse("fixed");
      fits(await definitionOf(tx, was.versionId), next.donePolicy);
    }
    if (was.assignmentId) {
      await tx
        .update(assignments)
        .set({ requiresReview: next.donePolicy === "approve", dueOn: next.dueOn, updatedAt: sql`now()` })
        .where(eq(assignments.id, was.assignmentId));
    }
    await tx
      .update(workbookReleases)
      .set({ ...next, opensAt: moved ? (later ?? sql`now()`) : was.opensAt, updatedAt: sql`now()` })
      .where(eq(workbookReleases.id, was.id));
    await audit(tx, actor, "release_updated", "workbook_release", was.id, {
      activityId: was.activityId,
      cohortId: was.cohortId,
      people,
      ...Object.fromEntries(changed.map((k) => [k, next[k]])),
      ...(moved ? { opensAt: (later ?? new Date()).toISOString() } : {}),
      ...(reason ? { reason } : {}),
    });
    // Only a course already under way: before that nobody has read what it asks of them.
    if (changed.includes("required") && (await underWay(tx, was.cohortId))) {
      await tellCohort(tx, was.cohortId, was.id, await definitionOf(tx, was.versionId), next.required ? "required" : "optional", reason!);
    }
    return { people, changed: true };
  });
}

/**
 * "Use version n for this cohort." Only people who have not started get it;
 * those who have started or handed in keep theirs. With `apply` false it only
 * counts the three.
 */
export function useVersion(db: Db, actor: Actor, input: { releaseId: string; versionId: string; apply: boolean }) {
  return asAdmin(db, actor, async (tx) => {
    ids(input.releaseId, input.versionId);
    const [found] = await tx.select({ activityId: workbookReleases.activityId }).from(workbookReleases).where(eq(workbookReleases.id, input.releaseId));
    if (!found) refuse("not_found");
    await lockContent(tx, found.activityId, "share");
    // Waits for every start and save that holds the release, and they are counted; later ones see the new version.
    const { release: was } = await lockReleaseRows(tx, input.releaseId);
    const version = await publishedVersion(tx, was.activityId, input.versionId);
    fits(version.definition, was.donePolicy);
    if (was.versionId !== version.id) await approvedMedia(tx, version.definition);
    const { rows } = await tx.execute(sql`
      SELECT count(*) FILTER (WHERE NOT submitted AND NOT started)::int AS "notStarted",
             count(*) FILTER (WHERE NOT submitted AND started)::int AS started,
             count(*) FILTER (WHERE submitted)::int AS submitted
        FROM (SELECT p.done_at IS NOT NULL OR coalesce(s.status <> 'draft', false) AS submitted,
                     p.started_at IS NOT NULL OR s.status IS NOT NULL AS started
                FROM programme_enrolments e
                LEFT JOIN workbook_progress p ON p.enrolment_id = e.id AND p.activity_id = ${was.activityId}
                LEFT JOIN LATERAL (SELECT status FROM assignment_submissions
                                    WHERE assignment_id = ${was.assignmentId}::uuid AND enrolment_id = e.id ORDER BY attempt DESC LIMIT 1) s ON true
               WHERE e.cohort_id = ${was.cohortId} AND e.status IN ('active', 'paused')) x`);
    const counts = rows[0] as { notStarted: number; started: number; submitted: number };
    if (input.apply !== true || was.versionId === version.id) return { ...counts, changed: false };
    if (was.assignmentId) await tx.update(assignments).set({ title: titleOf(version.definition), updatedAt: sql`now()` }).where(eq(assignments.id, was.assignmentId));
    await tx.update(workbookReleases).set({ versionId: version.id, updatedAt: sql`now()` }).where(eq(workbookReleases.id, was.id));
    await audit(tx, actor, "release_version_changed", "workbook_release", was.id, {
      activityId: was.activityId,
      cohortId: was.cohortId,
      fromVersionId: was.versionId,
      versionId: version.id,
      versionNo: version.versionNo,
      ...counts,
    });
    return { ...counts, changed: true };
  });
}

// ── closing and opening again ───────────────────────────────────────────────

function setStopped(db: Db, actor: Actor, releaseId: string, stop: boolean) {
  return asAdmin(db, actor, async (tx) => {
    ids(releaseId);
    if (!stop) {
      const [found] = await tx.select({ activityId: workbookReleases.activityId }).from(workbookReleases).where(eq(workbookReleases.id, releaseId));
      if (!found) refuse("not_found");
      await lockContent(tx, found.activityId, "share");
    }
    const { release: was, opened } = await lockReleaseRows(tx, releaseId);
    if (Boolean(was.stoppedAt) === stop) return { changed: false };
    // Stopped before its day came, and the day has passed: it opens now, not on a day when nobody had it.
    const opensNow = !stop && opened && was.stoppedAt! <= was.opensAt;
    if (was.assignmentId) await tx.update(assignments).set({ active: !stop, updatedAt: sql`now()` }).where(eq(assignments.id, was.assignmentId));
    await tx
      .update(workbookReleases)
      .set({ stoppedAt: stop ? sql`now()` : null, ...(opensNow ? { opensAt: sql`now()` } : {}), updatedAt: sql`now()` })
      .where(eq(workbookReleases.id, was.id));
    await audit(tx, actor, stop ? "release_stopped" : "release_reopened", "workbook_release", was.id, { activityId: was.activityId, cohortId: was.cohortId });
    return { changed: true };
  });
}

/** Closes it: nothing more is saved or handed in. What people have stays theirs to read. */
export const stopRelease = (db: Db, actor: Actor, input: { releaseId: string }) => setStopped(db, actor, input.releaseId, true);
export const reopenRelease = (db: Db, actor: Actor, input: { releaseId: string }) => setStopped(db, actor, input.releaseId, false);

// ── one person's locks ──────────────────────────────────────────────────────

type Held = { assignmentId: string | null; enrolmentId: string; releaseId: string; activityId: string };

/**
 * The release's turn, then her task, latest attempt, enrolment, advisory lock and release, as _post/030 orders them;
 * without a task, her progress row last. AGAIN: what was found before the locks is not there any more.
 */
async function lockWork(tx: Tx, w: Held, attempt: "share" | "update"): Promise<AttemptRow | null | typeof AGAIN> {
  const task = w.assignmentId;
  const latest = () =>
    tx
      .select()
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.assignmentId, task!), eq(assignmentSubmissions.enrolmentId, w.enrolmentId)))
      .orderBy(desc(assignmentSubmissions.attempt))
      .limit(1);
  let held: AttemptRow | undefined;
  await releaseTurn(tx, w.releaseId, "shared");
  if (task) {
    await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, task)).for("share");
    [held] = await latest().for(attempt);
  }
  await tx.select({ id: programmeEnrolments.id }).from(programmeEnrolments).where(eq(programmeEnrolments.id, w.enrolmentId)).for("share");
  // The key of _post/022: no new attempt can appear while this is held.
  if (task) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${task}::text || ${w.enrolmentId}::text))`);
  await tx.select({ id: workbookReleases.id }).from(workbookReleases).where(eq(workbookReleases.id, w.releaseId)).for("share");
  if (!task) {
    await tx
      .select({ id: workbookProgress.id })
      .from(workbookProgress)
      .where(and(eq(workbookProgress.enrolmentId, w.enrolmentId), eq(workbookProgress.activityId, w.activityId)))
      .for("update");
    return null;
  }
  const [now] = await latest();
  return now?.id === held?.id ? (held ?? null) : AGAIN;
}

// ── exemptions, and work done on paper ──────────────────────────────────────

type Exemption = { enrolmentId: string; activityId: string; reason: string };

/**
 * One person's activity, locked for a change to its exemption fields: nobody's own, the enrolment open or completed.
 * AGAIN: she moved or started while the locks were waited for.
 */
async function lockTheirs(tx: Tx, actor: Actor, enrolmentId: string, activityId: string) {
  const [who] = await tx
    .select({ cohortId: programmeEnrolments.cohortId, programmeId: programmeEnrolments.programmeId, participant: ascendParticipants.userId, teacher: teachers.userId, name: sql<string>`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})` })
    .from(programmeEnrolments)
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .where(eq(programmeEnrolments.id, enrolmentId));
  if (!who) refuse("not_found");
  // Nobody sets aside or confirms their own work, whatever their role.
  if (who.participant === actor.id || who.teacher === actor.id) refuse("own");
  const [release] = await tx
    .select()
    .from(workbookReleases)
    .where(and(eq(workbookReleases.activityId, activityId), eq(workbookReleases.cohortId, who.cohortId)));
  if (!release) refuse("not_found", { activityId });
  const latest = await lockWork(tx, { assignmentId: release.assignmentId, enrolmentId, releaseId: release.id, activityId }, "share");
  if (latest === AGAIN) return AGAIN;
  const [enrolment] = await tx
    .select({ status: programmeEnrolments.status, cohortId: programmeEnrolments.cohortId })
    .from(programmeEnrolments)
    .where(eq(programmeEnrolments.id, enrolmentId));
  // Moved to another cohort while we waited: what is locked is not her release.
  if (enrolment!.cohortId !== who.cohortId) return AGAIN;
  if (!isOpenStatus(enrolment!.status) && enrolment!.status !== "completed") refuse("enrolment_closed");
  const [p] = await tx
    .select()
    .from(workbookProgress)
    .where(and(eq(workbookProgress.enrolmentId, enrolmentId), eq(workbookProgress.activityId, activityId)))
    .for("update");
  // Done digitally: by her own tick, hand-in or an approval.
  const facts = { policy: release.donePolicy, exempt: false, opened: true, closed: false, ready: false };
  const { done } = stateOf({ ...facts, started: Boolean(p?.startedAt), confirmed: Boolean(p?.doneAt), attempt: latest?.status ?? null });
  return { programmeId: who.programmeId, name: who.name, release, progress: p, done };
}

type Theirs = Exclude<Awaited<ReturnType<typeof lockTheirs>>, typeof AGAIN>;
type ExemptValues = { exemptAt: SQL | null; exemptByUserId: string | null; exemptReason: string | null };

/** The progress row's id; null when she started it in this instant. */
async function writeExempt(tx: Tx, theirs: Theirs, enrolmentId: string, activityId: string, values: ExemptValues): Promise<string | null> {
  const p = theirs.progress;
  if (p) {
    await tx.update(workbookProgress).set({ ...values, revision: p.revision + 1, updatedAt: sql`now()` }).where(eq(workbookProgress.id, p.id));
    return p.id;
  }
  const [row] = await tx
    .insert(workbookProgress)
    .values({ programmeId: theirs.programmeId, enrolmentId, activityId, ...values })
    .onConflictDoNothing()
    .returning({ id: workbookProgress.id });
  return row?.id ?? null;
}

const NO_EXEMPTION: ExemptValues = { exemptAt: null, exemptByUserId: null, exemptReason: null };

async function changeExemption(db: Db, actor: Actor, input: Omit<Exemption, "reason"> & { reason?: string }, exempting: boolean): Promise<{ ok: true; changed: boolean } | AdminRefused> {
  for (;;) {
    const result = await asAdmin(db, actor, async (tx) => {
      const reason = exempting ? (reasonOf(input.reason ?? "") ?? refuse("reason_required")) : null;
      if (reason && carriesPaperMark(reason)) refuse("invalid");
      ids(input.enrolmentId, input.activityId);
      const theirs = await lockTheirs(tx, actor, input.enrolmentId, input.activityId);
      if (theirs === AGAIN) return { again: true, changed: false };
      const p = theirs.progress;
      // A paper completion is not an exemption: only removePaper takes it back.
      if (paperDone(p)) return exempting ? refuse("already_done") : { again: false, changed: false };
      if (exempting ? p?.exemptAt && p.exemptReason === reason : !p?.exemptAt) return { again: false, changed: false };
      // It would show as exempt and hide that she did it.
      if (exempting && theirs.done) refuse("already_done");
      const id = await writeExempt(tx, theirs, input.enrolmentId, input.activityId, exempting ? { exemptAt: sql`now()`, exemptByUserId: actor.id, exemptReason: reason } : NO_EXEMPTION);
      if (!id) return { again: true, changed: false };
      await audit(tx, actor, exempting ? "exempted" : "exemption_removed", "workbook_progress", id, {
        enrolmentId: input.enrolmentId,
        activityId: input.activityId,
        releaseId: theirs.release.id,
        // Not the reason: it is free text about a person, and this log can never be cleaned. It stays on the row.
      });
      return { again: false, changed: true };
    });
    if (!result.ok) return result;
    if (!result.again) return { ok: true, changed: result.changed };
  }
}

/** Thrown inside a transaction that has to start again: what it wrote so far goes with it. */
const MOVED = new Error("workbook: changed meanwhile"); // i18n-ignore: never shown, caught below

/**
 * "I have seen the finished work on paper": one person, one or several activities, all or none of them. When and by
 * whom is kept; nothing of what was written. An activity already confirmed is left as it is.
 */
export async function confirmPaper(db: Db, actor: Actor, input: { enrolmentId: string; activityIds: string[] }): Promise<{ ok: true; changed: number } | AdminRefused> {
  // In one order, so that two confirmations for one person cannot wait for each other.
  const activityIds = [...new Set(input.activityIds)].sort();
  for (;;) {
    try {
      return await asAdmin(db, actor, async (tx) => {
        if (!activityIds.length || activityIds.length > 100) refuse("invalid");
        ids(input.enrolmentId, ...activityIds);
        let changed = 0;
        for (const activityId of activityIds) {
          const theirs = await lockTheirs(tx, actor, input.enrolmentId, activityId);
          if (theirs === AGAIN) throw MOVED;
          if (paperDone(theirs.progress)) continue;
          if (theirs.release.opensAt > new Date()) refuse("not_open", { activityId });
          // An exemption keeps its reason until somebody removes it.
          if (theirs.progress?.exemptAt) refuse("exempted", { activityId });
          if (theirs.done) refuse("already_done", { activityId });
          const id = await writeExempt(tx, theirs, input.enrolmentId, activityId, { exemptAt: sql`now()`, exemptByUserId: actor.id, exemptReason: PAPER_MARK });
          if (!id) throw MOVED;
          await audit(tx, actor, "paper_confirmed", "workbook_progress", id, { enrolmentId: input.enrolmentId, activityId, releaseId: theirs.release.id });
          changed++;
        }
        return { changed };
      });
    } catch (err) {
      if (err !== MOVED) throw err;
    }
  }
}

/** Takes a paper confirmation back, with a reason that the audit log keeps. Her own work stays. */
export async function removePaper(db: Db, actor: Actor, input: Exemption): Promise<{ ok: true; changed: boolean } | AdminRefused> {
  for (;;) {
    const result = await asAdmin(db, actor, async (tx) => {
      const reason = reasonOf(input.reason) ?? refuse("reason_required");
      ids(input.enrolmentId, input.activityId);
      const theirs = await lockTheirs(tx, actor, input.enrolmentId, input.activityId);
      if (theirs === AGAIN) return { again: true, changed: false };
      if (!paperDone(theirs.progress)) return { again: false, changed: false };
      if (await personal(tx, reason, await matchKey(tx, theirs.name))) refuse("reason_personal");
      const id = (await writeExempt(tx, theirs, input.enrolmentId, input.activityId, NO_EXEMPTION))!;
      await audit(tx, actor, "paper_removed", "workbook_progress", id, { enrolmentId: input.enrolmentId, activityId: input.activityId, releaseId: theirs.release.id, reason });
      return { again: false, changed: true };
    });
    if (!result.ok) return result;
    if (!result.again) return { ok: true, changed: result.changed };
  }
}

/** Takes one activity out of one person's count. Her work stays. Not once she has done it. */
export const exempt = (db: Db, actor: Actor, input: Exemption) => changeExemption(db, actor, input, true);
/** Undoes it. No reason is asked, because the row keeps none once the exemption is gone. */
export const removeExemption = (db: Db, actor: Actor, input: Omit<Exemption, "reason">) => changeExemption(db, actor, input, false);

// ── her own move to the version her cohort has now ──────────────────────────

export type MoveResult =
  | { ok: true; fromVersionId: string; toVersionId: string; moved: Record<string, unknown>; left: Record<string, unknown>; applied: boolean }
  | Refused;

/**
 * "Move my answers to the new version": a preview (`apply: false`), then the
 * move. An answer the new version has no place for goes to a saved copy. Only
 * before she has handed in; a repeat changes nothing. `userId` is the session's,
 * `toVersionId` the version she was shown.
 */
export function moveToNewVersion(
  db: Db,
  userId: string,
  activityId: string,
  input: { apply: boolean; toVersionId?: string; enrolmentId?: string },
): Promise<MoveResult> {
  return safely(async (): Promise<MoveResult> => {
    for (;;) {
      const found = await workbookAccess(db, userId, activityId, { enrolmentId: input.enrolmentId });
      if (!found) return refused("not_found");
      const result = await db.transaction(async (tx): Promise<MoveResult | typeof AGAIN> => {
        const held = { assignmentId: found.release.assignmentId, enrolmentId: found.enrolment.id, releaseId: found.release.id, activityId: found.activity.id };
        const latest = await lockWork(tx, held, "update");
        if (latest === AGAIN) return AGAIN;
        const a = await workbookAccess(tx, userId, activityId, { enrolmentId: found.enrolment.id });
        if (!a) return refused("not_found");
        // Moved to another cohort while we waited: what is locked is not her release.
        if (a.release.id !== found.release.id) return AGAIN;
        if (a.mode !== "work") return refused(isOpenStatus(a.enrolment.status) ? "closed" : "enrolment_closed");
        const to = a.release.versionId;
        if (input.apply === true && input.toVersionId === undefined) return refused("version_unknown");
        if (input.toVersionId !== undefined && input.toVersionId !== to) return refused("revision_conflict");
        const answers = (latest?.answers ?? {}) as Answers;
        const is = { ok: true as const, fromVersionId: a.version.id, toVersionId: to };
        const sentBack = latest?.status === "changes_requested" ? latest : null;
        if (a.version.id === to && !sentBack) return { ...is, moved: answers, left: {}, applied: false };
        const progressWhere = and(eq(workbookProgress.enrolmentId, a.enrolment.id), eq(workbookProgress.activityId, a.activity.id));
        const [had] = await tx.select().from(workbookProgress).where(progressWhere).for("update");
        if (had?.doneAt || (latest && latest.status !== "draft" && !sentBack)) return refused("already_submitted");

        // Work sent back stays in its attempt, so what does not fit is worked out from the version it was written on.
        const from = sentBack ? sentBack.activityVersionId! : a.version.id;
        const target = await definitionOf(tx, to);
        // A version with no upload box has no place for the files on her draft: she takes them off first, so that none goes unseen.
        if (a.version.id !== to && latest?.status === "draft" && !takesFiles(target) && (await attemptFiles(tx, latest.id)).length) return refused("has_files");
        const { moved, left } = moveAnswers(from === a.version.id ? a.version.definition : await definitionOf(tx, from), target, answers);
        if (input.apply !== true || a.version.id === to) return { ...is, moved, left, applied: false };
        if (latest?.status === "draft") {
          // Only a draft is rewritten. Sent-back work keeps what does not fit when the next attempt starts (`createDraft`).
          if (Object.keys(left).length) await keepCopy(tx, userId, a, { kind: "answers", reason: "version_move", versionId: a.version.id, payload: left });
          await tx
            .update(assignmentSubmissions)
            .set({ answers: moved, activityVersionId: to, revision: latest.revision + 1, updatedAt: sql`now()` })
            .where(eq(assignmentSubmissions.id, latest.id));
        }
        const p = await startedProgress(tx, a);
        await tx.update(workbookProgress).set({ versionId: to, revision: p.revision + 1, updatedAt: sql`now()` }).where(eq(workbookProgress.id, p.id));
        return { ...is, moved, left, applied: true };
      });
      if (result !== AGAIN) return result;
    }
  });
}
