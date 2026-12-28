"use server";

// The list of people for one cohort (spec 172, AP-I; spec 175): check it, apply it, release one held row. The form sends
// the file as text each time; lib/programmes/onboarding.ts checks the role, the cohort and every row again. No report
// carries a password, because none exists outside the call that makes each login.

import { revalidatePath } from "next/cache";
import { db } from "@gml/db";
import { SERVICE } from "@/lib/ascend/sign-in-codes";
import { requireRole } from "@/lib/guards";
import { checkOnboardingFile, onboardParticipants, type ListInput, type OnboardingCheck, type OnboardingResult, type Release } from "@/lib/programmes/onboarding";
import { supabaseAdmin } from "@/lib/supabase/server";

const text = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: ListInput): ListInput => ({ cohortId: text(v?.cohortId), csv: text(v?.csv), compare: text(v?.compare) });

export async function checkListAction(input: ListInput): Promise<OnboardingCheck> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  return checkOnboardingFile({ db, admin: supabaseAdmin() }, { id: session.user.id, role: session.user.role }, list(input));
}

/** The library refuses everybody but a super admin, and records the refusal. */
export async function applyListAction(input: ListInput & { fingerprint: string; confirmed?: string[]; release?: Release }): Promise<OnboardingResult> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const r = input?.release;
  const result = await onboardParticipants(
    // With a time limit: a row holds a database connection while the login is made.
    { db, admin: supabaseAdmin(SERVICE.waitMs) },
    { id: session.user.id, role: session.user.role },
    {
      ...list(input),
      fingerprint: text(input?.fingerprint),
      confirmed: Array.isArray(input?.confirmed) ? input.confirmed.map(text) : [],
      release: r ? { key: text(r.key), proof: text(r.proof), seen: r.seen === true, reason: text(r.reason) } : undefined,
    },
  );
  revalidatePath("/admin/programmes");
  return result;
}
