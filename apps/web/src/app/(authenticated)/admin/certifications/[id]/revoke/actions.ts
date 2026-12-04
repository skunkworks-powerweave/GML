"use server";

// Revoking a certification (spec 172 RT-15, BD-4): the one thing an administrator
// does to it besides recording it. Revoking needs a reason, sets revoked_at,
// revoked_by_user_id and revoke_reason, and writes its `certification.revoked`
// audit row in the SAME transaction (recordAuditTx throws), so a revoke cannot
// land without its audit row.
//
// What follows from it is the database's, for every writer (_post/019
// certification_follow_up): the programme roles resting on the certification
// are revoked ('certification revoked') and, through them, those people's
// session duties from today on are removed ('role revoked'); past duties stay
// as history. The counts are read back for the audit row. The result goes back
// to the page as a redirect: ?done=revoked or ?error=<why not>, both fixed
// codes the page turns into a sentence in the administrator's language -- never
// text from the URL. Only programme_admin and super_admin reach any of this.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@gml/db";
import { certifications, programmeStaff, sessionStaff } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { recordAuditTx } from "@/lib/audit";
import { isUuid } from "@/lib/ids";

const ADMINS = ["programme_admin", "super_admin"] as const;
const reasonForm = z.object({ reason: z.string().trim().min(1).max(240) });

const pageOf = (id: string) => `/admin/certifications/${id}/revoke`;

/** A refusal the page names with a fixed code. */
class Refused extends Error {
  constructor(readonly code: "notFound" | "alreadyRevoked") {
    super(code);
  }
}

export async function revokeCertificationAction(formData: FormData): Promise<void> {
  const session = await requireRole([...ADMINS]);
  const id = formData.get("certificationId");
  if (!isUuid(id)) redirect("/admin/data/certifications");
  const parsed = reasonForm.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) redirect(`${pageOf(id)}?error=reason`);
  const { reason } = parsed.data;

  let outcome = "done=revoked";
  try {
    await db.transaction(async (tx) => {
      // Lock order, as the database's rules assume (_post/022): the roles on the certification, then
      // the certification. A role's own edit has its row locked before it can reach the certification.
      await tx
        .select({ id: programmeStaff.id })
        .from(programmeStaff)
        .where(and(eq(programmeStaff.certificationId, id), isNull(programmeStaff.revokedAt)))
        .orderBy(programmeStaff.id)
        .for("update");
      const [cert] = await tx.select().from(certifications).where(eq(certifications.id, id)).for("update");
      if (!cert) throw new Refused("notFound");
      if (cert.revokedAt) throw new Refused("alreadyRevoked");
      const roles = await tx
        .select({ id: programmeStaff.id })
        .from(programmeStaff)
        .where(and(eq(programmeStaff.certificationId, id), isNull(programmeStaff.revokedAt)));

      // now(), so the roles and duties the database ends in this transaction carry the same instant.
      await tx
        .update(certifications)
        .set({ revokedAt: sql`now()`, revokedByUserId: session.user.id, revokeReason: reason, updatedAt: sql`now()` })
        .where(eq(certifications.id, id));

      const [removed] = roles.length
        ? await tx
            .select({ n: count() })
            .from(sessionStaff)
            .where(
              and(
                inArray(sessionStaff.programmeStaffId, roles.map((r) => r.id)),
                eq(sessionStaff.removalReason, "role revoked"),
                eq(sessionStaff.removedAt, sql`now()`),
              ),
            )
        : [{ n: 0 }];

      await recordAuditTx(tx, {
        action: "certification.revoked",
        entityType: "certifications",
        entityId: id,
        metadata: {
          holderUserId: cert.userId,
          kind: cert.kind,
          reason,
          revokedRoles: roles.length,
          removedDuties: removed?.n ?? 0,
        },
      });
    });
  } catch (err) {
    if (err instanceof Refused) outcome = `error=${err.code}`;
    else {
      console.error("[certification.revoke] failed", err);
      outcome = "error=failed";
    }
  }
  revalidatePath(pageOf(id));
  revalidatePath("/admin/data/certifications");
  redirect(`${pageOf(id)}?${outcome}`);
}
