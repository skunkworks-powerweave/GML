// 5-role model used across proxy, server components, and DB enums.
// Keep in sync with packages/db/src/schema/enums.ts roleEnum.
//
// THERE IS NO HIERARCHY. This module previously exported a ROLE_RANK map and
// compared with `>=`, which made every `requireRole([...])` call a MINIMUM-RANK
// FLOOR rather than an allow-list -- the check silently degraded to its weakest
// listed role. Two concrete consequences:
//
//   * `observer` and `mentor` both ranked 2, so each satisfied the other's
//     checks. Any observer could call signOffCycleAction -- the terminal,
//     locking transition on an observation cycle they were the observer for.
//   * `teacher` ranked 1, so ANY list containing "teacher" admitted EVERY
//     authenticated user. `admin/entities/sessions.ts` has
//     `mutateRoles: ["teacher", ...]`, and because the proxy matcher covers no
//     /api/* path, that broken predicate was the only guard on
//     POST /api/admin/data/sessions/import -- bulk row insert, open to any
//     signed-in user.
//
// Roles are now exact set membership. A caller that wants several roles must
// list every one of them; nothing is implied.

// `member` (spec 172, F1-06; migration 0044) is the inert base role of a login
// whose work is programme duties -- a trainer, an assistant, a training
// observer, a volunteer, an ASCEND participant. It grants nothing by itself:
// every surface admits roles by allow-list (LEGACY_ROLES, STAFF_ROLES,
// ADMIN_ROLES), and its duties are rows read per request (lib/training/access.ts).
export const ROLES = [
  "member",
  "teacher",
  "observer",
  "mentor",
  "programme_admin",
  "super_admin",
] as const;

export type RoleName = (typeof ROLES)[number];

const ROLE_SET: ReadonlySet<string> = new Set(ROLES);

/** Narrowing type guard -- use before trusting a role read off a session/JWT. */
export function isRoleName(value: unknown): value is RoleName {
  return typeof value === "string" && ROLE_SET.has(value);
}

/**
 * EXACT match. `super_admin` does NOT imply `teacher`; `mentor` does NOT imply
 * `observer`. If you want several roles, list them all.
 */
export function hasRole(actual: RoleName | string | undefined, required: RoleName): boolean {
  return actual === required;
}

/** True if `actual` is exactly one of `required`. */
export function hasAnyRole(
  actual: RoleName | string | undefined,
  required: readonly RoleName[],
): boolean {
  return actual !== undefined && (required as readonly string[]).includes(actual);
}

/** The two roles that administer the platform. Spelled out at call sites that need both. */
export const ADMIN_ROLES = ["programme_admin", "super_admin"] as const satisfies readonly RoleName[];

/**
 * The five roles that existed before spec 172. The legacy surfaces (/repo,
 * /teaching, /observation, /mentorship, ...) admit these only; a later role
 * reaches only what its programme grants open.
 */
export const LEGACY_ROLES = ["teacher", "observer", "mentor", ...ADMIN_ROLES] as const satisfies readonly RoleName[];

/**
 * The roles with the programme-wide Repository and RTT views. An allow-list, not
 * "everyone but a teacher": a role added later (spec 172's `member`) gets
 * own-only or nothing until a grant says otherwise.
 */
export const STAFF_ROLES = ["observer", "mentor", ...ADMIN_ROLES] as const satisfies readonly RoleName[];

/** Every role. Use where a surface really is open to all authenticated users. */
export const ALL_ROLES = ROLES;
