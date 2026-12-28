// A failed query throws Postgres's own error: its code and constraint are where
// the app's refusals look, and nothing that is logged carries the query's
// values. drizzle 0.44 and later wraps it with them (packages/db/src/plain-errors.ts).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { sql } from "drizzle-orm";
import { appDb } from "./_review-world.js";
import { closeAppDb } from "./_server-actions.js";
import { needsDatabase, tag } from "./_harness.js";
import { zones } from "../../packages/db/src/schema/index.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

test("a query that fails, by itself, in a transaction or written by hand, gives the code and no values", { skip }, async () => {
  const db = appDb();
  const mine = `Invented Person ${tag("shape")}`;
  const no = "00000000-0000-0000-0000-00000000dead";
  const failing: Record<string, () => Promise<unknown>> = {
    execute: () => db.execute(sql`SELECT ${mine}::text, ${no}::int`),
    transaction: () => db.transaction((tx) => tx.execute(sql`SELECT ${mine}::text, 1 / ${0}::int`)),
    builder: () => db.insert(zones).values({ id: no, name: mine, districtId: no } as never),
  };
  for (const [name, run] of Object.entries(failing)) {
    const err = (await run().then(() => assert.fail(`${name}: did not fail`), (e: unknown) => e)) as Error & { code?: string };
    assert.match(String(err.code), /^(22P02|22012|23502|23503)$/, `${name}: ${err.name}`);
    assert.ok(!`${err.message} ${err.stack} ${inspect((err as { params?: unknown }).params)}`.includes(mine), name);
  }
});
