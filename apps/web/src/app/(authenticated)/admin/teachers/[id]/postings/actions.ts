"use server";

// A teacher's posting history: the three things an administrator does to it
// (spec 172 RT-04; lib/teachers/postings.ts). Each action runs the library
// operation and writes its audit row in ONE transaction (recordAuditTx throws),
// so a move cannot land without its audit row. The result goes back to the page
// as a redirect: ?done=<what happened> or ?error=<why not>, both fixed codes the
// page turns into a sentence in the administrator's language -- never text from
// the URL. Only programme_admin and super_admin reach any of this.
//
// A transfer and a correction also record keptSubjectIds: the RTT subjects she
// had started that her new place does not teach, which stay open to her
// (AP-B, lib/rtt/scope.ts). Read inside the transaction, after the move.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { recordAuditTx } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { keptRttSubjects } from "@/lib/rtt/scope";
import { addPastPosting, correctCurrentSchool, PostingRefused, transferTeacher } from "@/lib/teachers/postings";

const ADMINS = ["programme_admin", "super_admin"] as const;

// A year select posts "" for "not chosen": a required year then fails, an optional one is null.
const blank = (v: unknown) => (v === "" ? undefined : v);
const requiredYear = z.preprocess(blank, z.coerce.number().int());
const optionalYear = z.preprocess(blank, z.coerce.number().int().optional());
const schoolId = z.string().uuid();

const transferForm = z.object({
  toSchoolId: schoolId,
  leftYear: requiredYear,
  startYear: requiredYear,
  currentStartYear: optionalYear,
});
const correctionForm = z.object({ schoolId });
const earlierForm = z.object({ schoolId, startYear: optionalYear, endYear: requiredYear });

const pageOf = (teacherId: string) => `/admin/teachers/${teacherId}/postings`;

/** Why a failed write failed: the library's own refusal, or the database rule it could not see coming. */
function refusalOf(err: unknown): string {
  if (err instanceof PostingRefused) return err.code;
  const constraint = (err as { constraint?: string } | null)?.constraint;
  if (constraint === "teacher_postings_no_overlap") return "overlap";
  if (constraint === "teacher_postings_years_check") return "years";
  console.error("[teacher.posting] failed", err);
  return "failed";
}

/**
 * The role check, the teacher in the form, and the fields parsed; then `write`
 * inside one transaction. Ends in a redirect to the page in every case.
 */
async function run<T extends z.ZodTypeAny>(
  formData: FormData,
  schema: T,
  done: string,
  write: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], input: z.infer<T>, teacherId: string, actorId: string) => Promise<void>,
): Promise<never> {
  const session = await requireRole([...ADMINS]);
  const teacherId = formData.get("teacherId");
  if (!isUuid(teacherId)) redirect("/admin/data/teachers");
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect(`${pageOf(teacherId)}?error=invalid`);
  let outcome = `done=${done}`;
  try {
    await db.transaction((tx) => write(tx, parsed.data, teacherId, session.user.id));
  } catch (err) {
    outcome = `error=${refusalOf(err)}`;
  }
  revalidatePath(pageOf(teacherId));
  redirect(`${pageOf(teacherId)}?${outcome}`);
}

/** A transfer: close the current posting, open one at the new school, move teachers.school_id. */
export async function transferAction(formData: FormData): Promise<void> {
  const removeClassLinks = formData.has("removeClassLinks");
  await run(formData, transferForm, "transferred", async (tx, input, teacherId, actorId) => {
    const result = await transferTeacher(tx, { teacherId, ...input, currentStartYear: input.currentStartYear ?? null, removeClassLinks, actorId });
    await recordAuditTx(tx, {
      action: "teacher.posting.transferred",
      entityType: "teacher",
      entityId: teacherId,
      metadata: {
        fromSchoolId: result.fromSchoolId,
        toSchoolId: input.toSchoolId,
        leftYear: input.leftYear,
        startYear: input.startYear,
        closedPostingId: result.closedPostingId,
        openedPostingId: result.openedPostingId,
        removedClassLinks: result.removedClassLinkIds.length,
        keptSubjectIds: (await keptRttSubjects(tx, teacherId)).map((s) => s.id),
      },
    });
  });
}

/** A correction: the current school was recorded wrongly; no history row. */
export async function correctAction(formData: FormData): Promise<void> {
  await run(formData, correctionForm, "corrected", async (tx, input, teacherId, actorId) => {
    const result = await correctCurrentSchool(tx, { teacherId, schoolId: input.schoolId, actorId });
    await recordAuditTx(tx, {
      action: "teacher.posting.corrected",
      entityType: "teacher",
      entityId: teacherId,
      metadata: {
        fromSchoolId: result.fromSchoolId,
        toSchoolId: input.schoolId,
        correctedPostingId: result.correctedPostingId,
        removedClassLinks: result.removedClassLinkIds.length,
        keptSubjectIds: (await keptRttSubjects(tx, teacherId)).map((s) => s.id),
      },
    });
  });
}

/** An earlier, closed posting the history lacks. */
export async function addEarlierAction(formData: FormData): Promise<void> {
  await run(formData, earlierForm, "added", async (tx, input, teacherId, actorId) => {
    const result = await addPastPosting(tx, { teacherId, schoolId: input.schoolId, startYear: input.startYear ?? null, endYear: input.endYear, actorId });
    await recordAuditTx(tx, {
      action: "teacher.posting.added",
      entityType: "teacher",
      entityId: teacherId,
      metadata: { postingId: result.postingId, schoolId: input.schoolId, startYear: input.startYear ?? null, endYear: input.endYear },
    });
  });
}
