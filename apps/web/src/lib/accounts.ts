// Making a login: the steps /admin/users (createUserAction) and the bulk
// onboarding of participants (lib/programmes/onboarding.ts) share. Messages are
// the callers' (each says what happened in its own words); these only do the
// work and report what they did.
//
// THE ORDER MATTERS. GoTrue makes the login first, and its on_auth_user_created
// trigger writes the profile as an INACTIVE teacher; upsertProfile then makes it
// what the caller asked for. If a later step fails, rollbackNewAccount removes
// the profile before the login (public.users.id references auth.users ON
// DELETE RESTRICT, _post/003), so an account cannot be left that signs in with
// a password somebody chose.

import "server-only";
import { sql } from "drizzle-orm";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RoleName } from "@gml/shared/auth/roles";
import { MUST_CHANGE_PASSWORD } from "@/lib/password-policy";
import type { Db } from "@/lib/visibility";

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Create the GoTrue login. `error` is what Supabase said (a duplicate address,
 * a refused password), passed on as it comes, and `code` its error code
 * (`email_exists` for an address already registered); null when it said nothing.
 */
export async function createAuthLogin(
  admin: SupabaseClient,
  input: { email: string; name: string; password: string; onboarding?: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string | null; code: string | null }> {
  const { data, error } = await admin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    // Without this GoTrue treats the address as unconfirmed and refuses
    // password sign-in -- the account would exist, look right, and not work.
    // There is no confirmation email to wait for: SMTP is deferred.
    email_confirm: true,
    user_metadata: { name: input.name },
    // Whoever chose this password is not its holder; the holder must replace
    // it before using the site (lib/password-policy.ts, enforced in proxy.ts).
    // `onboarding` says which row of a list the login is being made for: should the answer be lost, the next upload knows it again.
    app_metadata: { [MUST_CHANGE_PASSWORD]: true, ...(input.onboarding ? { onboarding: input.onboarding } : {}) },
  });
  if (error || !data?.user) {
    return { ok: false, error: error?.message ?? null, code: (error as { code?: string } | null)?.code ?? null };
  }
  return { ok: true, id: data.user.id };
}

/**
 * Set a login's password with the service role and, in the same request, take away the mark that somebody else chose it.
 * What the service said:
 *   "done"      the password is set (and every session of the login has ended)
 *   "weak"      it does not take this password: nothing has changed
 *   "refused"   it did not take the request (busy, no such login): nothing has changed
 *   "unknown"   no clear answer. It may have set the password or not, so no caller may say that it did
 */
export async function setLoginPassword(admin: SupabaseClient, userId: string, password: string): Promise<"done" | "weak" | "refused" | "unknown"> {
  try {
    const { error } = await admin.auth.admin.updateUserById(userId, { password, app_metadata: { [MUST_CHANGE_PASSWORD]: null } });
    if (!error) return "done";
    if (error.code === "weak_password") return "weak";
    const { status } = error;
    return status && status >= 400 && status < 500 && status !== 408 ? "refused" : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Make the new login's profile active with this role. The on_auth_user_created
 * trigger has already written it as an INACTIVE teacher, so this is an upsert
 * rather than an insert.
 */
export async function upsertProfile(
  conn: DbOrTx,
  input: { id: string; email: string; name: string | null; role: RoleName },
): Promise<void> {
  await conn.execute(sql`
    INSERT INTO public.users (id, email, name, role, active, default_locale)
    VALUES (${input.id}::uuid, ${input.email}, ${input.name || null}, ${input.role}::public.role, true, 'en')
    ON CONFLICT (id) DO UPDATE
      SET role = EXCLUDED.role,
          name = COALESCE(EXCLUDED.name, public.users.name),
          active = true,
          deleted_at = NULL,
          updated_at = now()
  `);
}

/** For a log line: what went wrong, without the values. Drizzle quotes the query's, and the detail of a database error can quote a whole row. */
export const said = (err: unknown) => ((err as { cause?: Error }).cause ?? (err as Error)).message;

/**
 * Undo a login that was made and could not be finished. Never throws. "ok" when
 * nothing is left; "profile_left" when the profile could not be removed (so the
 * login cannot be either: it is still listed on /admin/users); "login_left"
 * when the login could not be (it must be removed in the Supabase dashboard).
 *
 * auth-js RETURNS a failed deleteUser as {error} rather than throwing, so the
 * result is checked: a `.catch(() => undefined)` could never fire, and a failed
 * rollback would still be reported as "nothing was created".
 */
export async function rollbackNewAccount(
  admin: SupabaseClient,
  conn: Db,
  newId: string,
): Promise<"ok" | "profile_left" | "login_left"> {
  try {
    await conn.execute(sql`DELETE FROM public.users WHERE id = ${newId}::uuid`);
  } catch (err) {
    console.error(`[accounts] could not remove the profile of the half-created account ${newId}:`, said(err));
    return "profile_left";
  }
  try {
    const { error } = await admin.auth.admin.deleteUser(newId);
    if (error) throw error;
    return "ok";
  } catch (err) {
    console.error(`[accounts] could not remove the half-created login ${newId}:`, said(err));
    return "login_left";
  }
}
