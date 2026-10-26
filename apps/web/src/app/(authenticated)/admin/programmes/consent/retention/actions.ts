"use server";

// Deleting the originals of consent forms that are due (spec 172, AP-G): a
// super admin, after confirming, sends the due forms the retention page listed.
// lib/consent-retention.ts deleteDueOriginals checks the role and the legal
// gate again, and deletes only what is still due under lock. The result goes
// back as a fixed code (?done= / ?error=), never as text from the URL.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { deleteDueOriginals } from "@/lib/consent-retention";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { todayInProgramme } from "@/lib/teaching/records";

const PAGE = "/admin/programmes/consent/retention";

export async function deleteOriginalsAction(formData: FormData): Promise<void> {
  const session = await requireRole(["super_admin"]);
  if (formData.get("confirm") !== "yes") redirect(`${PAGE}?error=confirm`);
  const result = await deleteDueOriginals(
    db,
    { id: session.user.id, role: session.user.role },
    formData.getAll("consentId").filter(isUuid),
    todayInProgramme(),
  );
  revalidatePath(PAGE);
  redirect(result.ok ? `${PAGE}?done=deleted` : `${PAGE}?error=${result.error}`);
}
