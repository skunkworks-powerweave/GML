// Session access for the whole application.
//
// This module replaced Auth.js v5 (next-auth beta) with Supabase Auth. The
// EXPORTED SURFACE IS DELIBERATELY UNCHANGED -- `auth()` returns the same
// `{ user: { id, email, name, image, role } }` shape it always did, so the 58
// call sites that read a session did not have to be touched. What changed is
// where the answer comes from.
//
// WHAT WAS WRONG WITH THE OLD IMPLEMENTATION
//
//   * Uncontrolled self-registration. The Nodemailer provider plus
//     DrizzleAdapter auto-created a user row for ANY address that requested a
//     magic link, with role='teacher', active=true, and there was no signIn
//     callback to stop it. It was dormant only because SMTP_HOST was empty.
//   * The magic-link path never checked `users.active`, so a deactivated member
//     of staff could sign straight back in.
//   * The JWT carried role and active for EIGHT HOURS and the session callback
//     never re-read the database, so demotion, deactivation and admin lockout
//     had no effect at all until the token expired.
//   * The hand-rolled lockout (failed_login_count / locked_until) was a DoS in
//     both directions: anyone who knew an address could lock it at will, the
//     counter never decayed so one further guess re-locked it for another hour,
//     and `AccountLockedError` was an account-existence oracle.
//
// HOW THE NEW ONE ANSWERS EACH
//
// `getClaims()` verifies the access token's signature LOCALLY against the
// project's JWKS (this project signs ES256; the key set is fetched once and
// cached), so reading a session costs no network call. The database is asked on
// every request what the token cannot say: whether its session still stands and
// what the account may do now (see auth() and accountSession()).
//
// The claims themselves are minted by `public.custom_access_token_hook`
// (packages/db/src/migrations/_post/004). GoTrue calls it on sign-in AND on
// every refresh, and it refuses -- returns 403, mints nothing -- when the
// profile row is missing, inactive, or soft-deleted. That single function is
// what closes all four defects above:
//
//   * missing profile  => self-registration produces an account that cannot
//                         obtain a token, so it cannot load a single page;
//   * inactive profile => deactivation is honoured on the magic-link path too,
//                         because it is checked at mint time, not at provider
//                         time;
//   * re-read per mint => role and active are re-checked every refresh, so the
//                         stale window is one access-token lifetime rather than
//                         eight hours -- and for the two ADMINISTRATIVE roles
//                         there is no stale window at all (see auth() below);
//   * lockout          => deleted outright, with no per-account flag an
//                         attacker can set on someone else's behalf. Sign-in
//                         is throttled here instead (see signInAllowed): the
//                         per-IP limit in Supabase Auth sees only this server.
//
// FAIL-CLOSED. If the token carries no `user_role` claim, `auth()` returns
// null. That is the correct response to the most likely misconfiguration --
// the access-token hook not being enabled in the dashboard -- because the
// alternative, defaulting to 'teacher', would silently grant a role to
// principals the hook was supposed to reject.

import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { db } from "@gml/db";
import { isRoleName, type RoleName } from "@gml/shared/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSessionCookie } from "@/lib/supabase/cookies";
import { RENEWAL, renewal, renewed } from "@/lib/supabase/renewal";
import { sessionStands } from "@/lib/supabase/sessions";
import { rateLimit, rateLimitRefund } from "@/lib/rate-limit";
import { clientIpForRateLimit } from "@/lib/request-ip";
import { mustChangePassword } from "@/lib/password-policy";
import { effectiveRole } from "@/lib/training/access";

export type SessionUser = {
  id: string;
  email: string | null;
  name: string | null;
  image: string | null;
  role: RoleName;
  /**
   * An administrator set this password and it must be replaced first (the
   * proxy sends every page to /settings meanwhile). Read by Settings so its
   * notice does not depend on the ?password=required the redirect carries.
   */
  mustChangePassword?: boolean;
  /**
   * The teachers (or mentors) row of this login is inactive, but she still
   * holds a programme role or an active ASCEND participant profile (BQ-20):
   * the login stays, the teacher (mentor) surfaces do not. `role` is then "member", so
   * every page, API and menu that reads it treats her as a login with no
   * teacher (mentor) record; this flag only says why.
   */
  recordInactive?: boolean;
};

export type Session = { user: SessionUser };

/** Empty display claims are encoded as '' by the hook; treat them as absent. */
function orNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** The verified claims of this request's cookie, renewed if its pass has run out; null without a session. */
async function cookieClaims(): Promise<Record<string, unknown> | null> {
  try {
    const { value } = await renewed(async (r) => {
      const { data, error } = await (await createSupabaseServerClient(r)).auth.getClaims();
      return error ? null : ((data?.claims ?? null) as Record<string, unknown> | null);
    });
    return value;
  } catch {
    return null;
  }
}

/**
 * The current session, or null.
 *
 * Never throws: a Supabase outage, a malformed cookie and an unauthenticated
 * visitor all produce the same `null`, because every caller already treats null
 * as "not signed in" and redirects. Turning an outage into an unhandled
 * exception inside a layout would render a stack trace instead of /login.
 * (While the sign-in service is only busy, the proxy has answered before.)
 *
 * The token is honoured until it expires, up to an hour, and nothing can recall
 * one already issued. So its session is looked up as well (spec 175): one that
 * was ended -- a lost phone, a reset password, "sign out everywhere else" --
 * opens nothing from the next request on, and one that cannot be looked up is
 * not accepted.
 */
export async function auth(): Promise<Session | null> {
  const claims = await cookieClaims();
  if (!claims) return null;
  const [stands, session] = await Promise.all([sessionStands(claims.session_id, claims.sub).catch(() => false), accountSession(claims)]);
  return stands ? session : null;
}

/** The account behind verified claims, as it stands now: one check for the website's cookie and the phone's token. */
async function accountSession(claims: Record<string, unknown>): Promise<Session | null> {
  const id = typeof claims.sub === "string" ? claims.sub : null;
  const role = claims.user_role;

  // Both must be present. `isRoleName` rather than a cast: the claim is
  // attacker-visible in the token, and although the signature check above means
  // it cannot be attacker-CHOSEN, an unrecognised value arriving from a future
  // enum change should fail closed rather than flow into a role comparison.
  if (!id || !isRoleName(role)) return null;

  // THE TOKEN SAYS WHO; THE DATABASE SAYS WHAT THEY MAY STILL DO.
  //
  // The token's role is the one stored when it was minted, up to an hour ago.
  // So the account is read on every request,
  // for every role (spec 172, F1-04): a deactivated or re-roled mentor,
  // observer or teacher used to keep their old access for that long, as a
  // demoted super_admin once did. actorStatus answers null for a missing,
  // inactive or deleted profile, and for a login whose own record is
  // deactivated (a teacher's teachers row, a mentor's mentors row); auth()
  // then answers null everywhere, so pages send them to /login and APIs
  // answer 401 -- unless she still holds a responsibility (BQ-20), when only
  // that record's surfaces close; and for a member whose every responsibility
  // has ended (see actorStatus). The price is one primary-key read per
  // request, cached, and one more for a member or a closed record.
  const status = await actorStatus(id);
  if (!status) return null;

  return {
    user: {
      id,
      email: orNull(claims.email),
      name: orNull(claims.user_name),
      image: orNull(claims.user_image),
      role: status.role,
      mustChangePassword: mustChangePassword(claims.app_metadata),
      ...(status.recordInactive ? { recordInactive: true } : {}),
    },
  };
}

/** How long after following an emailed link it may be used to set a password. */
export const RECOVERY_WINDOW_SECONDS = 15 * 60;

/**
 * How a session that came from an emailed link is recorded in `amr`.
 *
 * The /auth/confirm links (README-deploy §2.3) are redeemed with POST /verify,
 * and GoTrue issues THAT session as "otp" whatever the link's type -- a
 * recovery link included (internal/api/verify.go:285, v2.196.0). Only the
 * older PKCE link, through /auth/callback, records "recovery" or "magiclink".
 * These are exactly the methods GoTrue's own Session.IsRecovery() accepts
 * (internal/models/factor.go), and it exempts them from its current-password
 * check for the same reason: each proves recent control of the mailbox.
 */
const EMAILED_LINK_METHODS: ReadonlySet<unknown> = new Set(["recovery", "otp", "magiclink"]);

/**
 * Did the current session come from an emailed link, recently?
 *
 *   "recovery"      yes, within RECOVERY_WINDOW_SECONDS
 *   "expired"       yes, but longer ago than that
 *   "not_recovery"  a session established some other way (a password)
 *   "signed_out"    no session
 *
 * WHY /login/reset NEEDS THIS. Setting a password there asks for no current
 * password, which is only acceptable because following the emailed link
 * proved control of the mailbox. The page used to accept ANY session, so an
 * unattended, signed-in school computer was enough to change the owner's
 * password and -- the action then ends every other session -- lock them out
 * everywhere. GoTrue records how a session was authenticated in the token's
 * `amr` claim: {"method":"password"} for a password sign-in, one of
 * EMAILED_LINK_METHODS for a link. The window bounds the same
 * unattended-computer case for a browser that DID follow a link and was then
 * left open.
 *
 * A MAGIC-LINK session counts too, and cannot be told apart: /auth/confirm
 * yields "otp" for both. So for fifteen minutes after signing in by magic
 * link, /login/reset will set a password without the current one. That proves
 * nothing less than a recovery link does -- whoever can read the mailbox can
 * request one of those at will.
 */
export async function recoverySessionState(): Promise<"recovery" | "expired" | "not_recovery" | "signed_out"> {
  const claims = await cookieClaims();
  if (!claims) return "signed_out";
  const amr = claims.amr;
  const entry = Array.isArray(amr)
    ? (amr as Array<{ method?: unknown; timestamp?: unknown }>).find((a) => EMAILED_LINK_METHODS.has(a?.method))
    : undefined;
  if (!entry) return "not_recovery";
  const at = typeof entry.timestamp === "number" ? entry.timestamp : 0;
  return Date.now() / 1000 - at <= RECOVERY_WINDOW_SECONDS ? "recovery" : "expired";
}

/**
 * The login's effective role now (effectiveRole, lib/training/access.ts), or
 * null when it is locked: a missing, inactive or soft-deleted profile -- the
 * access-token hook's refusals at mint time -- or every responsibility ended
 * (BQ-20, AP-C). A teacher or mentor whose own record is deactivated but who
 * still holds one is kept as a "member" and `recordInactive` says so. A failed
 * read is null: auth() fails closed.
 *
 * cache(): a page render calls auth() from the layout, the page and its guards;
 * within one request this is read once. Exported for proxy.ts, whose token
 * still says teacher or mentor for a kept login (it cannot see the record).
 */
export const actorStatus = cache(async (id: string): Promise<{ role: RoleName; recordInactive: boolean } | null> => {
  try {
    return await effectiveRole(db, id);
  } catch {
    return null;
  }
});

/**
 * After a correct password: is this account locked (effectiveRole, the same
 * rule as actorStatus)? "locked", "open", or "unknown" when it could not be
 * read (the sign-in is then refused as unavailable rather than let through).
 */
async function signInRecord(id: string): Promise<"locked" | "open" | "unknown"> {
  try {
    return (await effectiveRole(db, id)) ? "open" : "locked";
  } catch {
    return "unknown";
  }
}

/**
 * Why a password sign-in failed. A CODE, not a sentence: the login page renders
 * it in the user's language (login.error.* in the locale bundles), and the
 * English literals this used to return reached Hindi and Bhoti screens as-is.
 */
export type SignInError =
  | "invalid_credentials"
  | "inactive"
  | "email_not_confirmed"
  | "rate_limited"
  | "busy"
  | "unavailable";

/**
 * Sign in with email + password.
 *
 * Returns an error code rather than throwing. "No such account", "wrong
 * password" and "deactivated" deliberately share one code: distinguishing them
 * -- which the old AccountLockedError path did -- hands an attacker a
 * membership oracle for an organisation whose email addresses are guessable.
 * The other codes are safe because of WHEN they can occur (see
 * signInErrorCode).
 *
 * The session lands in this request's cookies, or in `client` for the phone
 * app (signInForTokens): the limits and the account check are the same.
 */
export async function signInWithPassword(
  email: string,
  password: string,
  client?: SupabaseClient,
): Promise<{ error: SignInError | null; userId?: string; mustChangePassword?: boolean }> {
  const allowed = await signInAllowed(email);
  if (allowed === "unavailable") return { error: "unavailable" };
  if (allowed === "limited") return { error: "rate_limited" };

  try {
    const supabase = client ?? (await createSupabaseServerClient());
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      const code = signInErrorCode(error);
      if (code !== "rate_limited") return { error: code };
      // The service had too much to do and did not look at the password, so this was no guess. Kept, these counts locked
      // a hall of 70 people behind one address out of sign-in for a quarter of an hour (spec 175).
      await refundSignIn(allowed);
      return { error: "busy" };
    }
    await refundSignIn(allowed);
    // The credentials were right, so the session exists: a login auth() would
    // lock (a closed record or a member with nothing left) is signed straight
    // back out of it and told what an inactive account is told. Like the hook's
    // 403, this is only reachable with the correct password.
    const userId = data.user?.id;
    const record = userId ? await signInRecord(userId) : "open";
    if (record !== "open") {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      return { error: record === "locked" ? "inactive" : "unavailable" };
    }
    return { error: null, userId, mustChangePassword: mustChangePassword(data.user?.app_metadata) };
  } catch {
    return { error: "unavailable" };
  }
}

/**
 * Map GoTrue's answer to what the person at the keyboard should be told.
 *
 * Everything used to collapse to "Incorrect email or password." except 403 and
 * 429, so an outage and an unconfirmed address both sent people to reset a
 * password that was fine.
 *
 *   unavailable          no answer, or a 5xx: nothing to do with the account.
 *   rate_limited         GoTrue's own limit, before it looks at the password.
 *                        signInWithPassword calls it "busy"; "rate_limited" is
 *                        then our own throttle (below).
 *   email_not_confirmed  GoTrue checks this AFTER verifying the password, so
 *                        only someone holding it can see it.
 *   inactive             a 403 from the access-token hook, which runs after a
 *                        successful password check: the credentials were right
 *                        and the profile is inactive or missing.
 *   invalid_credentials  everything else -- INCLUDING user_banned, which is how
 *                        a deactivated account answers. GoTrue checks the ban
 *                        BEFORE the password, so user_banned comes back for any
 *                        password at all; a distinct message would tell anyone
 *                        which addresses are deactivated accounts. Instead the
 *                        shared message says to contact the administrator if the
 *                        person is sure of their password.
 */
function signInErrorCode(error: unknown): Exclude<SignInError, "busy"> {
  const e = error as { status?: number; code?: string; name?: string };
  if (e.status === 429 || e.code === "over_request_rate_limit") return "rate_limited";
  if (e.name === "AuthRetryableFetchError" || !e.status || e.status >= 500) return "unavailable";
  if (e.code === "email_not_confirmed") return "email_not_confirmed";
  if (e.status === 403) return "inactive";
  return "invalid_credentials";
}

// ── Sign-in throttle ──────────────────────────────────────────────────────────
//
// THIS IS THE REAL CONTROL, NOT SUPABASE'S. GoTrue does rate-limit password
// sign-in per client IP -- but every call reaches it from this server, so it
// sees one client for the whole deployment. Where it applies no limit (a
// self-hosted stack) online guessing was unlimited; on hosted Supabase the one
// shared bucket means a single attacker exhausts sign-in for everyone.
//
// Two counters, both fixed 15-minute windows in Postgres (lib/rate-limit.ts),
// both counting FAILED attempts:
//
//   per account, per address   caps guessing at one person's password from one
//                              source. Keyed on the address as well as the
//                              email ON PURPOSE: an email-only key is exactly
//                              the lockout this codebase deleted -- a stranger
//                              who knows an address could keep its owner out
//                              with ten requests every quarter hour.
//   per address                caps spraying one guess across many accounts.
//                              Generous, because a training room or a school
//                              shares one public address behind NAT and a
//                              whole cohort signs in at once.
//
// Every attempt is counted before the password is checked, so concurrent
// attempts cannot all pass the check first, and a successful sign-in gives
// its count back. It used to keep it: a venue behind one NAT address was
// locked out after 100 CORRECT sign-ins, and onboarding costs each teacher two
// (the sign-in, and /settings re-checking the current password through here).
// Only a correct password earns a refund, or the service's own 429 (it did not
// look at the password), and only of its own count, so guesses stay capped.
//
// Distributed guessing from many addresses is beyond what an application
// limiter can see; README-deploy §2.2 has the Supabase settings for that.
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
const SIGN_IN_PER_ACCOUNT_PER_ADDRESS = 10;
const SIGN_IN_PER_ADDRESS = 100;

/** The counters one attempt was charged to. */
type SignInCharges = Array<{ bucket: string; id: string; windowStart: string }>;

/** Fails CLOSED: a limiter that cannot count answers "unavailable". */
async function signInAllowed(email: string): Promise<SignInCharges | "limited" | "unavailable"> {
  try {
    const ip = await clientIpForRateLimit();
    const addressKey = { bucket: "sign-in:address", id: ip };
    const address = await rateLimit({ ...addressKey, limit: SIGN_IN_PER_ADDRESS, windowMs: SIGN_IN_WINDOW_MS });
    if (!address.ok) return "limited";
    const accountKey = { bucket: "sign-in:account", id: `${email.trim().toLowerCase()}|${ip}` };
    const account = await rateLimit({ ...accountKey, limit: SIGN_IN_PER_ACCOUNT_PER_ADDRESS, windowMs: SIGN_IN_WINDOW_MS });
    if (!account.ok) return "limited";
    return [
      { ...addressKey, windowStart: address.windowStart },
      { ...accountKey, windowStart: account.windowStart },
    ];
  } catch {
    return "unavailable";
  }
}

/**
 * Give a successful sign-in's counts back. Best effort: a refund that fails
 * leaves the count one high, which is the old behaviour, and must never turn
 * a correct sign-in into a refusal.
 */
async function refundSignIn(charges: SignInCharges): Promise<void> {
  for (const c of charges) {
    try {
      await rateLimitRefund(c);
    } catch (err) {
      console.error(`[auth] could not refund the ${c.bucket} sign-in count:`, err);
    }
  }
}

// ── The phone app: the same login, carried as a bearer token (spec 174, F3) ───
//
// ONLY FOR /api/app/v1, and only behind lib/api-guards.ts: requireApiSession and
// requireApiRole call bearerSession when, and only when, a route hands them its
// request (tests/behaviour/app-api-source.test.ts). auth() above reads cookies
// and nothing else, so a token opens no page and no other route.

/** The provider without a cookie jar: nothing is read from this request's cookies or written to them. */
function tokenClient(r = renewal()): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    global: { fetch: r.fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

/** The provider could not say (out of reach, or busy), as against a refusal. */
const noAnswer = (error: unknown) => ["unavailable", "rate_limited"].includes(signInErrorCode(error));

/**
 * The session behind an access token, or null: the same three checks as auth()
 * (claims, the token's session, the account).
 *
 * "unavailable" when the provider or the database cannot say. The phone then
 * keeps what it has and tries again; "signed out" would be wrong.
 */
export async function bearerSession(token: string): Promise<Session | "unavailable" | null> {
  let claims: Record<string, unknown>;
  try {
    const { data, error } = await tokenClient().auth.getClaims(token);
    if (error) return noAnswer(error) ? "unavailable" : null;
    if (!data?.claims) return null;
    claims = data.claims as unknown as Record<string, unknown>;
  } catch {
    return null; // not a token the library can read
  }
  try {
    if (!(await sessionStands(claims.session_id, claims.sub))) return null;
  } catch {
    return "unavailable";
  }
  return accountSession(claims);
}

type AppTokens = { accessToken: string; refreshToken: string; expiresIn: number };

/** signInWithPassword with the tokens in hand instead of in cookies. The caller runs them through the guard, which also refuses a password that must be changed. A busy service is "rate_limited" to the phone: its contract knows no other word, and 429 means "try again" there. */
export async function signInForTokens(email: string, password: string): Promise<{ error: Exclude<SignInError, "busy"> } | { error: null; tokens: AppTokens }> {
  const client = tokenClient();
  const { error } = await signInWithPassword(email, password, client);
  if (error) return { error: error === "busy" ? "rate_limited" : error };
  const { data } = await client.auth.getSession(); // in this client's memory: it came in the answer above
  return data.session ? { error: null, tokens: tokensOf(data.session) } : { error: "unavailable" };
}

const tokensOf = (s: { access_token: string; refresh_token: string; expires_in: number }): AppTokens => ({
  accessToken: s.access_token,
  refreshToken: s.refresh_token,
  expiresIn: s.expires_in,
});

/**
 * New tokens for a refresh token. Counted per address in a bucket of its own, as
 * a sign-in is and for the same reason: the provider sees this server as one
 * client. A refresh that works is given back, and so is one that the provider was
 * too busy to look at. The provider's hook and then the guard (the route runs the
 * new token through it) check the account.
 */
export async function refreshTokens(refreshToken: string): Promise<{ error: Exclude<SignInError, "invalid_credentials" | "busy"> | "unauthenticated" } | { error: null; tokens: AppTokens }> {
  try {
    const key = { bucket: "app-refresh:address", id: await clientIpForRateLimit() };
    const counted = await rateLimit({ ...key, limit: SIGN_IN_PER_ADDRESS, windowMs: SIGN_IN_WINDOW_MS });
    if (!counted.ok) return { error: "rate_limited" };
    const { data, error } = await tokenClient(renewal([0, ...RENEWAL.waitsMs])).auth.refreshSession({ refresh_token: refreshToken });
    const code = error ? signInErrorCode(error) : null;
    if (!code || code === "rate_limited") await refundSignIn([{ ...key, windowStart: counted.windowStart }]);
    if (code) return { error: code === "invalid_credentials" ? "unauthenticated" : code };
    return data.session ? { error: null, tokens: tokensOf(data.session) } : { error: "unavailable" };
  } catch {
    return { error: "unavailable" };
  }
}

/** End the session of this access token at the provider, and no other. False when the provider did not answer. */
export async function endBearerSession(token: string): Promise<boolean> {
  try {
    const { error } = await tokenClient().auth.admin.signOut(token, "local");
    return !error || !noAnswer(error); // refused: it has no such session any more
  } catch {
    return false;
  }
}

/**
 * Sign out and redirect.
 *
 * scope 'local' clears this browser's session only. Ending the user's sessions
 * on every device is what the admin deactivate path does (lib/supabase/
 * sessions.ts), and is not what someone clicking "sign out" on a shared school
 * computer expects to happen to their phone.
 *
 * Audited first, while auth() can still say who is leaving. lib/audit is
 * imported lazily: it imports auth() from this module, and a sign-out is the
 * only place here that writes a row -- auth() itself, called on every render,
 * stays free of side effects.
 */
export async function signOut(opts?: { redirectTo?: string }): Promise<never> {
  try {
    const session = await auth();
    if (session) {
      const { recordAudit } = await import("@/lib/audit");
      await recordAudit({
        action: "auth.sign_out",
        entityType: "user",
        entityId: session.user.id,
        userId: session.user.id,
      });
    }
  } catch {
    // Best effort, like every audit write: never block leaving.
  }
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // The cookies go below, and the redirect still takes the user out.
  }
  // Whatever the service answered: a busy one keeps the cookie (lib/supabase/
  // renewal.ts), and the next person at a shared computer must not be her.
  const jar = await cookies();
  for (const { name } of jar.getAll()) if (isSessionCookie(name)) jar.delete(name);
  redirect(opts?.redirectTo ?? "/login");
}
