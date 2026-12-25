// The section gate and the database-backed row rules, for every admin grid
// path that reaches an entity's rows.
//
// ── WHY ──────────────────────────────────────────────────────────────────────
//
// observation-cycles and mentor-pairings re-serve the rows /observation and
// /mentorship keep behind section passwords, and the grid checked the ROLE
// only. A programme_admin who had never unlocked Observation -- or whose grant
// a rotation had just revoked -- could list, export, import, edit and delete
// every cycle. So an entity declares `gate`, and every path checks it here:
// the grid page and row actions redirect to the unlock page
// (assertSectionGate), the CSV routes answer 403 gate_required.
//
// The same paths skipped /observation/new's rule that a cycle's observer must
// be a live observer account, so the grid or a CSV could point a cycle at a
// mentor; `validate` runs that rule (and any like it) after zod.

import "server-only";
import { and, eq, type SQL } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { users } from "@gml/db/schema";
import { ADMIN_ROLES, type RoleName } from "@gml/shared/auth/roles";
import { onlySuperAdminRow } from "@/lib/ascend/super-admin-only";
import { getActiveGrant } from "@/lib/gates";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { secretLinks } from "./references";
import { touches } from "./rules";
import type { AdminDb, AdminEntity, AdminMessage, RowLookups } from "./types";

/**
 * Who may BULK-EXPORT an entity: its readers, but administrators only.
 *
 * The export authorised on readRoles, which says who may see the grid, and
 * several entities list non-admins there (mentor-pairings and rtt-attendance
 * list mentors; teachers lists mentors and observers; classes, subjects,
 * resources and sessions list teachers). The /admin pages were closed to them
 * by the proxy, but /api/* is not covered by it, so a mentor could download
 * every mentor's pairing roster -- which /mentorship scopes to the mentor's
 * own mentees -- and an observer every teacher's phone number. A whole-table
 * download is an administrative act; non-admin reads go through the scoped,
 * gated surfaces built for them (lib/gated-reads.ts).
 */
export function exportRolesFor(entity: AdminEntity): RoleName[] {
  return entity.readRoles.filter((r) => (ADMIN_ROLES as readonly string[]).includes(r));
}

/**
 * `where`, narrowed to the rows the entity shows and changes
 * (AdminEntity.rowScope): what every grid and CSV read of its own rows filters
 * on, so a row outside it is not there to list, open, update, delete or export.
 */
export function inScope(entity: AdminEntity, where?: SQL): SQL | undefined {
  return entity.rowScope ? and(where, entity.rowScope) : where;
}

/** True when `entity` has no gate, or `userId` holds an active grant for it. */
export async function entityGateOpen(entity: AdminEntity, userId: string): Promise<boolean> {
  if (!entity.gate) return true;
  return Boolean(await getActiveGrant(userId, entity.gate));
}

/**
 * The columns the entity fills in itself where a zod-valid row left them blank
 * (AdminEntity.fillIn), to be merged into the row before entityRowProblems
 * judges it. `conn` and `memo` as for entityRowProblems.
 */
export async function entityFilledColumns(
  entity: AdminEntity,
  row: Record<string, unknown>,
  conn: AdminDb = db as unknown as AdminDb,
  memo?: RowLookups,
): Promise<Record<string, unknown>> {
  if (!entity.fillIn) return {};
  return entity.fillIn(conn, row, memo);
}

/**
 * A field that declares `userRoles` links to a login of those roles, and a
 * live one: the same accounts its picker offers (admin/references.ts). The
 * picker only filters, so a posted id or a CSV id used to link ANY account,
 * an administrator's included. Judged when the field is set or changed, so a
 * link stored long ago (an account since given another role) does not block an
 * unrelated edit.
 */
async function wrongAccounts(
  entity: AdminEntity,
  row: Record<string, unknown>,
  before: Record<string, unknown> | undefined,
  conn: AdminDb,
): Promise<Record<string, AdminMessage>> {
  const problems: Record<string, AdminMessage> = {};
  for (const [field, meta] of Object.entries(entity.fields ?? {})) {
    const id = row[field];
    if (!meta.userRoles?.length || typeof id !== "string" || !id || !touches([field], row, before)) continue;
    const [account] = await conn
      .select({ role: users.role, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    // An account that is not there is the foreign key's to report.
    if (!account) continue;
    if (account.deletedAt) {
      problems[field] = { key: "validation.accountDeleted" };
    } else if (!meta.userRoles.includes(account.role as RoleName)) {
      const t = await getTranslations("adminData");
      const alternatives = new Intl.ListFormat(INTL_LOCALE[normalizeLocale(await getLocale())], { type: "disjunction" });
      const roles = alternatives.format(meta.userRoles.map((r) => t(`references.roleNoun.${r}`)));
      problems[field] = { key: "validation.accountRole", values: { roles } };
    }
  }
  return problems;
}

/**
 * The entity's database-backed field errors for a zod-valid row, or null:
 * field -> message key (admin/labels.ts problemsText says them).
 * `before` is the stored row an update replaces (absent on create); `conn` is
 * the transaction when the caller holds that row locked, so the check does not
 * wait on a second pool connection. `memo` is what an import has already read
 * (AdminEntity.validate); only the import passes one. `actorId` is the
 * signed-in writer's login, required so that no caller forgets it (a rule may
 * refuse her own records: AP-J).
 */
export async function entityRowProblems(
  entity: AdminEntity,
  row: Record<string, unknown>,
  before: Record<string, unknown> | undefined,
  conn: AdminDb = db as unknown as AdminDb,
  memo: RowLookups | undefined,
  actorId: string,
): Promise<Record<string, AdminMessage> | null> {
  const accounts = await wrongAccounts(entity, row, before, conn);
  // A link to a row its readers may not see (a teacher's unsent plan) is to a
  // row that does not exist, and no rule of the entity judges it.
  const hidden = await secretLinks(conn, entity, row, before, memo);
  const rules = hidden.length ? {} : ((await entity.validate?.(conn, row, before, memo, { id: actorId })) ?? {});
  const kept: Record<string, AdminMessage> = {};
  for (const [field, way] of Object.entries(entity.superAdminOnly?.(row, before) ?? {})) {
    if (!(await onlySuperAdminRow(conn, actorId, way, typeof before?.id === "string" ? before.id : null, memo))) kept[field] = { key: "validation.ascendSuperAdminOnly" };
  }
  // The entity's own message for a field wins (a cycle's observer must also be active).
  const problems = { ...accounts, ...rules, ...Object.fromEntries(hidden.map((f) => [f, { key: "dbError.missingRef" }])), ...kept };
  return Object.keys(problems).length ? problems : null;
}
