// Who may let somebody into ASCEND, let them back in, move them, or open their login: Super Admin, on every way (spec
// 175, D2). One question for all of them, asked on the server. A refusal is recorded, without a name.

import "server-only";
import { eq } from "drizzle-orm";
import { ascendParticipants, users } from "@gml/db/schema";
import type { AdminDb, RowLookups } from "@/admin/types";
import { noteAuditDegraded, recordAudit } from "@/lib/audit";
import type { Actor } from "@/lib/visibility";

/** `way`: a fixed word for the place that asked. `entityId`: what it was about, when there is an id. */
export async function onlySuperAdmin(actor: Actor, way: string, entityId: string | null = null): Promise<boolean> {
  if (actor.role === "super_admin") return true;
  const wrote = await recordAudit({ action: "ascend_access.refused", entityType: "ascend", entityId: entityId ?? undefined, userId: actor.id, metadata: { way, role: actor.role } });
  if (!wrote) noteAuditDegraded("lib/ascend/super-admin-only");
  return false;
}

/**
 * The same for the data tables, whose rules know the writer by id only: the role is read again. In an upload (`memo`)
 * each way is asked, and a refusal recorded, once for the file.
 */
export async function onlySuperAdminRow(db: AdminDb, actorId: string, way: string, entityId: string | null, memo?: RowLookups): Promise<boolean> {
  const key = `ascend-super-admin:${way}`;
  const known = memo?.get(key);
  if (typeof known === "boolean") return known;
  const [writer] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, actorId)).limit(1);
  const may = writer ? await onlySuperAdmin(writer, way, entityId) : false;
  memo?.set(key, may);
  return may;
}

/** Is this the login of an ASCEND participant, in any status? The private notes open for it in all of them. */
export async function isAscendLogin(db: Pick<AdminDb, "select">, userId: string): Promise<boolean> {
  return (await db.select({ id: ascendParticipants.id }).from(ascendParticipants).where(eq(ascendParticipants.userId, userId)).limit(1)).length > 0;
}
