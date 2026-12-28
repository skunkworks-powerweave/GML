// The card on Home that offers an ASCEND participant a photo (spec 175, P6): once her consent form is there, while she has
// none, and only while photos are switched on. Without all of that there is no trace of it in the page.

import { createHash } from "node:crypto";
import { db } from "@gml/db";
import { mayAddPhoto, photoOn } from "@/lib/documents";
import { myParticipant } from "@/lib/programmes/participant";
import { PhotoEditor } from "./PhotoEditor";

export async function PhotoCard({ userId }: { userId: string }) {
  if (!photoOn()) return null;
  const me = await myParticipant(db, userId);
  if (!me || me.photoFileId || !(await mayAddPhoto(me.id))) return null;
  // Names a person's answer on a shared phone without naming her.
  return <PhotoEditor mayAdd current={null} owner={createHash("sha256").update(userId).digest("hex").slice(0, 16)} />;
}
