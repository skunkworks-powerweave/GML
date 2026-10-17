// Governance for spec 172 (task P0-08): migration discipline for the programme
// releases (master plan ADR-19).
//
// - Released migrations are immutable. Drizzle never checks a stored hash, so an
//   edited released file silently diverges environments.
// - A new enum value is added alone and never used as a literal in numbered SQL:
//   every pending numbered migration runs in ONE transaction, and Postgres
//   refuses a value used in the transaction that added it.
// - Every new numbered migration bounds its lock waits (migrate runs while the
//   previous app is still serving).
// - No new Postgres enum types: varchar + CHECK can be widened without ALTER TYPE.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const MIG = resolve(root, "packages/db/src/migrations");
const SCHEMA = resolve(root, "packages/db/src/schema");
// Windows checkouts convert to CRLF; hash what CI and the server see.
const read = (p) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const sha = (s) => createHash("sha256").update(s).digest("hex");

// Bump both when a release ships, and append its files to the pin list.
const RELEASED_NUMBERED_MAX = 43;
const RELEASED_POST_MAX = 17;

const numbered = readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const fresh = numbered.filter((f) => Number(f.slice(0, 4)) > RELEASED_NUMBERED_MAX);
const pins = read(resolve(root, "tests/governance/released-migrations.sha256"))
  .trim()
  .split("\n")
  .map((line) => line.split(/\s+/));

test("every released migration is pinned", () => {
  const released = [
    ...numbered.filter((f) => Number(f.slice(0, 4)) <= RELEASED_NUMBERED_MAX),
    ...readdirSync(resolve(MIG, "_post"))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) <= RELEASED_POST_MAX)
      .map((f) => `_post/${f}`),
  ].sort();
  assert.deepEqual(pins.map(([, f]) => f).sort(), released);
});

test("released migrations are byte-identical to their pinned hashes", () => {
  for (const [hash, f] of pins) {
    assert.equal(sha(read(resolve(MIG, f))), hash, `${f} changed after release: add a new migration instead`);
  }
});

test("a migration that adds an enum value does nothing else", () => {
  for (const f of fresh) {
    const sql = read(resolve(MIG, f));
    if (!/ADD VALUE/i.test(sql)) continue;
    const statements = sql
      .replace(/--.*$/gm, "")
      .split(/;|--> statement-breakpoint/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of statements) {
      assert.match(s, /^(ALTER TYPE\s+\S+\s+ADD VALUE|SET LOCAL\s)/i, `${f}: "${s.slice(0, 60)}" shares a file with ADD VALUE`);
    }
  }
});

test("a value added by ADD VALUE never appears as a literal in numbered SQL", () => {
  const ADD = /ADD VALUE(?:\s+IF NOT EXISTS)?\s+'([^']+)'/gi;
  const added = fresh.flatMap((f) => [...read(resolve(MIG, f)).matchAll(ADD)].map((m) => [f, m[1]]));
  for (const [addedIn, value] of added) {
    for (const f of numbered) {
      const sql = read(resolve(MIG, f)).replace(ADD, "");
      assert.ok(!sql.includes(`'${value}'`), `${f} uses '${value}', added in ${addedIn}: use it from a _post file`);
    }
  }
});

test("every new numbered migration bounds its lock waits", () => {
  for (const f of fresh) {
    assert.match(read(resolve(MIG, f)), /SET LOCAL lock_timeout/i, `${f} must set a lock_timeout`);
  }
});

test("no new Postgres enum types (use varchar + CHECK)", () => {
  const names = readdirSync(SCHEMA)
    .filter((f) => f.endsWith(".ts"))
    .flatMap((f) => [...read(resolve(SCHEMA, f)).matchAll(/pgEnum\(\s*"([^"]+)"/g)].map((m) => m[1]))
    .sort();
  assert.deepEqual(names, [
    "attendance_status", "feedback_audience", "feedback_kind", "observation_kind", "observation_status",
    "pairing_status", "role", "section_gate_slug", "video_source", "video_status",
  ]);
});
