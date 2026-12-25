"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { signInWithPassword } from "@/auth";
import { redeemCode, renewedSinceLastVisit, type UseError } from "@/lib/ascend/sign-in-codes";
import { passwordPolicyError } from "@/lib/password-policy-message";
import { recordSignIn } from "@/lib/sign-in-events";

export type StartState = {
  error?: Exclude<UseError, "uncertain"> | "missing_fields";
  /** What is wrong with the new password, in the person's language. */
  message?: string;
  /** The code has ended and nobody is signed in: the page asks for the new password. "uncertain": nobody knows whether it was saved. */
  signIn?: "saved" | "uncertain";
};

/** Choose a password with a one-time code (lib/ascend/sign-in-codes.ts) and sign in with it. */
export async function startAction(_prev: StartState, formData: FormData): Promise<StartState> {
  const [username, code, password, confirm] = ["username", "code", "password", "confirm"].map((name) => String(formData.get(name) ?? "")) as [string, string, string, string];
  if (!username.trim() || !code.trim() || !password) return { error: "missing_fields" };
  const policy = await passwordPolicyError(password);
  if (policy) return { message: policy };
  if (password !== confirm) return { message: (await getTranslations("login"))("reset.mismatch") };

  const used = await redeemCode({ username, code, password });
  if (!used.ok) return used.error === "uncertain" ? { signIn: "uncertain" } : { error: used.error };

  const { error, userId } = await signInWithPassword(used.email, password);
  if (error || !userId) return { signIn: "saved" };
  const renewed = await renewedSinceLastVisit(userId);
  await recordSignIn(userId, "password");
  redirect(renewed ? "/login/renewed" : "/dashboard");
}
