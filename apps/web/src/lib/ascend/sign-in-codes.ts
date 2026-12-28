// One-time codes (spec 175): with a code an ASCEND participant chooses a password for the login that is linked to them.
// Nobody else ever knows that password.
//
//   issue   the administrator sees the code once, in the answer of the action. Stored is a slow fingerprint (scrypt)
//   use     reserve in the database; set the password at the sign-in service; close. No database connection is held
//           while the service works: there are eight for the whole LMS, and a full hall would take them all
//   end     "used"; "uncertain", when nobody knows whether the service set the password; or "cancelled". _post/033
//           keeps an end, and ends an open code itself when the login or the participation is changed or switched off
//
// A first code is for a login nobody has used, so either administrator may give it. Once somebody has chosen a password,
// or may have, only Super Admin opens the login again (a renewal), because it shows private reflections. A renewal ends
// the old password and every session at once, not when the new code is used: the lost phone may know them. Teachers,
// mentors, observers, staff and administrators never get a code, also when they take part in ASCEND themselves. All of
// that is asked when a code is issued and again when it is used.
//
// Neither the code nor the username goes into a log, an audit row, an address or a notification.

import "server-only";
import { randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@gml/db";
import { ascendParticipants, ascendSignInCodes } from "@gml/db/schema";
import type { RoleName } from "@gml/shared/auth/roles";
import { said, setLoginPassword } from "@/lib/accounts";
import { recordAuditTx } from "@/lib/audit";
import { notifyLocalized } from "@/lib/notify-localized";
import { rateLimit, rateLimitRefund } from "@/lib/rate-limit";
import { clientIpForRateLimit } from "@/lib/request-ip";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { supabaseAdmin } from "@/lib/supabase/server";
import { revokeAllSessions } from "@/lib/supabase/sessions";
import type { Db } from "@/lib/visibility";
import { giveUsername, usernameFrom, type Tx } from "./username";

export type Purpose = "first" | "renewal";
type Actor = { id: string; role: RoleName };

/** The longest wait for the sign-in service. Well under the two minutes for which a request may hold a code. */
export const SERVICE = { waitMs: 20_000 };

// ── The code itself ───────────────────────────────────────────────────────────

// Without what looks alike on a screen or in handwriting: 0 O, 1 I L, 2 Z, 5 S, 8 B, U V.
const SIGNS = "34679ACDEFGHJKMNPQRTVWXY";
const newCode = () => Array.from({ length: 10 }, () => SIGNS[randomInt(SIGNS.length)]).join("");
/** Capitals, spaces and the hyphen do not matter. */
const bare = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40);

const slow = promisify(scrypt) as (secret: string, salt: Buffer, length: number) => Promise<Buffer>;
async function fingerprint(code: string, salt: Buffer = randomBytes(16)): Promise<string> {
  return `${salt.toString("base64url")}.${(await slow(code, salt, 32)).toString("base64url")}`;
}
/** Compared with this when there is no code, so that the answer takes as long. */
const NO_CODE = `${"A".repeat(22)}.${"A".repeat(43)}`;
async function matches(code: string, stored: string): Promise<boolean> {
  const mine = Buffer.from(await fingerprint(code, Buffer.from(stored.split(".")[0]!, "base64url")));
  const theirs = Buffer.from(stored);
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

// ── What is known about the login ─────────────────────────────────────────────

/** Why no code is possible: for anybody (the first four), or no first code (the last two). */
export type NoCode = "no_login" | "not_simple" | "inactive" | "unconfirmed" | "used" | "left";

type Login = {
  userId: string;
  email: string;
  why: NoCode | null;
  /** Everything that must still be the same when the service has answered. */
  seen: string;
};

/**
 * The login of a participant as it stands now, and why a code of this purpose is not possible for it. Null when there is
 * no such participant. Throws when the sign-in service's own table cannot be read: whether a login was ever used is
 * recorded there, and without knowing it nobody gets a code.
 */
async function loginOf(conn: Pick<Db, "execute">, participantId: string, purpose: Purpose): Promise<Login | null> {
  const { rows } = await conn.execute(sql`
    SELECT l.user_id AS "userId", l.email, l.seen,
           CASE WHEN l.user_id IS NULL THEN 'no_login'
                WHEN NOT l.simple THEN 'not_simple'
                WHEN NOT l.open THEN 'inactive'
                WHEN l.confirmed IS NOT TRUE THEN 'unconfirmed'
                WHEN ${purpose} = 'first' AND l.used THEN 'used'
                WHEN ${purpose} = 'first' AND l.has_left THEN 'left' END AS why
      FROM (SELECT p.user_id, u.email, f.simple, f.open,
                   a.email_confirmed_at IS NOT NULL AND a.email <> '' AS confirmed,
                   a.last_sign_in_at IS NOT NULL
                     OR EXISTS (SELECT 1 FROM ascend_sign_in_codes c
                                 WHERE (c.participant_id = p.id OR c.user_id = p.user_id)
                                   AND (num_nonnulls(c.used_at, c.uncertain_at) > 0 OR c.reserved_at < now() - interval '2 minutes')) AS used,
                   e.has_left,
                   concat_ws('|', p.user_id, f.open, f.simple, u.role, e.states) AS seen
              FROM ascend_participants p
              LEFT JOIN users u ON u.id = p.user_id
              LEFT JOIN auth.users a ON a.id = p.user_id
              CROSS JOIN LATERAL (
                SELECT p.active AND u.active AND u.deleted_at IS NULL AS open,
                       u.role = 'member'
                         AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.user_id = u.id)
                         AND NOT EXISTS (SELECT 1 FROM mentors m WHERE m.user_id = u.id)
                         AND NOT EXISTS (SELECT 1 FROM programme_staff s WHERE s.user_id = u.id AND s.revoked_at IS NULL
                                            AND (s.valid_to IS NULL OR s.valid_to >= (now() AT TIME ZONE 'Asia/Kolkata')::date)) AS simple) f
              CROSS JOIN LATERAL (
                SELECT coalesce(bool_and(e.status NOT IN ('active', 'paused', 'completed')), true) AS has_left, string_agg(e.id::text || e.status, ',' ORDER BY e.id) AS states
                  FROM programme_enrolments e WHERE e.ascend_participant_id = p.id) e
             WHERE p.id = ${participantId}::uuid) l`);
  return (rows[0] as Login | undefined) ?? null;
}

const living = and(isNull(ascendSignInCodes.usedAt), isNull(ascendSignInCodes.uncertainAt), isNull(ascendSignInCodes.cancelledAt));

/** One thing at a time for a participant. A request that has held a code for two minutes has died: that code has ended, and nobody knows how. */
async function takeTurn(tx: Tx, participantId: string): Promise<void> {
  await tx.execute(sql`SELECT 1 FROM ascend_participants WHERE id = ${participantId}::uuid FOR NO KEY UPDATE`);
  await tx
    .update(ascendSignInCodes)
    .set({ uncertainAt: sql`now()` })
    .where(and(eq(ascendSignInCodes.participantId, participantId), living, sql`${ascendSignInCodes.reservedAt} < now() - interval '2 minutes'`));
}

const audit = (tx: Tx, event: "issued" | "cancelled" | "used" | "renewal_started", participantId: string, userId: string, metadata: Record<string, unknown>) =>
  recordAuditTx(tx, { action: `ascend_sign_in_code.${event}`, entityType: "ascend_participant", entityId: participantId, userId, metadata });

/** End the living code, after takeTurn. False while a request holds it: that one cannot be cancelled. */
async function endLiving(tx: Tx, participantId: string, byUserId: string): Promise<boolean> {
  const mine = and(eq(ascendSignInCodes.participantId, participantId), living);
  const held = await tx.select({ id: ascendSignInCodes.id }).from(ascendSignInCodes).where(and(mine, sql`${ascendSignInCodes.reservedAt} IS NOT NULL`));
  if (held.length) return false;
  const ended = await tx.update(ascendSignInCodes).set({ cancelledAt: sql`now()`, cancelledByUserId: byUserId }).where(mine).returning({ id: ascendSignInCodes.id, purpose: ascendSignInCodes.purpose });
  for (const { id, purpose } of ended) await audit(tx, "cancelled", participantId, byUserId, { codeId: id, purpose });
  return true;
}

// ── Issue and cancel ──────────────────────────────────────────────────────────

export type IssueError =
  | NoCode
  | "forbidden"
  | "in_use"
  | "unavailable"
  /** A renewal without a clear answer of the service: the old password may work or not. There is no code; press again. */
  | "unfinished";
export type Issued = { username: string; code: string; expiresAt: Date };

/**
 * A new code, open for 72 hours; the living one ends. The answer is the only place where the code is ever readable. The
 * participant gets a username with the first code, if there is none yet.
 */
export async function issueCode(actor: Actor, participantId: string, purpose: Purpose): Promise<{ ok: true; issued: Issued } | { ok: false; error: IssueError }> {
  if (!(actor.role === "super_admin" || (actor.role === "programme_admin" && purpose === "first"))) return { ok: false, error: "forbidden" };
  /** The login that may get a code now, with the living one ended. */
  const ready = async (tx: Tx): Promise<{ login: Login } | { error: IssueError }> => {
    await takeTurn(tx, participantId);
    const login = await loginOf(tx, participantId, purpose);
    if (!login || login.why) return { error: login?.why ?? "no_login" };
    return (await endLiving(tx, participantId, actor.id)) ? { login } : { error: "in_use" };
  };
  try {
    let shut: string | null = null;
    if (purpose === "renewal") {
      const admin = supabaseAdmin(SERVICE.waitMs);
      const r = await db.transaction(async (tx) => {
        const now = await ready(tx);
        if ("login" in now) await audit(tx, "renewal_started", participantId, actor.id, {});
        return now;
      });
      if ("error" in r) return { ok: false, error: r.error };
      shut = r.login.userId;
      // A password that nobody knows. Setting it ends every session; asked again, because a sign-in may have been under way.
      if ((await setLoginPassword(admin, shut, randomBytes(32).toString("base64url"))) !== "done" || !(await revokeAllSessions(shut)).ok) return { ok: false, error: "unfinished" };
      await tellOwner(shut);
    }
    const code = newCode();
    const codeHash = await fingerprint(code);
    return await db.transaction(async (tx) => {
      const r = await ready(tx);
      if ("error" in r) return { ok: false, error: r.error };
      if (shut && shut !== r.login.userId) return { ok: false, error: "unavailable" }; // another login was linked meanwhile
      const username = (await giveUsername(tx, participantId))!;
      const [row] = await tx
        .insert(ascendSignInCodes)
        .values({ participantId, userId: r.login.userId, purpose, codeHash, issuedByUserId: actor.id, expiresAt: sql`now() + interval '72 hours'` })
        .returning({ id: ascendSignInCodes.id, expiresAt: ascendSignInCodes.expiresAt });
      await audit(tx, "issued", participantId, actor.id, { codeId: row!.id, purpose, expiresAt: row!.expiresAt.toISOString() });
      return { ok: true, issued: { username, code: `${code.slice(0, 5)}-${code.slice(5)}`, expiresAt: row!.expiresAt } };
    });
  } catch (err) {
    console.error(`[ascend] no code was issued for participant ${participantId}:`, said(err));
    return { ok: false, error: "unavailable" };
  }
}

export type CodeState = "open" | "in_use" | "expired" | "used" | "uncertain" | "cancelled";
/**
 * For the participant's page: which kind of code this login could get now (null: none, and `why`), and how the newest one
 * stands. `at`: until when it is open, or since when it is not. Null when the service's own table cannot be read.
 */
export async function signInCodeOf(participantId: string): Promise<{ may: Purpose | null; why: NoCode | null; code: { state: CodeState; at: Date; issuedBy: string | null } | null } | null> {
  try {
    const login = await loginOf(db, participantId, "first");
    const why = login ? login.why : "no_login";
    const { rows } = await db.execute(sql`
      SELECT issued_by_user_id AS "issuedBy", coalesce(used_at, uncertain_at, cancelled_at, reserved_at, expires_at) AS at,
             CASE WHEN used_at IS NOT NULL THEN 'used'
                  WHEN cancelled_at IS NOT NULL THEN 'cancelled'
                  WHEN uncertain_at IS NOT NULL OR reserved_at < now() - interval '2 minutes' THEN 'uncertain'
                  WHEN reserved_at IS NOT NULL THEN 'in_use'
                  WHEN expires_at <= now() THEN 'expired'
                  ELSE 'open' END AS state
        FROM ascend_sign_in_codes WHERE participant_id = ${participantId}::uuid ORDER BY issued_at DESC LIMIT 1`);
    const code = rows[0] as { state: CodeState; at: string | Date; issuedBy: string | null } | undefined;
    return { may: why === null ? "first" : why === "used" || why === "left" ? "renewal" : null, why, code: code ? { ...code, at: new Date(code.at) } : null };
  } catch (err) {
    console.error(`[ascend] the login of participant ${participantId} could not be looked up:`, said(err));
    return null;
  }
}

// ── What the owner is told after a renewal ────────────────────────────────────

/**
 * Into the owner's own list, on the website and the phone, each time an administrator opens the login again: with a renewal
 * or with a password. Unlike the page below, a sign-in by whoever got in first does not use it up. Never throws.
 */
export async function tellOwner(userId: string): Promise<void> {
  await notifyLocalized(db, "login", [
    {
      userId,
      kind: "sign_in",
      text: (t, intl) => ({
        subject: t("renewed.title"),
        body: `${t("renewed.body", { date: new Date().toLocaleDateString(intl, { dateStyle: "long", timeZone: PROGRAMME_TIME_ZONE }) })} ${t("renewed.notYou")}`,
      }),
    },
  ]);
}

/**
 * Whether this login was renewed since its owner was last here, so ask before recordSignIn. The owner is told at once, in
 * case nobody asked for it. When it cannot be read there is no notice: a sign-in does not fail for it.
 */
export async function renewedSinceLastVisit(userId: string): Promise<boolean> {
  try {
    const { rows } = await db.execute(sql`
      SELECT 1 FROM ascend_sign_in_codes c JOIN users u ON u.id = c.user_id
       WHERE c.user_id = ${userId}::uuid AND c.purpose = 'renewal' AND c.issued_at > coalesce(u.last_seen_at, '-infinity') LIMIT 1`);
    return rows.length > 0;
  } catch (err) {
    console.error(`[ascend] whether login ${userId} was renewed is not known:`, said(err));
    return false;
  }
}

/** When this login was last renewed, for the page that tells its owner. */
export async function lastRenewal(userId: string): Promise<Date | null> {
  const [r] = await db.select({ at: sql<string | null>`max(${ascendSignInCodes.issuedAt})` }).from(ascendSignInCodes).where(and(eq(ascendSignInCodes.userId, userId), eq(ascendSignInCodes.purpose, "renewal")));
  return r?.at ? new Date(r.at) : null;
}

/** End the living code without a new one. Only the administrator who issued it, or Super Admin. */
export async function cancelCode(actor: Actor, participantId: string): Promise<"cancelled" | "none" | "in_use" | "forbidden" | "unavailable"> {
  try {
    return await db.transaction(async (tx) => {
      await takeTurn(tx, participantId);
      const [code] = await tx.select({ by: ascendSignInCodes.issuedByUserId }).from(ascendSignInCodes).where(and(eq(ascendSignInCodes.participantId, participantId), living));
      if (!code) return "none";
      if (actor.role !== "super_admin" && code.by !== actor.id) return "forbidden";
      return (await endLiving(tx, participantId, actor.id)) ? "cancelled" : "in_use";
    });
  } catch (err) {
    console.error(`[ascend] the code of participant ${participantId} was not cancelled:`, said(err));
    return "unavailable";
  }
}

/**
 * Before an administrator sets a password for a login: its open code ends, or it could undo that password. False while
 * somebody is choosing one with the code: then the administrator waits. True for a login that is no participant's.
 */
export async function cancelCodes(userId: string, byUserId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [p] = await tx.select({ id: ascendParticipants.id }).from(ascendParticipants).where(eq(ascendParticipants.userId, userId));
    if (!p) return true;
    await takeTurn(tx, p.id);
    return endLiving(tx, p.id, byUserId);
  });
}

// ── Use ───────────────────────────────────────────────────────────────────────

export type UseError =
  /** Wrong, old, used, cancelled, unknown, in use, or not for this login any more: one answer for all of them. */
  | "refused"
  | "rate_limited"
  /** Nothing was changed, and the code is as it was. */
  | "unavailable"
  | "weak_password"
  /** Nobody knows whether the password was set. */
  | "uncertain"
  /** The password was set, and meanwhile the login was switched off or changed. */
  | "changed";

const WINDOW_MS = 15 * 60 * 1000;
// Counters of their own: wrong codes use up nobody's password tries, and not those of a whole hall behind one address.
// shortcut: 300 for one address is an assumption (70 people, four mistakes each); measure it with the first training day.
const LIMITS = [
  { bucket: "sign-in-code:address", limit: 300, of: (_who: string, ip: string) => ip },
  { bucket: "sign-in-code:person", limit: 10, of: (who: string, ip: string) => `${who}|${ip}` },
];

/**
 * Choose a password with a code. `ok` only when the service has confirmed the password, the code is closed and the login
 * still stands as it did; the caller may then sign the person in.
 */
export async function redeemCode(typed: { username: string; code: string; password: string }): Promise<{ ok: true; userId: string; email: string } | { ok: false; error: UseError }> {
  const refused = (error: UseError) => ({ ok: false, error }) as const;
  const username = usernameFrom(typed.username);
  const given = bare(typed.code);
  try {
    const admin = supabaseAdmin(SERVICE.waitMs);
    // Counted before the code is looked at, and given back when it was right: tries at the same moment cannot all slip through.
    const ip = await clientIpForRateLimit();
    const counted: { bucket: string; id: string; windowStart: string }[] = [];
    for (const { bucket, limit, of } of LIMITS) {
      const key = { bucket, id: of(username ?? bare(typed.username), ip) };
      const r = await rateLimit({ ...key, limit, windowMs: WINDOW_MS });
      if (!r.ok) return refused("rate_limited");
      counted.push({ ...key, windowStart: r.windowStart });
    }

    const [code] = await db
      .select({ id: ascendSignInCodes.id, participantId: ascendSignInCodes.participantId, userId: ascendSignInCodes.userId, purpose: ascendSignInCodes.purpose, hash: ascendSignInCodes.codeHash })
      .from(ascendSignInCodes)
      .innerJoin(ascendParticipants, eq(ascendParticipants.id, ascendSignInCodes.participantId))
      .where(and(eq(ascendParticipants.accessId, username ?? ""), living, gt(ascendSignInCodes.expiresAt, sql`now()`)));
    if (!(await matches(given, code?.hash ?? NO_CODE)) || !code) return refused("refused");
    for (const c of counted) await rateLimitRefund(c);

    const { participantId, userId } = code;
    const purpose = code.purpose as Purpose;
    const reservationId = randomUUID();
    const before = await db.transaction(async (tx) => {
      await takeTurn(tx, participantId);
      const login = await loginOf(tx, participantId, purpose);
      if (!login || login.why || login.userId !== userId) return null;
      const held = await tx
        .update(ascendSignInCodes)
        .set({ reservedAt: sql`now()`, reservationId })
        .where(
          and(
            eq(ascendSignInCodes.id, code.id),
            living,
            isNull(ascendSignInCodes.reservedAt),
            gt(ascendSignInCodes.expiresAt, sql`now()`),
            // Somebody has signed in since it was given (a reset by e-mail, say): the owner is in again and needs no code.
            sql`NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = ${userId}::uuid AND a.last_sign_in_at > ${ascendSignInCodes.issuedAt})`,
          ),
        )
        .returning({ id: ascendSignInCodes.id });
      return held.length ? login : null;
    });
    if (!before) return refused("refused");

    const answer = await setLoginPassword(admin, userId, typed.password);

    const mine = and(eq(ascendSignInCodes.id, code.id), eq(ascendSignInCodes.reservationId, reservationId), living);
    if (answer === "weak" || answer === "refused") {
      // Free again, unless the login was changed or switched off meanwhile: the rule that ends an open code passed over this one.
      const free = await db.transaction(async (tx) => {
        await takeTurn(tx, participantId);
        const same = (await loginOf(tx, participantId, "renewal"))?.seen === before.seen;
        const [code] = await tx
          .update(ascendSignInCodes)
          .set({ reservedAt: null, reservationId: null, cancelledAt: same ? null : sql`now()` })
          .where(mine)
          .returning({ endedAt: ascendSignInCodes.cancelledAt });
        // The database ends it too, when whoever gave it lost that right meanwhile.
        return code?.endedAt === null;
      });
      return refused(!free ? "refused" : answer === "weak" ? "weak_password" : "unavailable");
    }
    return await close();

    /** From here on the password may have been set, so nothing that goes wrong may say otherwise. */
    async function close() {
      try {
        const certain = answer === "done";
        const closed = await db.transaction(async (tx) => {
          const row = await tx.update(ascendSignInCodes).set(certain ? { usedAt: sql`now()` } : { uncertainAt: sql`now()` }).where(mine).returning({ id: ascendSignInCodes.id });
          if (row.length) await audit(tx, "used", participantId, userId, { codeId: code!.id, purpose, certain });
          return row.length > 0;
        });
        if (!certain || !closed) return refused("uncertain");
        const after = await loginOf(db, participantId, "renewal");
        if (after?.seen === before!.seen && !after.why) return { ok: true, userId, email: before!.email } as const;
        await revokeAllSessions(userId);
        return refused("changed");
      } catch (err) {
        console.error(`[ascend] the use of code ${code!.id} was not closed:`, said(err));
        return refused("uncertain");
      }
    }
  } catch (err) {
    console.error("[ascend] a code could not be used:", said(err));
    return refused("unavailable");
  }
}
