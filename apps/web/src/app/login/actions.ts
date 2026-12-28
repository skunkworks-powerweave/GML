"use server";

import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { signInWithPassword, type SignInError } from "@/auth";
import { renewedSinceLastVisit } from "@/lib/ascend/sign-in-codes";
import { addressOf } from "@/lib/ascend/username";
import { safeInternalPath } from "@/lib/safe-redirect";
import { recordSignIn, recordSignInFailure } from "@/lib/sign-in-events";

/**
 * A code, rendered by ./login-error.tsx in the user's language. The English
 * sentences this used to carry were shown verbatim on the Hindi and Bhoti
 * login screens.
 */
export type LoginErrorCode = SignInError | "missing_fields" | "invalid_username";
export type LoginState = { error?: LoginErrorCode };

/** A failed sign-in by username is answered after this time, not sooner: the service answers faster for an address it does not know. */
const BY_USERNAME_MS = 1_000;

export async function loginAction(
  _prev: LoginState | undefined,
  formData: FormData,
): Promise<LoginState> {
  const started = Date.now();
  const typed = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!typed || !password) {
    return { error: "missing_fields" };
  }

  // Without an @ it is the username of an ASCEND participant (lib/ascend/username.ts). From here on it is a sign-in
  // with an address like any other, so both names share the counters of the throttle.
  const byUsername = !typed.includes("@");
  const email = byUsername ? await addressOf(db, typed).catch(() => null) : typed;
  if (!email) return { error: "unavailable" };

  const { error, userId, mustChangePassword } = await signInWithPassword(email, password);
  if (error) {
    // Only attempts that reached the credential check are recorded. A
    // throttled one is not: recording it would let the caller the throttle is
    // refusing write to the append-only log without limit. Nor is a busy one:
    // nobody looked at that password.
    const checked = !["rate_limited", "busy", "unavailable"].includes(error);
    if (checked) await recordSignInFailure(email, error);
    if (!byUsername) return { error };
    await new Promise((go) => setTimeout(go, started + BY_USERNAME_MS - Date.now()));
    return { error: checked ? "invalid_username" : error }; // unknown, wrong or switched off: one answer
  }
  const renewed = !!userId && (await renewedSinceLastVisit(userId));
  if (userId) await recordSignIn(userId, "password");

  // Outside the try/catch that used to wrap this: redirect() signals by
  // throwing, and the old code caught that throw before re-raising it. Keeping
  // it out of any catch removes the chance of a future edit swallowing it.
  // An administrator-set password goes straight to choosing her own. Sending her to the page she
  // asked for left the address bar on it while the proxy's redirect showed Settings (found by e2e 05).
  if (renewed) redirect(`/login/renewed?${new URLSearchParams({ from: String(formData.get("from") ?? "") })}`);
  if (mustChangePassword) redirect("/settings?password=required");
  redirect(safeInternalPath(String(formData.get("from") ?? "")));
}
