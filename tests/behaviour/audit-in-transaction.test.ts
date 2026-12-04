// recordAuditTx (spec 172, F1-05): a compliance record and its audit row commit
// or roll back together.
//
// recordAudit is fire-and-forget after the business transaction commits and
// swallows its own failure, so a change could land with no audit row at all.
// For certification, staffing, enrolment status, transfers, consent and review
// decisions that is not acceptable: recordAuditTx writes inside the caller's
// transaction and throws, so a failed audit undoes the change.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import "./_ui.js"; // the @/ alias, server-only, next/headers and @/auth stubs
import { needsDatabase, withClient, tag } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";

const skip = needsDatabase();
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
after(closeAppDb);

async function app() {
  const { recordAuditTx } = await import("../../apps/web/src/lib/audit.ts");
  const { db, districts } = webRequire("@gml/db") as typeof import("@gml/db");
  return { recordAuditTx, db, districts };
}

const code = () => randomBytes(6).toString("hex"); // districts.code is varchar(16), unique
const districtNamed = (name: string) =>
  withClient(async (c) => (await c.query("SELECT id FROM districts WHERE name = $1", [name])).rows.length);
const auditFor = (entityType: string) =>
  withClient(async (c) => (await c.query("SELECT action FROM audit_log WHERE entity_type = $1", [entityType])).rows);

test("the change and its audit row commit together", { skip }, async () => {
  const { recordAuditTx, db, districts } = await app();
  const name = tag("audit-tx-ok");
  try {
    await db.transaction(async (tx) => {
      await tx.insert(districts).values({ name, code: code() });
      await recordAuditTx(tx, { action: "admin.row.create", entityType: name, userId: null });
    });
    assert.equal(await districtNamed(name), 1);
    assert.deepEqual(await auditFor(name), [{ action: "admin.row.create" }]);
  } finally {
    await withClient((c) => c.query("DELETE FROM districts WHERE name = $1", [name]));
  }
});

test("a failed audit write rolls the change back", { skip }, async () => {
  const { recordAuditTx, db, districts } = await app();
  const name = tag("audit-tx-fail");
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.insert(districts).values({ name, code: code() });
      // audit_log.action is varchar(64): this insert fails inside the transaction.
      await recordAuditTx(tx, { action: "x".repeat(65), entityType: name, userId: null });
    }),
    (err: { cause?: { code?: string }; code?: string }) => (err.cause?.code ?? err.code) === "22001",
  );
  assert.equal(await districtNamed(name), 0, "the district must not survive its failed audit");
  assert.deepEqual(await auditFor(name), []);
});
