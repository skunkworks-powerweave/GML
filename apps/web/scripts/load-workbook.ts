// Loads a folder of workbook content into DRAFTS (spec 174). It never publishes.
//
//   pnpm --filter @gml/web exec tsx scripts/load-workbook.ts <folder> --as <administrator's e-mail>
//        [--only M2-A01,M2-A02] [--media name=<learning_media id>]... [--allow-host <database host>]
//
// Exit code: 0 everything loaded; 1 something was skipped (listed); 2 refused, or it failed.
// See docs/workbook-loader.md.

import * as nodeModule from "node:module";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";

// Node 22.15 or newer; the installed @types/node does not know registerHooks yet.
type Resolve = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void };
// Next provides "server-only" by itself; outside Next it must resolve to nothing.
const EMPTY = pathToFileURL(require.resolve("next/dist/compiled/server-only/empty.js")).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "server-only" ? { url: EMPTY, shortCircuit: true } : next(specifier, context)) });

const LOCAL = ["localhost", "127.0.0.1", "::1", "[::1]"];
const REPOSITORY = resolve(__dirname, "../../..");

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { as: { type: "string" }, only: { type: "string" }, media: { type: "string", multiple: true }, "allow-host": { type: "string" } },
  });
  const [folder] = positionals;
  if (!folder || !values.as) refuse("usage: load-workbook.ts <folder> --as <administrator's e-mail> [--only codes] [--media name=id] [--allow-host host]");
  const dir = resolve(folder!);
  const within = relative(REPOSITORY, dir);
  if (!within.startsWith("..") && !isAbsolute(within)) refuse("the folder is inside the repository; workbook content is kept outside it");

  if (!process.env.DATABASE_URL) refuse("DATABASE_URL is not set");
  // The host pg will really dial (a ?host= parameter and PGHOST count), not the one the address seems to name.
  const { poolConfig } = await import("@gml/db/client");
  const { host, port, database } = new pg.Client(poolConfig());
  if (!LOCAL.includes(host) && values["allow-host"] !== host) refuse(`the database is on ${host}, not this machine; to load into it, add --allow-host ${host}`);

  const media = Object.fromEntries(
    (values.media ?? []).map((pair) => {
      const [name, id] = pair.split("=");
      return name && id ? [name.replace(/^@/, ""), id] : refuse(`--media takes name=id, not ${pair}`);
    }),
  );

  console.log(`database: ${database} on ${host}:${port}`);
  const { db, getPool } = await import("@gml/db");
  try {
    const { sql } = await import("drizzle-orm");
    const { rows } = await db.execute(
      sql`SELECT id, role::text AS role FROM users WHERE lower(email) = lower(${values.as}) AND active AND deleted_at IS NULL AND role::text IN ('programme_admin', 'super_admin')`,
    );
    const actor = (rows[0] as { id: string; role: "programme_admin" | "super_admin" } | undefined) ?? refuse("--as names no active programme administrator or super administrator");

    const { loadWorkbook } = await import("../src/lib/workbook/load");
    const only = values.only?.split(",").map((c) => c.trim()).filter(Boolean);
    const r = await loadWorkbook(db, actor, dir, { only, media });
    for (const [what, t] of [["modules", r.modules], ["activities", r.activities]] as const) console.log(`${what}: ${t.created} created, ${t.updated} updated, ${t.unchanged} unchanged`);
    console.log(`media records: ${r.media.created.length} created, ${r.media.unchanged} unchanged`);
    for (const m of r.media.created) console.log(`media record created (pending): ${m.id} ${m.title}`);
    for (const l of r.leftOut) console.log(`left out: ${l.file} ${l.block}, no media for @${l.name}`);
    for (const p of r.problems) console.log(`problem: ${p.file} ${p.code}${p.where ? ` at ${p.where}` : ""}`);
    console.log(`${r.problems.length} problem(s). Drafts only: nothing was published.`);
    return r.problems.length ? 1 : 0;
  } finally {
    await getPool().end();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Refused ? `refused: ${err.message}` : `failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  },
);
