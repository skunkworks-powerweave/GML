// Row fingerprint of every public table (spec 172, task P0-07).
//
//   tsx scripts/fingerprint.ts                  -> prints {table: {columns, hash}} as JSON
//   tsx scripts/fingerprint.ts --compare a.json -> exit 1 if a row a table held in
//                                                 a.json is gone or changed (added rows
//                                                 are reported, not refused)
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

/** Per table: its columns and the md5 of each row (sorted), so an added row is told from a changed one. */
type Print = Record<string, { columns: string[]; rows: string[] }>;

/**
 * Each table's columns and a hash of its rows as jsonb. With `only`, a table is
 * hashed on the columns it had then: a column a release adds (with its
 * default) is not a change to an existing row; a changed value is.
 */
async function fingerprint(only?: Print): Promise<Print> {
  const client = new Client(poolConfig());
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const { rows: tables } = await client.query<{ t: string; cols: string[] }>(
      `SELECT c.relname AS t, array_agg(a.attname::text ORDER BY a.attnum) AS cols
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE n.nspname = 'public' AND c.relkind = 'r' GROUP BY 1 ORDER BY 1`,
    );
    const out: Print = {};
    for (const { t, cols } of tables) {
      if (IGNORED.has(t)) continue;
      const added = only?.[t] ? cols.filter((c) => !only[t]!.columns.includes(c)) : [];
      const { rows } = await client.query(
        `SELECT coalesce(array_agg(h ORDER BY h), '{}') AS hs
         FROM (SELECT md5((to_jsonb(x) - $1::text[])::text) AS h FROM public."${t}" x) s`,
        [added],
      );
      out[t] = { columns: cols, rows: rows[0].hs };
    }
    return out;
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    await client.end();
  }
}

async function main() {
  const i = process.argv.indexOf("--compare");
  if (i === -1) {
    console.log(JSON.stringify(await fingerprint(), null, 2));
    return;
  }
  const before = JSON.parse(readFileSync(process.argv[i + 1], "utf8")) as Print;
  const now = await fingerprint(before);
  const allowed = new Set((process.env.UPGRADE_ALLOW_CHANGED ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  // Changed: a row the table held before is gone or different. Rows a release adds (a seed row, a backfill) are not.
  const changed = Object.keys(before).filter((t) => {
    const after = new Set(now[t]?.rows ?? []);
    return before[t]!.rows.some((h) => !after.has(h));
  });
  for (const t of Object.keys(before)) {
    const added = (now[t]?.rows.length ?? 0) - before[t]!.rows.length;
    if (added > 0 && !changed.includes(t)) console.error(`[fingerprint] ${t}: ${added} row(s) added`);
  }
  for (const t of changed) console.error(`[fingerprint] ${allowed.has(t) ? "allowed change" : "CHANGED"}: ${t}`);
  const unexpected = changed.filter((t) => !allowed.has(t));
  console.error(`[fingerprint] ${Object.keys(before).length} tables compared, ${unexpected.length} unexpected changes`);
  process.exitCode = unexpected.length ? 1 : 0;
}

main().catch((err) => {
  console.error("[fingerprint] failed:", err);
  process.exit(2);
});
