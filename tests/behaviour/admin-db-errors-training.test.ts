// Every rule the database holds for training delivery and ASCEND is said in the
// user's language, and no constraint name reaches the user (spec 172 R4, R5;
// migrations 0047 and 0048, _post/019).
//
// A write the database refuses came back as "a value is outside what this table
// allows": true, and nothing the administrator could act on. admin/db-errors.ts
// names each rule that is worth a sentence (CONSTRAINT_MESSAGES) and the
// triggers' reasons (TRIGGER_RULES). What this file holds it to:
//
//   - every check, composite foreign key and multi-column or partial unique key
//     that migrations 0047 and 0048 create is mapped (the plain single-column
//     ones are reported on their field by the generic sentences), so a new rule
//     added without its sentence fails here rather than showing the generic one;
//   - every mapped name exists in the database (a misspelt one would never fire);
//   - every message key exists in English, Hindi and Bhoti, and the sentence
//     for each rule, in each language, is the bundle's and contains no constraint
//     name;
//   - the triggers' reasons are the words the triggers really raise.
//
// Executed: the real describeWriteError, the real bundles, the real catalog.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { CONSTRAINT_MESSAGES, TRIGGER_RULES, describeWriteError } from "../../apps/web/src/admin/db-errors.ts";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const read = (rel: string) => readFileSync(new URL(`../../packages/db/src/migrations/${rel}`, import.meta.url), "utf8");
const MIGRATIONS = ["0047_training_delivery.sql", "0048_ascend_tracking.sql"].map(read).join("\n");
const POST_019 = read("_post/019_training_delivery.sql");
// The attendance rule is also raised by the move guards of _post/022 (DB-1).
const POST_022 = read("_post/022_integrity_follow_ups.sql");

/** Names of the constraints and indexes the two migrations create. */
const created = [
  ...new Set([...MIGRATIONS.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g)].map((m) => m[1]!)),
  ...new Set([...MIGRATIONS.matchAll(/CREATE (?:UNIQUE )?INDEX "([a-z0-9_]+)"/g)].map((m) => m[1]!)),
];

const msg = (locale: "en" | "hi" | "bo", key: string): string => {
  const v = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale).adminData);
  assert.equal(typeof v, "string", `${locale}: adminData.${key} is not a message`);
  return v as string;
};

test("every message the maps name exists in English, Hindi and Bhoti", () => {
  const keys = new Set([
    ...Object.values(CONSTRAINT_MESSAGES),
    ...Object.values(TRIGGER_RULES).flatMap((r) => [r.fallback, ...r.reasons.map(([, key]) => key)]),
  ]);
  assert.ok(keys.size >= 60, `the maps name ${keys.size} sentences`);
  for (const key of keys) for (const locale of ["en", "hi", "bo"] as const) assert.ok(msg(locale, key).length > 0, `${locale}: ${key}`);
});

test("the triggers' reasons are the words _post/019 and _post/022 really raise, and the five rules of 019 are all here", () => {
  for (const name of ["session_staff_consistent", "programme_staff_certified", "certification_teacher_matches", "rtt_attendance_consistent", "training_observation_consistent"]) {
    assert.ok(TRIGGER_RULES[name], `${name} has no sentence`);
    assert.ok(POST_019.includes(`CONSTRAINT = '${name}'`), `${name} is not raised by _post/019`);
  }
  for (const [name, rule] of Object.entries(TRIGGER_RULES)) {
    for (const [part] of rule.reasons) assert.ok((POST_019 + POST_022).includes(part.source), `${name}: no trigger says "${part.source}"`);
  }
});

test("each mapped rule is said in the user's language, with no constraint name in it", () => {
  const entity = ADMIN_ENTITIES.certifications!;
  for (const locale of ["en", "hi", "bo"] as const) {
    const t = Object.assign((key: string, values?: Record<string, unknown>) => {
      const m = msg(locale, key);
      return values ? m.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? "")) : m;
    }, { has: () => true });
    for (const [name, key] of Object.entries(CONSTRAINT_MESSAGES)) {
      const said = describeWriteError(t as never, entity, { code: "23514", constraint: name, message: "x" });
      assert.equal(said.text, msg(locale, key), `${locale}: ${name}`);
      assert.ok(!said.text.includes(name), `${locale}: ${name} reaches the user`);
    }
    for (const [name, rule] of Object.entries(TRIGGER_RULES)) {
      assert.equal(describeWriteError(t as never, entity, { code: "23514", constraint: name, message: "an unlisted reason" }).text, msg(locale, rule.fallback), `${locale}: ${name} falls back to its general sentence`);
      for (const [part, key] of rule.reasons) {
        assert.equal(describeWriteError(t as never, entity, { code: "23514", constraint: name, message: `x: ${part.source}` }).text, msg(locale, key), `${locale}: ${name}: ${part.source}`);
      }
    }
  }
});

test("every check, composite key and multi-column or partial unique key of 0047 and 0048 is mapped, and every mapped name exists", { skip }, async () => {
  assert.ok(created.length > 60, `read ${created.length} names from the migrations`);
  await withClient(async (c) => {
    const unmapped: string[] = [];
    for (const name of created) {
      if (name in CONSTRAINT_MESSAGES) continue;
      const k = (await c.query(`SELECT contype, array_length(conkey, 1) AS n FROM pg_constraint WHERE conname = $1`, [name])).rows;
      const ix = (await c.query(`SELECT i.indisunique AS "unique", i.indpred IS NOT NULL AS partial, array_length(i.indkey::int2[], 1) AS n, i.indexprs IS NOT NULL AS expr
                                   FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = $1 AND c.relkind = 'i'`, [name])).rows;
      // A check is a rule; a composite foreign key is a rule; a unique key over several columns is a rule
      // (the structural (id, parent) ones that composite keys point at cannot be broken); a plain
      // single-column unique key or foreign key is reported on its own field.
      const structural = /_id_(user|session|programme|state|zone|district)_uq$/.test(name);
      if (k.length) {
        const { contype, n } = k[0];
        if (contype === "c" || (contype === "f" && n > 1) || (contype === "u" && n > 1 && !structural)) unmapped.push(`${name} (${contype})`);
      } else if (ix.length && ix[0].unique && (ix[0].partial || ix[0].n > 1 || ix[0].expr) && !structural) {
        unmapped.push(`${name} (unique index)`);
      }
    }
    assert.deepEqual(unmapped, [], "rules with no sentence of their own");

    // Mapped names that exist as constraints, indexes or triggers.
    const missing: string[] = [];
    // (The postings' rule names are raised by a trigger of _post/018, not catalogued.)
    for (const name of Object.keys(CONSTRAINT_MESSAGES).filter((n) => !n.startsWith("teacher_postings_"))) {
      const hit = (await c.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 UNION ALL SELECT 1 FROM pg_class WHERE relname = $1 AND relkind = 'i'
                                    UNION ALL SELECT 1 FROM pg_trigger WHERE tgname = $1`, [name])).rowCount; // _post/033 raises its triggers' own names
      if (!hit) missing.push(name);
    }
    assert.deepEqual(missing, [], "mapped names that exist nowhere");
  });
});
