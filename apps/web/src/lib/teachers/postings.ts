// Teacher posting history (spec 172, RT-03; ADR-10, BD-2: years only).
//
// teachers.school_id is the current school and the open posting (end_year NULL)
// always equals it; _post/018's triggers enforce that and the no-overlap rule
// for every writer. These functions are the explicit operations an admin
// performs -- a transfer, a correction, an earlier posting -- each run inside
// the caller's transaction so the caller can audit it in the same commit.
// db is a parameter (no server-only) so the behaviour suite runs them directly.

import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { classes, districts, schools, teacherClasses, teacherPostings, teachers, zones } from "@gml/db/schema";
import type { Db } from "../visibility";

/** Earliest selectable year (BQ-05 proposed default; the database allows 1950). */
export const EARLIEST_POSTING_YEAR = 1970;

export function currentIstYear(now = new Date()): number {
  return Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", year: "numeric" }).format(now));
}

/**
 * The years a posting form offers, newest first, down to EARLIEST_POSTING_YEAR:
 * from next year (a transfer may be set for it) or, for a posting that has
 * already ended, from this year (addPastPosting refuses a later one).
 */
export function postingYearOptions(now = new Date(), { ended = false } = {}): number[] {
  const top = currentIstYear(now) + (ended ? 0 : 1);
  return Array.from({ length: top - EARLIEST_POSTING_YEAR + 1 }, (_, i) => top - i);
}

type Years = { startYear: number | null; endYear: number | null };

/**
 * Do two postings overlap? The database trigger teacher_postings_no_overlap's
 * rule, for a message before the write: a shared transfer year is allowed and an
 * unknown start never conflicts.
 */
export function postingsConflict(a: Years, b: Years): boolean {
  const lo = (p: Years) => p.startYear ?? p.endYear ?? 9999;
  const hi = (p: Years) => p.endYear ?? 9999;
  return lo(a) < hi(b) && lo(b) < hi(a);
}

export type Posting = Years & {
  id: string;
  schoolId: string;
  schoolName: string;
  zoneName: string;
  districtName: string;
  source: string;
};

/** A teacher's postings, earliest first, the current one last. */
export async function postingHistory(db: Db, teacherId: string): Promise<Posting[]> {
  return db
    .select({
      id: teacherPostings.id,
      schoolId: teacherPostings.schoolId,
      schoolName: schools.name,
      zoneName: zones.name,
      districtName: districts.name,
      startYear: teacherPostings.startYear,
      endYear: teacherPostings.endYear,
      source: teacherPostings.source,
    })
    .from(teacherPostings)
    .innerJoin(schools, eq(schools.id, teacherPostings.schoolId))
    .innerJoin(zones, eq(zones.id, schools.zoneId))
    .innerJoin(districts, eq(districts.id, zones.districtId))
    .where(eq(teacherPostings.teacherId, teacherId))
    .orderBy(sql`${teacherPostings.endYear} IS NULL`, asc(teacherPostings.endYear), asc(teacherPostings.startYear));
}

/** Why an operation was refused; the caller turns the code into a message. */
export class PostingRefused extends Error {
  constructor(readonly code: "notFound" | "sameSchool" | "years" | "overlap") {
    super(`posting refused: ${code}`); // i18n-ignore: an exception's message, read by developers in the logs, never shown
  }
}

/** Tell the posting triggers who is acting (transaction-local). */
export async function setActor(tx: Db, actorId: string): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.actor_id', ${actorId}, true)`);
}

async function lockTeacher(tx: Db, teacherId: string): Promise<{ schoolId: string }> {
  const [t] = await tx.select({ schoolId: teachers.schoolId }).from(teachers).where(eq(teachers.id, teacherId)).for("update");
  if (!t) throw new PostingRefused("notFound");
  return t;
}

/** Unlink her classes at any school but `schoolId`; returns the removed link ids. */
async function dropOtherSchoolLinks(tx: Db, teacherId: string, schoolId: string): Promise<string[]> {
  const elsewhere = tx.select({ id: classes.id }).from(classes).where(ne(classes.schoolId, schoolId));
  const removed = await tx
    .delete(teacherClasses)
    .where(and(eq(teacherClasses.teacherId, teacherId), inArray(teacherClasses.classId, elsewhere)))
    .returning({ id: teacherClasses.id });
  return removed.map((r) => r.id);
}

export type TransferInput = {
  teacherId: string;
  toSchoolId: string;
  /** The year she left her current school. */
  leftYear: number;
  /** The year she started at the new school (>= leftYear: a shared year is allowed). */
  startYear: number;
  /** Sets or corrects the current posting's start year (unknown for backfilled rows, assumed for 'auto' ones). */
  currentStartYear?: number | null;
  removeClassLinks: boolean;
  actorId: string;
};

/**
 * A transfer: close the current posting in `leftYear`, open one at the new
 * school from `startYear`, move teachers.school_id. Nothing is overwritten.
 */
export async function transferTeacher(tx: Db, input: TransferInput) {
  const now = currentIstYear();
  const { schoolId: fromSchoolId } = await lockTeacher(tx, input.teacherId);
  if (input.toSchoolId === fromSchoolId) throw new PostingRefused("sameSchool");
  const [open] = await tx
    .select({ id: teacherPostings.id, startYear: teacherPostings.startYear })
    .from(teacherPostings)
    .where(and(eq(teacherPostings.teacherId, input.teacherId), isNull(teacherPostings.endYear)));
  const currentStart = input.currentStartYear ?? open?.startYear ?? null;
  const years = [input.leftYear, input.startYear, currentStart].filter((y): y is number => y != null);
  if (
    years.some((y) => y < EARLIEST_POSTING_YEAR || y > now + 1) ||
    input.startYear < input.leftYear ||
    (currentStart != null && input.leftYear < currentStart)
  ) {
    throw new PostingRefused("years");
  }
  await setActor(tx, input.actorId);
  if (open) {
    await tx
      .update(teacherPostings)
      .set({ endYear: input.leftYear, startYear: currentStart, updatedAt: new Date() })
      .where(eq(teacherPostings.id, open.id));
  }
  const [opened] = await tx
    .insert(teacherPostings)
    .values({
      teacherId: input.teacherId,
      schoolId: input.toSchoolId,
      startYear: input.startYear,
      source: "transfer",
      createdByUserId: input.actorId,
    })
    .returning({ id: teacherPostings.id });
  // The posting at the new school exists already, so the sync trigger adds nothing.
  await tx.update(teachers).set({ schoolId: input.toSchoolId, updatedAt: new Date() }).where(eq(teachers.id, input.teacherId));
  const removedClassLinkIds = input.removeClassLinks ? await dropOtherSchoolLinks(tx, input.teacherId, input.toSchoolId) : [];
  return { fromSchoolId, closedPostingId: open?.id ?? null, openedPostingId: opened!.id, removedClassLinkIds };
}

/**
 * A correction, not a transfer: the current school was recorded wrongly. The
 * open posting is rewritten in place (no history row) and links to classes at
 * any other school are removed.
 */
export async function correctCurrentSchool(tx: Db, input: { teacherId: string; schoolId: string; actorId: string }) {
  const { schoolId: fromSchoolId } = await lockTeacher(tx, input.teacherId);
  if (input.schoolId === fromSchoolId) throw new PostingRefused("sameSchool");
  await setActor(tx, input.actorId);
  const [open] = await tx
    .update(teacherPostings)
    .set({ schoolId: input.schoolId, updatedAt: new Date() })
    .where(and(eq(teacherPostings.teacherId, input.teacherId), isNull(teacherPostings.endYear)))
    .returning({ id: teacherPostings.id });
  await tx.update(teachers).set({ schoolId: input.schoolId, updatedAt: new Date() }).where(eq(teachers.id, input.teacherId));
  const removedClassLinkIds = await dropOtherSchoolLinks(tx, input.teacherId, input.schoolId);
  return { fromSchoolId, correctedPostingId: open?.id ?? null, removedClassLinkIds };
}

/** An earlier, closed posting (e.g. Nyoma 2022-2023). The trigger refuses an overlap. */
export async function addPastPosting(
  tx: Db,
  input: { teacherId: string; schoolId: string; startYear: number | null; endYear: number; notes?: string | null; actorId: string },
) {
  const now = currentIstYear();
  if (
    input.endYear < EARLIEST_POSTING_YEAR ||
    input.endYear > now ||
    (input.startYear != null && (input.startYear < EARLIEST_POSTING_YEAR || input.startYear > input.endYear))
  ) {
    throw new PostingRefused("years");
  }
  await lockTeacher(tx, input.teacherId);
  const existing = await tx
    .select({ startYear: teacherPostings.startYear, endYear: teacherPostings.endYear })
    .from(teacherPostings)
    .where(eq(teacherPostings.teacherId, input.teacherId));
  if (existing.some((p) => postingsConflict(p, input))) throw new PostingRefused("overlap");
  await setActor(tx, input.actorId);
  const [row] = await tx
    .insert(teacherPostings)
    .values({
      teacherId: input.teacherId,
      schoolId: input.schoolId,
      startYear: input.startYear,
      endYear: input.endYear,
      notes: input.notes ?? null,
      source: "admin",
      createdByUserId: input.actorId,
    })
    .returning({ id: teacherPostings.id });
  return { postingId: row!.id };
}
