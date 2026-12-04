"use server";

// A participant edits her own designation (spec 172, AP-H): the one field of
// /programmes/profile that is hers to change; everything else is the
// programme's to correct. Owner-resolved: the row is the signed-in login's own
// ACTIVE profile (user_id = session), so no id comes from the form and another
// participant's profile cannot be named. The text is free, 1 to 120 characters
// as written, or empty for none; it describes her and grants nothing. The old
// list's pointer (designation_id) goes with it, so a profile never keeps a listed
// designation and no text. The change and its audit row commit together; the
// audit row says that she did it ({ by: "self" }), never what she wrote. The
// result goes back as a fixed code (?done= / ?error=), never as text from the URL.

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@gml/db";
import { ascendParticipants } from "@gml/db/schema";
import { auth } from "@/auth";
import { recordAuditTx } from "@/lib/audit";

const PAGE = "/programmes/profile";

// Trimmed, 1 to 120 characters as the database holds it; nothing but spaces is the empty value it looks like.
const designation = z.string().trim().max(120);

export async function saveMyDesignationAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const parsed = designation.safeParse(formData.get("designation"));
  if (!parsed.success) redirect(`${PAGE}?error=invalid`);
  const text = parsed.data === "" ? null : parsed.data;

  const saved = await db.transaction(async (tx) => {
    const [mine] = await tx
      .update(ascendParticipants)
      .set({ designation: text, designationId: null, updatedAt: new Date() })
      .where(and(eq(ascendParticipants.userId, userId), eq(ascendParticipants.active, true)))
      .returning({ id: ascendParticipants.id });
    if (!mine) return false;
    await recordAuditTx(tx, {
      action: "ascend_participant.designation_changed",
      entityType: "ascend_participant",
      entityId: mine.id,
      userId,
      metadata: { by: "self" },
    });
    return true;
  });
  if (!saved) notFound();
  revalidatePath(PAGE);
  redirect(`${PAGE}?done=saved`);
}
