// Who may reach a workbook activity, and how (spec 174; plan E5).
//
// `workbookAccess` is the ONLY way a page, an action or the app API reaches an
// activity as a participant. Everything starts from the signed-in login: an
// active login, its active participant record, her enrolment in the activity's
// programme, and the release for that enrolment's cohort. No id of a person is
// taken from the caller; an enrolment id only picks among her own.
//
// null means "not found" and says nothing about why. An activity that has not
// opened yet is null too: its title and opening date are on `workbookHome`.
//
//   work   active or paused, the release open
//   read   completed, or the release stopped; the activity was opened to her
//   own    withdrawn (or ended "not completed"): only where she left work, only
//          that work, none of the content
//
// The database connection ignores row-level security: these checks are the only
// ones. db is a parameter so the behaviour suite runs this directly.

import "server-only";
import { and, asc, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  assignmentSubmissions,
  cohorts,
  learningMedia,
  programmeEnrolments,
  programmeStaff,
  users,
  workbookActivities,
  workbookActivityVersions,
  workbookModules,
  workbookNotes,
  workbookProgress,
  workbookReleases,
  workbookSavedCopies,
} from "@gml/db/schema";
import { isQuestion, parseActivity, type Activity } from "@gml/shared/workbook";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { isUuid } from "@/lib/ids";
import { roleLiveToday } from "@/lib/training/access";
import type { DbOrTx } from "../approvals/types";

export type Mode = "work" | "read" | "own";

/** The address of one of her activities: codes, not ids; the enrolment picks among her own. */
export const activityHref = (module: string, activity: string, enrolmentId: string) =>
  `/programmes/learn/${encodeURIComponent(module)}/${encodeURIComponent(activity)}?enrolment=${enrolmentId}`;

export const isOpenStatus = (status: string) => status === "active" || status === "paused";

/**
 * Her own enrolments, as a subquery: an active login that may be a participant
 * and its active participant record. Private text needs this AND her being the
 * author: a login that replaced hers does not inherit it.
 */
export function myEnrolmentIds(userId: string): SQL {
  return sql`(SELECT e.id FROM programme_enrolments e
                JOIN ascend_participants p ON p.id = e.ascend_participant_id
                JOIN users u ON u.id = p.user_id
               WHERE p.user_id = ${userId} AND p.active AND u.active AND u.deleted_at IS NULL
                 AND ${inArray(sql`u.role`, ASCEND_LOGIN_ROLES)})`;
}

/** The statuses of her ASCEND enrolments: none, no workbook (and no My learning in her menu). */
export async function enrolmentStatuses(db: DbOrTx, userId: string): Promise<string[]> {
  if (!isUuid(userId)) return [];
  const rows = await db.select({ status: programmeEnrolments.status }).from(programmeEnrolments).where(inArray(programmeEnrolments.id, myEnrolmentIds(userId)));
  return rows.map((r) => r.status);
}

/** An activity counts as opened once its opening has passed and it was not stopped before that. */
export const everOpened = sql<boolean>`(${workbookReleases.opensAt} <= now() AND (${workbookReleases.stoppedAt} IS NULL OR ${workbookReleases.stoppedAt} > ${workbookReleases.opensAt}))`;

export type AttemptRow = typeof assignmentSubmissions.$inferSelect;

/**
 * Her enrolments with the releases of their cohorts, and what she has on each:
 * one load for the pages, the actions and the video check. `userId` must be a
 * uuid. Includes releases that are not open: filter with `modeOf`.
 */
export async function participantWork(db: DbOrTx, userId: string, pick: { activityId?: string; enrolmentId?: string } = {}) {
  const own = sql`n.enrolment_id = ${programmeEnrolments.id} AND n.activity_id = ${workbookActivities.id} AND n.user_id = ${userId}`;
  const rows = await db
    .select({
      enrolment: {
        id: programmeEnrolments.id,
        cohortId: programmeEnrolments.cohortId,
        cohortLabel: cohorts.label,
        programmeId: programmeEnrolments.programmeId,
        status: programmeEnrolments.status,
        enrolledOn: programmeEnrolments.enrolledOn,
      },
      release: workbookReleases,
      activity: {
        id: workbookActivities.id,
        code: workbookActivities.code,
        moduleId: workbookActivities.moduleId,
        programmeId: workbookActivities.programmeId,
        // Shown as it is today, not pinned to the version of her work.
        minutes: workbookActivities.minutes,
      },
      module: { id: workbookModules.id, code: workbookModules.code, position: workbookModules.position, content: workbookModules.content },
      progress: workbookProgress,
      opened: sql<boolean>`${workbookReleases.opensAt} <= now()`,
      everOpened,
      openedBeforeEnd: sql<boolean>`(${everOpened} AND coalesce((${workbookReleases.opensAt} AT TIME ZONE 'Asia/Kolkata')::date <= ${programmeEnrolments.endedOn}, true))`,
      hasPrivate: sql<boolean>`(EXISTS (SELECT 1 FROM ${workbookNotes} n WHERE ${own} AND n.deleted_at IS NULL)
                             OR EXISTS (SELECT 1 FROM ${workbookSavedCopies} n WHERE ${own} AND n.payload <> '{}'::jsonb))`,
    })
    .from(programmeEnrolments)
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .innerJoin(workbookReleases, eq(workbookReleases.cohortId, programmeEnrolments.cohortId))
    .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .innerJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
    .leftJoin(workbookProgress, and(eq(workbookProgress.enrolmentId, programmeEnrolments.id), eq(workbookProgress.activityId, workbookActivities.id)))
    .where(
      and(
        // Her enrolments first, then the joins: as IN, Postgres builds the list of every person and keeps hers.
        sql`${programmeEnrolments.id} = ANY (ARRAY ${myEnrolmentIds(userId)})`,
        pick.activityId ? eq(workbookActivities.id, pick.activityId) : undefined,
        pick.enrolmentId ? eq(programmeEnrolments.id, pick.enrolmentId) : undefined,
      ),
    );

  const tasks = [...new Set(rows.flatMap((r) => r.release.assignmentId ?? []))];
  const attempts = tasks.length
    ? await db
        .select()
        .from(assignmentSubmissions)
        .where(and(inArray(assignmentSubmissions.assignmentId, tasks), inArray(assignmentSubmissions.enrolmentId, [...new Set(rows.map((r) => r.enrolment.id))])))
        .orderBy(asc(assignmentSubmissions.attempt))
    : [];
  return rows.map((r) => {
    const mine = attempts.filter((a) => a.assignmentId === r.release.assignmentId && a.enrolmentId === r.enrolment.id);
    // The version she works on: pinned by her progress, else by an attempt, else the release's.
    return { ...r, attempts: mine, versionId: r.progress?.versionId ?? mine.at(-1)?.activityVersionId ?? r.release.versionId };
  });
}
export type WorkRow = Awaited<ReturnType<typeof participantWork>>[number];

/** Codes in reading order: 1.2 before 1.10. */
const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
/** The order of the workbook: module, then activity. participantWork() itself has none. */
export const byPlace = (a: WorkRow, b: WorkRow) =>
  a.module.position - b.module.position || byCode(a.module.code, b.module.code) || a.release.position - b.release.position || byCode(a.activity.code, b.activity.code);

export function modeOf(r: WorkRow): Mode | null {
  const left = Boolean(r.progress?.startedAt) || r.attempts.length > 0 || r.hasPrivate;
  const { status } = r.enrolment;
  if (isOpenStatus(status)) return r.everOpened ? (r.release.stoppedAt ? "read" : "work") : null;
  if (status === "completed" && r.openedBeforeEnd) return "read";
  return left ? "own" : null;
}

/**
 * The stored definitions of these versions, parsed. One that cannot be read throws; a list of many asks to leave it
 * out instead, and its ids go to the log.
 */
export async function definitionsOf(db: DbOrTx, versionIds: string[], opts: { skipUnreadable?: boolean } = {}): Promise<Map<string, Activity>> {
  const rows = versionIds.length
    ? await db
        .select({ id: workbookActivityVersions.id, activityId: workbookActivityVersions.activityId, definition: workbookActivityVersions.definition })
        .from(workbookActivityVersions)
        .where(inArray(workbookActivityVersions.id, [...new Set(versionIds)]))
    : [];
  const found = new Map<string, Activity>();
  for (const r of rows) {
    const parsed = parseActivity(r.definition);
    if (parsed.ok) found.set(r.id, parsed.activity);
    else if (!opts.skipUnreadable) throw new Error(`workbook version ${r.id} cannot be read`);
    // i18n-ignore: for the server log, never shown; ids only
    else console.error("[workbook] a version cannot be read", { activityId: r.activityId, versionId: r.id });
  }
  return found;
}

const OWN_BLOCKS = ["note", "acknowledge", "upload"];
/** The questions, ticks, note boxes and the upload box only: what gives her own work its meaning, without the content. */
const ownWorkOnly = (a: Activity): Activity => ({ ...a, parts: a.parts.map((p) => ({ ...p, blocks: p.blocks.filter((b) => isQuestion(b) || OWN_BLOCKS.includes(b.type)) })) });

/** A reading whose rights are not approved is given without its text; the block stays, so the page can say so. */
async function hideLostReadings(db: DbOrTx, definitions: Activity[]) {
  const readings = definitions.flatMap((x) => x.parts.flatMap((part) => part.blocks)).flatMap((b) => (b.type === "reading" && b.mediaId ? [b] : []));
  if (!readings.length) return;
  const rows = await db
    .select({ id: learningMedia.id })
    .from(learningMedia)
    .where(and(inArray(learningMedia.id, [...new Set(readings.map((b) => b.mediaId!))]), eq(learningMedia.rightsStatus, "approved")));
  const approved = new Set(rows.map((x) => x.id));
  for (const b of readings) if (!approved.has(b.mediaId!)) b.sections = [];
}

export type WorkbookAccess = {
  enrolment: WorkRow["enrolment"];
  release: WorkRow["release"];
  activity: WorkRow["activity"];
  version: { id: string; definition: Activity };
  mode: Mode;
};

const RANK: Record<Mode, number> = { work: 0, read: 1, own: 2 };

/** Every enrolment of hers through which she may see the activity, the best first. */
export async function accessList(db: DbOrTx, userId: string, activityId: string, opts: { enrolmentId?: string } = {}): Promise<(WorkbookAccess & { work: WorkRow })[]> {
  if (!isUuid(userId) || !isUuid(activityId) || (opts.enrolmentId !== undefined && !isUuid(opts.enrolmentId))) return [];
  const rows = (await participantWork(db, userId, { activityId, enrolmentId: opts.enrolmentId }))
    .flatMap((work) => {
      const mode = modeOf(work);
      return mode ? [{ work, mode }] : [];
    })
    .sort(
      (a, b) =>
        RANK[a.mode] - RANK[b.mode] ||
        Number(isOpenStatus(b.work.enrolment.status)) - Number(isOpenStatus(a.work.enrolment.status)) ||
        b.work.enrolment.enrolledOn.localeCompare(a.work.enrolment.enrolledOn),
    );
  const definitions = await definitionsOf(db, rows.map((r) => r.work.versionId));
  await hideLostReadings(db, [...definitions.values()]);
  return rows.map(({ work, mode }) => {
    const definition = definitions.get(work.versionId)!;
    return {
      enrolment: work.enrolment,
      release: work.release,
      activity: work.activity,
      version: { id: work.versionId, definition: mode === "own" ? ownWorkOnly(definition) : definition },
      mode,
      work,
    };
  });
}

export async function workbookAccess(db: DbOrTx, userId: string, activityId: string, opts: { enrolmentId?: string } = {}): Promise<WorkbookAccess | null> {
  const [first] = await accessList(db, userId, activityId, opts);
  return first ? { enrolment: first.enrolment, release: first.release, activity: first.activity, version: first.version, mode: first.mode } : null;
}

/**
 * Trainer content access (approval C): off unless WORKBOOK_TRAINER_ACCESS=on.
 * A trainer whose role for this cohort is live today reads the published
 * activity the cohort was given. Never progress, drafts, answers or notes.
 */
export async function trainerWorkbookAccess(db: DbOrTx, userId: string, activityId: string, cohortId: string) {
  if (process.env.WORKBOOK_TRAINER_ACCESS !== "on") return null;
  if (!isUuid(userId) || !isUuid(activityId) || !isUuid(cohortId)) return null;
  const [row] = await db
    .select({ release: workbookReleases, activity: { id: workbookActivities.id, code: workbookActivities.code, moduleId: workbookActivities.moduleId } })
    .from(workbookReleases)
    .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .where(
      and(
        eq(workbookReleases.activityId, activityId),
        eq(workbookReleases.cohortId, cohortId),
        everOpened,
        exists(
          db
            .select({ one: sql`1` })
            .from(programmeStaff)
            .innerJoin(users, eq(users.id, programmeStaff.userId))
            .where(
              and(
                eq(programmeStaff.userId, userId),
                eq(users.active, true),
                isNull(users.deletedAt),
                inArray(programmeStaff.staffRole, ["trainer", "indigenous_trainer"]),
                eq(programmeStaff.programmeId, workbookReleases.programmeId),
                // A role without a cohort is for every cohort of the programme.
                or(isNull(programmeStaff.cohortId), eq(programmeStaff.cohortId, workbookReleases.cohortId)),
                roleLiveToday,
              ),
            ),
        ),
      ),
    );
  if (!row) return null;
  const definition = (await definitionsOf(db, [row.release.versionId])).get(row.release.versionId)!;
  await hideLostReadings(db, [definition]);
  return { release: row.release, activity: row.activity, version: { id: row.release.versionId, definition } };
}
