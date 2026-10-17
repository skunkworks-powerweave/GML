// Row fingerprint of every public table (spec 172, task P0-07).
//
//   tsx scripts/fingerprint.ts                  -> prints {table: "rows:md5"} as JSON
//   tsx scripts/fingerprint.ts --compare a.json -> exit 1 if a table that existed in
//                                                 a.json now holds different rows
//
// The upgrade check runs it before and after migrating a populated database to
// HEAD: a release must not change existing rows except through the backfills it
// declares in UPGRADE_ALLOW_CHANGED (comma-separated table names).

import "dotenv/config";
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { poolConfig } from "../src/client.js";

// The migrate runner's own ledger grows with every release by design.
const IGNORED = new Set(["_post_migrations_applied"]);

async function fingerprint(): Promise<Record<string, string>> {
  const client = new Client(poolConfig());
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const { rows: tables } = await client.query<{ t: string }>(
      `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`,
    );
    const out: Record<string, string> = {};
    for (const { t } of tables) {
      if (IGNORED.has(t)) continue;
      const { rows } = await client.query(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM public."${t}" x`,
      );
      out[t] = `${rows[0].n}:${rows[0].h}`;
    }
    return out;
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    await client.end();
  }
}

async function main() {
  const now = await fingerprint();
  const i = process.argv.indexOf("--compare");
  if (i === -1) {
    console.log(JSON.stringify(now, null, 2));
    return;
  }
  const before = JSON.parse(readFileSync(process.argv[i + 1], "utf8")) as Record<string, string>;
  const allowed = new Set((process.env.UPGRADE_ALLOW_CHANGED ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const changed = Object.keys(before).filter((t) => before[t] !== now[t]);
  for (const t of changed) console.error(`[fingerprint] ${allowed.has(t) ? "allowed change" : "CHANGED"}: ${t}`);
  const unexpected = changed.filter((t) => !allowed.has(t));
  console.error(`[fingerprint] ${Object.keys(before).length} tables compared, ${unexpected.length} unexpected changes`);
  process.exitCode = unexpected.length ? 1 : 0;
}

main().catch((err) => {
  console.error("[fingerprint] failed:", err);
  process.exit(2);
});
