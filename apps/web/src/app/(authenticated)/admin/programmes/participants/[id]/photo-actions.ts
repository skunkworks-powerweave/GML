"use server";

// An administrator takes a participant's photo away (spec 175, P6). Nobody but the participant can put one there.

import { revalidatePath } from "next/cache";
import { removePhoto } from "@/lib/ascend/photo";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";

export async function removePhotoAction(formData: FormData): Promise<void> {
  const { user } = await requireRole(["programme_admin", "super_admin"]);
  const participantId = formData.get("participantId");
  if (!isUuid(participantId)) return;
  await removePhoto({ id: user.id, role: user.role }, participantId);
  revalidatePath(`/admin/programmes/participants/${participantId}`);
}
