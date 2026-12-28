// Names as they are matched, and free text that the audit list will keep for ever.

import "server-only";
import { sql } from "drizzle-orm";
import { nameKeySql } from "@/admin/references";
import type { Db } from "@/lib/visibility";

export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * A name as matched: its nameKeySql, worked out by Postgres. The stored names
 * are folded by the same function, so the row, the lock it takes and the
 * profiles it is compared with all agree, and the same text always matches
 * itself. nameKey (JavaScript) takes the same whitespace but not the same
 * capitals: toLowerCase and lower() disagree on İ and a word-final Σ, and in a
 * C-locale database on every capital outside ASCII, so such a name once never
 * matched its stored profile (spec 172 security review, SX-ONB follow-up).
 */
export async function matchKey(conn: DbOrTx, name: string): Promise<string> {
  const { rows } = await conn.execute<{ key: string }>(sql`SELECT ${nameKeySql(sql`${name}`)} AS key`);
  return rows[0]!.key;
}

/** Something that looks like an address, a number or the person's name (as matched) has no place in the audit list. */
export const personal = async (conn: DbOrTx, reason: string, name: string) => /@|\d[\d\s-]{5,}/.test(reason) || (await matchKey(conn, reason)).includes(name);
