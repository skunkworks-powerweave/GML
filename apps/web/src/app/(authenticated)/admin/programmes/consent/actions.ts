"use server";

// An administrator's decision on a consent form (spec 172, AS-05): verify,
// reject (with a reason), record a withdrawal, or -- a super admin, after
// confirming -- erase it. lib/documents.ts changeConsent checks the role again
// and writes the change with its audit row in one transaction. The result goes
// back as a fixed code (?done= / ?error=), never as text from the URL.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/guards";
import { changeConsent, type ConsentChange } from "@/lib/documents";
import { isUuid } from "@/lib/ids";

const CHANGES: readonly ConsentChange[] = ["verified", "rejected", "withdrawn", "erased"];
const PAGE = "/admin/programmes/consent";

export async function consentAction(formData: FormData): Promise<void> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const consentId = formData.get("consentId");
  const change = formData.get("change") as ConsentChange;
  if (!isUuid(consentId) || !CHANGES.includes(change)) redirect(`${PAGE}?error=invalid`);
  if (change === "erased" && formData.get("confirm") !== "yes") redirect(`${PAGE}?error=confirm`);
  const note = formData.get("note");
  const result = await changeConsent(
    { id: session.user.id, role: session.user.role },
    consentId,
    change,
    typeof note === "string" ? note : null,
  );
  revalidatePath(PAGE);
  redirect(result.ok ? `${PAGE}?done=${change}` : `${PAGE}?error=${result.error}`);
}
