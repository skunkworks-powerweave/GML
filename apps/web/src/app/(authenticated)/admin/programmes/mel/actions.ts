"use server";

// Open or close a questionnaire for a cohort (MEL M5). A plain form post, so it
// works with no JavaScript on a slow link: the result comes back as ?notice=
// on the dashboard. The role is checked here (requireRole) and again in
// lib/mel/windows.ts; no id is trusted beyond being a cohort of ASCEND.

import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { setWindow } from "@/lib/mel/windows";

const text = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : "");

export async function setWindowAction(fd: FormData): Promise<void> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const action = text(fd, "action") === "close" ? "close" : "open";
  const result = await setWindow(db, { id: session.user.id, role: session.user.role }, {
    cohortId: text(fd, "cohortId"),
    kind: text(fd, "kind"),
    action,
    opensAt: text(fd, "opensAt"),
    closesAt: text(fd, "closesAt"),
    requiresConsent: text(fd, "requiresConsent"),
  });
  redirect(`/admin/programmes/mel?notice=${result.ok ? result.outcome : result.error}#availability`);
}
