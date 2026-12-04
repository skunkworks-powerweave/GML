// A registry write's transaction, with the acting admin recorded for triggers
// (spec 172 DM-06). teachers_keep_posting (_post/018) stamps the posting it
// opens when a teacher's school changes with app.actor_id; the grid and CSV
// import change that column but never said who they were.
//
// Server-only: it opens the app's own database connection.

import "server-only";
import { db } from "@gml/db";
import { setActor } from "@/lib/teachers/postings";
import type { AdminDb } from "./types";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** db.transaction, with `actorId` set for the triggers first (transaction-local, so harmless for every other table). */
export function actorTransaction<T>(actorId: string, run: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await setActor(tx as unknown as AdminDb, actorId);
    return run(tx);
  });
}
