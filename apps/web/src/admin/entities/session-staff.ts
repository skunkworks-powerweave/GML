import { z } from "zod";
import { eq } from "drizzle-orm";
import { programmeStaff, SESSION_RESPONSIBILITIES, sessionStaff } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage, RowLookups } from "../types";

// Who does what at which training session (migration 0047; spec 172 RT-16): a
// person staffed on a session as trainer, assistant trainer, training observer
// or support, always under a programme role of the SAME person. A COMPLIANCE
// RECORD: every grid and CSV write is audited inside its own transaction
// (auditInTransaction), and who assigned the duty is the server's to set
// (writeStamp).
//
// The person is the programme role's: `userId` is filled from the chosen role
// (fillIn) whatever was typed. Whether the duty is valid -- the role live on the
// session date, the duty fitting the role, the certification live for an
// indigenous trainer, an active login, a session not cancelled -- is the
// database's rule for every writer (session_staff_consistent, _post/019), and
// admin/db-errors.ts says each reason in the user's language.
//
// A duty is never DELETED. It is REMOVED: Edit the row and give a removal
// reason; the server stamps when and by whom (writeStamp). A removed duty stays
// as history and is not edited again, and a live duty keeps its session, role
// and responsibility (to change one, remove the duty and add another), so the
// record of who was staffed where is whole. Test:
// tests/behaviour/admin-session-staff.test.ts.

/** The programme role's person, read once per import (`memo`). */
async function personOfRole(db: AdminDb, row: Record<string, unknown>, memo?: RowLookups): Promise<Record<string, unknown>> {
  const id = row.programmeStaffId;
  if (typeof id !== "string") return {};
  const key = `staff-person:${id.toLowerCase()}`;
  let userId = memo?.get(key) as string | null | undefined;
  if (userId === undefined) {
    const [found] = await db.select({ userId: programmeStaff.userId }).from(programmeStaff).where(eq(programmeStaff.id, id)).limit(1);
    userId = found?.userId ?? null;
    memo?.set(key, userId);
  }
  return userId ? { userId } : {};
}

async function dutyRules(
  _db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  // fillIn found no such role: the foreign key would say it, but only as "programmeStaffId, userId".
  if (typeof row.programmeStaffId === "string" && typeof row.userId !== "string") {
    return { programmeStaffId: { key: "dbError.missingRef" } };
  }
  // A duty exists before it is removed.
  if (!before && row.removalReason) return { removalReason: { key: "validation.dutyRemovalOnCreate" } };
  return null;
}

function removeNotDelete(
  op: "update" | "delete",
  before: Record<string, unknown>,
  next?: Record<string, unknown>,
): AdminMessage | null {
  if (op === "delete") return { key: "guard.dutyUndeletable" };
  if (before.removedAt) return { key: "guard.dutyRemoved" };
  const moved = (["rttSessionId", "programmeStaffId", "responsibility"] as const).some((k) => next && next[k] !== before[k]);
  return moved ? { key: "guard.dutyKeepsPlace" } : null;
}

export const sessionStaffEntity: AdminEntity = {
  slug: "session-staff",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "session_staff",
  table: sessionStaff,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "rttSessionId" },
    { key: "programmeStaffId" },
    { key: "responsibility" },
    { key: "assignedAt" },
    { key: "removedAt" },
    { key: "removalReason" },
  ],
  formSchema: z.object({
    rttSessionId: z.string().uuid(),
    programmeStaffId: z.string().uuid(),
    // Always the chosen role's person (fillIn): shown so the form describes every required column.
    userId: z.string().uuid().optional().nullable(),
    responsibility: z.enum(SESSION_RESPONSIBILITIES),
    // Giving one removes the duty: removed_at and removed_by_user_id are stamped by the server.
    removalReason: z.string().trim().max(240).optional().nullable(),
  }),
  formFields: ["rttSessionId", "programmeStaffId", "userId", "responsibility", "removalReason"],
  writeStamp: ({ userId, op, before, after }) =>
    op === "create"
      ? { assignedByUserId: userId }
      : after?.removalReason && !before?.removedAt
        ? { removedAt: new Date(), removedByUserId: userId }
        : {},
  fillIn: personOfRole,
  validate: dutyRules,
  guardMutation: removeNotDelete,
  describeRow: (r) => `duty:${r.programmeStaffId}@${r.rttSessionId}`,
};
