// Registry entities flagged auditInTransaction (spec 172, F1-08): every grid
// and CSV write is audited inside its own transaction.
//
// The generic grid audited after commit, fire-and-forget (withAudit ->
// `void recordAudit`), and a CSV import recorded only counts. For compliance
// records (enrolments, staffing, certifications, postings, consent) a change
// must never land without its audit row. A flagged entity now writes one audit
// row per record with recordAuditTx, so a failed audit undoes the write.
//
// Executed: the real createRowAction, updateRowAction, deleteRowAction and
// importCsv against Postgres, with the `districts` entity flagged for the test
// and an audit_log INSERT fault injected where a failure is needed.

import { test } from "node:test";
import assert from "node:assert/strict";
import "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { actAs, fixture, form, redirectOf } from "./_admin-fixture.js";
import { withRowFault } from "./_fake_gotrue.ts";

const skip = needsDatabase();
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

/** Run `body` with `districts` flagged (the registry module is the same instance the actions import). */
async function flagged<T>(body: () => Promise<T>): Promise<T> {
  const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
  const entity = ADMIN_ENTITIES.districts! as { auditInTransaction?: boolean };
  entity.auditInTransaction = true;
  try {
    return await body();
  } finally {
    delete entity.auditInTransaction;
  }
}

const auditRows = (c: { query: (s: string, p: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }, t: string) =>
  c
    .query(
      `SELECT action, entity_id FROM audit_log WHERE entity_type = 'districts' AND metadata::text LIKE $1 ORDER BY created_at, action`,
      [`%${t}%`],
    )
    .then((r) => r.rows);

test("a flagged create, update and delete are each audited inside their transaction", { skip }, async () => {
  const { createRowAction, updateRowAction, deleteRowAction } = await actions();
  await withClient(async (c) => {
    const t = tag("audtx");
    const f = fixture(c, t);
    try {
      actAs(await f.user("super_admin", "sadmin"), "super_admin");
      await flagged(async () => {
        const created = await createRowAction(undefined, form({ entitySlug: "districts", name: `D ${t}`, code: t.slice(-12) }));
        assert.equal(created.ok, true, JSON.stringify(created));
        const [{ id }] = (await c.query("SELECT id FROM districts WHERE name = $1", [`D ${t}`])).rows;
        f.defer("DELETE FROM districts WHERE id = $1", [id]);
        // No waiting: the row committed with the district, not after it.
        assert.deepEqual(await auditRows(c, t), [{ action: "admin.row.create", entity_id: id }]);

        const updated = await updateRowAction(undefined, form({ entitySlug: "districts", rowId: id, name: `D ${t} renamed`, code: t.slice(-12) }));
        assert.equal(updated.ok, true, JSON.stringify(updated));
        assert.ok((await auditRows(c, t)).some((r) => r.action === "admin.row.update" && r.entity_id === id));

        assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: "districts", rowId: id }))), null);
        assert.ok((await auditRows(c, t)).some((r) => r.action === "admin.row.delete" && r.entity_id === id));
      });
    } finally {
      await f.cleanup();
    }
  });
});

test("a failed audit write undoes a flagged create", { skip }, async () => {
  const { createRowAction } = await actions();
  await withClient(async (c) => {
    const t = tag("audtx-fail");
    const f = fixture(c, t);
    try {
      actAs(await f.user("super_admin", "sadmin"), "super_admin");
      const result = await flagged(() =>
        withRowFault(c, "audit_log", "INSERT", `NEW.entity_type = 'districts' AND NEW.metadata::text LIKE '%${t}%'`, () =>
          createRowAction(undefined, form({ entitySlug: "districts", name: `D ${t}`, code: t.slice(-12) })),
        ),
      );
      assert.equal(result.ok, false, "the write must report failure");
      assert.equal((await c.query("SELECT count(*)::int AS n FROM districts WHERE name = $1", [`D ${t}`])).rows[0].n, 0);
    } finally {
      await f.cleanup();
    }
  });
});

test("a flagged CSV import audits each row, and a row whose audit fails is not imported", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("audtx-csv");
    const f = fixture(c, t);
    try {
      actAs(await f.user("super_admin", "sadmin"), "super_admin");
      f.defer("DELETE FROM districts WHERE name LIKE $1", [`% ${t}%`]);
      const file = ["name,code", `Ok ${t},${t.slice(-11)}a`, `Bad ${t},${t.slice(-11)}b`].join("\n");
      const r = await flagged(() =>
        withRowFault(c, "audit_log", "INSERT", `NEW.action = 'admin.row.create' AND NEW.metadata::text LIKE '%Bad ${t}%'`, () =>
          importCsv("districts", file),
        ),
      );
      assert.equal(r.inserted, 1, JSON.stringify(r));
      assert.deepEqual(r.errors.map((e) => e.row), [3]);
      const { rows } = await c.query("SELECT id, name FROM districts WHERE name LIKE $1", [`% ${t}`]);
      assert.deepEqual(rows.map((x) => x.name), [`Ok ${t}`], "the row whose audit failed must not be there");
      const audits = (await auditRows(c, `Ok ${t}`)).filter((a) => a.action === "admin.row.create");
      assert.deepEqual(audits, [{ action: "admin.row.create", entity_id: rows[0].id }]);
    } finally {
      await f.cleanup();
    }
  });
});
