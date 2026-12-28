"use server";

// The Super Admin's programme-membership action on /admin/users (MEL M1): is
// this account an ASCEND participant, yes or no. super_admin only: requireRole
// runs before the form is read, and lib/mel/membership.ts checks the role again
// and does the work in one transaction. Messages are said in the admin's
// language (mel namespace); nothing from the form is echoed back.

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { assignAscend, withdrawAscend, type MembershipResult } from "@/lib/mel/membership";
import type { UserActionState } from "./actions";

const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export async function setAscendMembershipAction(_prev: UserActionState | undefined, formData: FormData): Promise<UserActionState> {
  const session = await requireRole(["super_admin"]);
  const actor = { id: session.user.id, role: session.user.role };
  const t = await getTranslations("mel");
  const userId = text(formData.get("userId"));
  const answer = text(formData.get("answer"));

  let result: MembershipResult;
  if (answer === "yes") {
    result = await assignAscend(db, actor, {
      userId,
      cohortId: text(formData.get("cohortId")),
      linkProfileId: text(formData.get("linkProfileId")) || null,
    });
  } else if (answer === "no") {
    result = await withdrawAscend(db, actor, { userId, reason: text(formData.get("reason")), confirm: formData.get("confirm") === "on" });
  } else {
    result = { ok: false, error: "invalid" };
  }
  if (!result.ok) return { error: t(`membership.error.${result.error}`, result.values) };
  revalidatePath("/admin/users");
  return { ok: t(`membership.ok.${result.outcome}`) };
}
