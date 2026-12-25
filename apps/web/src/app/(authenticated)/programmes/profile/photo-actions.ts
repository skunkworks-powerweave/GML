"use server";

// Her own photo (spec 175, P6). Whose it is comes from the session, never from the form; the rest is lib/ascend/photo.ts.

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { removePhoto, savePhoto, type PhotoError } from "@/lib/ascend/photo";

export type PhotoAnswer = "ok" | Exclude<PhotoError, "off" | "not_found">;

const shownOn = () => ["/programmes/profile", "/dashboard"].forEach((p) => revalidatePath(p));

export async function saveMyPhotoAction(formData: FormData): Promise<PhotoAnswer> {
  const session = await auth();
  const photo = formData.get("photo");
  if (!session?.user?.id || !(photo instanceof File)) return "storage";
  const r = await savePhoto({ id: session.user.id, role: session.user.role }, new Uint8Array(await photo.arrayBuffer()));
  if (r.ok) shownOn();
  // "off" and "no such participant": there was no button for it.
  return r.ok ? "ok" : r.error === "off" || r.error === "not_found" ? "storage" : r.error;
}

export async function removeMyPhotoAction(): Promise<boolean> {
  const session = await auth();
  if (!session?.user?.id) return false;
  const gone = await removePhoto({ id: session.user.id, role: session.user.role });
  if (gone) shownOn();
  return gone;
}
