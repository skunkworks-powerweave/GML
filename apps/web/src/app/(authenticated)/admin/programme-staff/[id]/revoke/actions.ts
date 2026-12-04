"use server";

// Revoking a programme role (spec 172, RT-16): a trainer, assistant, observer
// or volunteer stops serving now, not at an end date. Needs a reason; sets
// revoked_at, revoked_by_user_id and revoke_reason and writes
// `programme_staff.revoked` in the SAME transaction. The database then removes
// the role's session duties from today on (_post/019 programme_staff_follow_up);
// past duties stay as history, and the login loses the duties' access on its
// next request (lib/training/access.ts). Fixed codes back to the page only.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, count, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@gml/db";
import { programmeStaff, sessionStaff } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { recordAuditTx } from "@/lib/audit";
import { isUuid } from "@/lib/ids";

const reasonForm = z.object({ reason: z.string().trim().min(1).max(240) });
const pageOf = (id: string) => `/admin/programme-staff/${id}/revoke`;

class Refused extends Error {
  constructor(readonly code: "notFound" | "alreadyRevoked") {
    super(code);
  }
}

export async function revokeProgrammeRoleAction(formData: FormData): Promise<void> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const id = formData.get("programmeStaffId");
  if (!isUuid(id)) redirect("/admin/data/programme-staff");
  const parsed = reasonForm.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) redirect(`${pageOf(id)}?error=reason`);
  const { reason } = parsed.data;

  let outcome = "done=revoked";
  try {
    await db.transaction(async (tx) => {
      const [role] = await tx.select().from(programmeStaff).where(eq(programmeStaff.id, id)).for("update");
      if (!role) throw new Refused("notFound");
      if (role.revokedAt) throw new Refused("alreadyRevoked");
      await tx
        .update(programmeStaff)
        .set({ revokedAt: sql`now()`, revokedByUserId: session.user.id, revokeReason: reason, updatedAt: sql`now()` })
        .where(eq(programmeStaff.id, id));
      const [removed] = await tx
        .select({ n: count() })
        .from(sessionStaff)
        .where(and(eq(sessionStaff.programmeStaffId, id), eq(sessionStaff.removalReason, "role revoked"), eq(sessionStaff.removedAt, sql`now()`)));
      await recordAuditTx(tx, {
        action: "programme_staff.revoked",
        entityType: "programme-staff",
        entityId: id,
        userId: session.user.id,
        metadata: { holderUserId: role.userId, staffRole: role.staffRole, reason, removedDuties: removed?.n ?? 0 },
      });
    });
  } catch (err) {
    if (err instanceof Refused) outcome = `error=${err.code}`;
    else {
      console.error("[programme_staff.revoke] failed", err);
      outcome = "error=failed";
    }
  }
  revalidatePath(pageOf(id));
  revalidatePath("/admin/data/programme-staff");
  redirect(`${pageOf(id)}?${outcome}`);
}
