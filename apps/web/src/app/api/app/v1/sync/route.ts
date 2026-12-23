// The phone sends what she did and gets what is new (spec 174, F7).
// lib/workbook/sync.ts decides each change, one transaction for each. Then
// everything the phone does not have is read at one moment, with the same
// functions as bootstrap.
//
// What is new is found by comparing, not by time: the cursor holds a short
// digest of each record as the phone has it, and a record that is no longer the
// same is sent as a whole. So nothing is missed because it became true without
// a change of a row (an opening date), came from another table (a decision, a
// withdrawn video, a move to another cohort) or was committed late.

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@gml/db";
import { syncRequest, type ChangeResult, type SyncResponse } from "@gml/shared/api-contracts/app/sync";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import type { Db } from "@/lib/visibility";
import { sha256 } from "@/lib/workbook/curriculum";
import { mySavedCopies } from "@/lib/workbook/notes";
import { applyChange } from "@/lib/workbook/sync";
import { answered, learningOf, notesOf, offlineUntil, snapshot } from "../shown";

export const dynamic = "force-dynamic";

/** Eight characters: 48 bits. Two states of one record that share them would leave the phone with the older one. */
const digest = (record: unknown) => Buffer.from(sha256(record), "hex").toString("base64url").slice(0, 8);

/** `1.<whose>.<time of the read, by the database, in ms>.<digests>`. She could change it, and would only misinform her own phone. */
type Cursor = { at: number; known: ReadonlySet<string> };
function readCursor(userId: string, raw: string | null): Cursor | null {
  const m = /^1\.([\w-]{8})\.(\d{13})\.((?:[\w-]{8})*)$/.exec(raw ?? "");
  return m && m[1] === digest(userId) ? { at: Number(m[2]), known: new Set(m[3]!.match(/.{8}/g)) } : null;
}

/** For 60 days a change that was decided is known (scripts/retention.ts). A cursor that is older says nothing about what was. */
async function usable(cursor: Cursor | null): Promise<Cursor | null> {
  if (!cursor) return null;
  const { rows } = await db.execute(sql`SELECT to_timestamp(${cursor.at}::bigint / 1000.0) > now() - interval '60 days' AS fresh`);
  return (rows[0] as { fresh: boolean }).fresh ? cursor : null;
}

/** The phone waits ten seconds for its answer. After five no further change is begun: it sends the rest again. */
const BUDGET_MS = 5_000;

const turns = new Map<string, Promise<unknown>>();
/** One message of a person at a time: many large ones at once would hold every connection of the pool. */
async function inTurn<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const before = turns.get(userId);
  const mine = (async () => {
    await before?.catch(() => undefined);
    return run();
  })();
  turns.set(userId, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(userId) === mine) turns.delete(userId);
  }
}

const pick = <T,>(from: Record<string, T>, keys: string[]) => Object.fromEntries(keys.flatMap((k) => (Object.hasOwn(from, k) ? [[k, from[k]!] as const] : [])));

async function newsFor(tx: Db, userId: string, cursor: Cursor | null): Promise<Omit<SyncResponse, "results">> {
  const { rows } = await tx.execute(sql`SELECT floor(extract(epoch FROM now()) * 1000)::text AS at`);
  const at = Number((rows[0] as { at: string }).at);
  const now: string[] = [];
  /** What the phone has as it is now is left out. */
  const changed = <T,>(kind: string, record: T): T | null => {
    const d = digest([kind, record]);
    now.push(d);
    return cursor?.known.has(d) ? null : record;
  };
  const those = <T,>(kind: string, records: T[]) => records.filter((r) => changed(kind, r) !== null);

  const { enrolments, media } = await learningOf(tx, userId);
  const notes = await notesOf(tx, userId);
  type Copy = SyncResponse["copies"][number];
  const copies = (await mySavedCopies(tx, userId)).map(({ labels, options, cohortLabel: _, ...c }): Copy => {
    const keys = c.blockId ? [c.blockId] : Object.keys(c.payload);
    return { ...c, kind: c.kind as Copy["kind"], createdAt: c.createdAt.toISOString(), labels: pick(labels, keys), options: pick(options, keys) };
  });
  const lists = enrolments.map((e) => ({ ...e, workbook: e.workbook && { ...e.workbook, modules: e.workbook.modules.map((m) => ({ ...m, activities: m.activities.map((a) => a.id) })) } }));
  const activities = enrolments.flatMap((e) => (e.workbook?.modules ?? []).flatMap((m) => m.activities.map((a) => ({ ...a, enrolmentId: e.id }))));

  const news = {
    enrolments: changed("enrolments", lists),
    noteIds: changed("noteIds", notes.map((n) => n.id).sort()),
    copyIds: changed("copyIds", copies.map((c) => c.id).sort()),
    media: changed("media", media.sort((a, b) => a.id.localeCompare(b.id))),
    activities: those("activity", activities),
    notes: those("note", notes),
    copies: those("copy", copies),
  };
  const time = new Date(at);
  return { serverTime: time.toISOString(), offlineUntil: offlineUntil(time), cursor: `1.${digest(userId)}.${at}.${now.join("")}`, full: !cursor, ...news };
}

export async function POST(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-sync", userId, 30, 60_000);
  if (limited) return limited;
  const read = await readJsonBody(request); // 1 MB
  if (read.response) return read.response;
  const asked = syncRequest.safeParse(read.body);
  if (!asked.success) return appError("invalid_request", 400);
  const { deviceId, changes } = asked.data;

  const answer = async () => {
    const until = performance.now() + BUDGET_MS;
    const cursor = await usable(readCursor(userId, asked.data.cursor));
    const results: ChangeResult[] = [];
    // One after the other: a change may rest on the one before it.
    for (const c of changes) {
      const late = results.length > 0 && performance.now() > until;
      results.push(late ? { id: c.id, result: "wait", error: "not_tried" } : await applyChange(db as Db, { id: userId, role }, c, { deviceId, stale: !cursor }));
    }
    const body: SyncResponse = { ...(await snapshot((tx) => newsFor(tx, userId, cursor))), results };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  };
  return answered("sync", () => inTurn(userId, answer));
}
