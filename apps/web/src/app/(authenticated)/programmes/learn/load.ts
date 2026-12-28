// What the workbook pages share: who is asking, and whether an address names a
// code. Everything starts from the signed-in login and lib/workbook; a
// login without a participant record gets the 404 page, like My programmes.

import "server-only";
import { notFound } from "next/navigation";
import { actorIsParticipant, getSessionOrRedirect } from "@/lib/guards";

export async function participant(path: string): Promise<string> {
  const session = await getSessionOrRedirect(path);
  if (!(await actorIsParticipant(session.user.id))) notFound();
  return session.user.id;
}

/** A path segment names this code, encoded or not. */
export const isCode = (code: string, segment: string) => code === segment || encodeURIComponent(code) === segment;
