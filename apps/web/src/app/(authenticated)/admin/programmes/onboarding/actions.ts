"use server";

// Onboard the people in an uploaded CSV into one cohort (spec 172, AP-I). The
// form sends the file as text; lib/programmes/onboarding.ts checks the role
// and the cohort again, and returns the per-row report, which carries no
// password because none exists outside the call that makes each login.

import { revalidatePath } from "next/cache";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { onboardParticipants, type OnboardingResult } from "@/lib/programmes/onboarding";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function onboardAction(cohortId: string, csv: string): Promise<OnboardingResult> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const result = await onboardParticipants(
    { db, admin: supabaseAdmin() },
    { id: session.user.id, role: session.user.role },
    { cohortId: isUuid(cohortId) ? cohortId : "", csv: typeof csv === "string" ? csv : "" },
  );
  revalidatePath("/admin/programmes");
  return result;
}
