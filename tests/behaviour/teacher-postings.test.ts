// Teacher posting history: the database rules (spec 172, RT-01/RT-02; ADR-10).
//
// Exercised in raw SQL, because the admin grid's create and the CSV import
// validate outside their transaction: the triggers in _post/018 are the only
// guarantee that every writer keeps history and that periods never overlap.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { needsDatabase, withClient, tag, DATABASE_URL } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";

const skip = needsDatabase();
const thisYear = Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));

async function place(f: Fixture, t: string) {
  const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const school = (n: string) => f.row("schools", { zone_id: zone, name: `S${n} ${t}`, code: `${n}${t.slice(-10)}` });
  return { zone, nyoma: await school("a"), leh: await school("b") };
}

const postings = (c: Client, teacher: string) =>
  c
    .query(
      `SELECT school_id, start_year, end_year, source FROM teacher_postings WHERE teacher_id = $1 ORDER BY coalesce(start_year, 0), end_year NULLS LAST`,
      [teacher],
    )
    .then((r) => r.rows);

test("a new teacher gets an open posting; a school change closes it and opens the next", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-sync");
    const f = fixture(c, t);
    try {
      const { nyoma, leh } = await place(f, t);
      const teacher = await f.row("teachers", { school_id: nyoma, full_name: `Tsering ${t}` });
      assert.deepEqual(await postings(c, teacher), [{ school_id: nyoma, start_year: thisYear, end_year: null, source: "auto" }]);

      await c.query("UPDATE teachers SET school_id = $2 WHERE id = $1", [teacher, leh]);
      assert.deepEqual(await postings(c, teacher), [
        { school_id: nyoma, start_year: thisYear, end_year: thisYear, source: "auto" },
        { school_id: leh, start_year: thisYear, end_year: null, source: "auto" },
      ]);

      // An unrelated update writes nothing.
      await c.query("UPDATE teachers SET phone = '9999999999' WHERE id = $1", [teacher]);
      assert.equal((await postings(c, teacher)).length, 2);
    } finally {
      await f.cleanup();
    }
  });
});

test("an explicit transfer written first is not duplicated by the trigger", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-transfer");
    const f = fixture(c, t);
    try {
      const { nyoma, leh } = await place(f, t);
      const teacher = await f.row("teachers", { school_id: nyoma, full_name: `T ${t}` });
      await c.query("BEGIN");
      await c.query("UPDATE teacher_postings SET start_year = 2022, end_year = 2023 WHERE teacher_id = $1 AND end_year IS NULL", [teacher]);
      await c.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, source) VALUES ($1, $2, 2023, 'transfer')", [teacher, leh]);
      await c.query("UPDATE teachers SET school_id = $2 WHERE id = $1", [teacher, leh]);
      await c.query("COMMIT");
      assert.deepEqual(await postings(c, teacher), [
        { school_id: nyoma, start_year: 2022, end_year: 2023, source: "auto" },
        { school_id: leh, start_year: 2023, end_year: null, source: "transfer" },
      ]);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await f.cleanup();
    }
  });
});

test("RTT-5: a school edit after a transfer dated for next year opens its posting when that one ends", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-ahead");
    const f = fixture(c, t);
    try {
      const { zone, nyoma, leh } = await place(f, t);
      const spiti = await f.row("schools", { zone_id: zone, name: `Sc ${t}`, code: `c${t.slice(-10)}` });
      const teacher = await f.row("teachers", { school_id: nyoma, full_name: `T ${t}` });

      // What transferTeacher writes for a transfer recorded now and effective next year ...
      await c.query("BEGIN");
      await c.query("UPDATE teacher_postings SET end_year = $2 WHERE teacher_id = $1 AND end_year IS NULL", [teacher, thisYear]);
      await c.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, source) VALUES ($1, $2, $3, 'transfer')", [teacher, leh, thisYear + 1]);
      await c.query("UPDATE teachers SET school_id = $2 WHERE id = $1", [teacher, leh]);
      await c.query("COMMIT");

      // ... then an ordinary school edit (the grid, a CSV row) in the current year.
      await c.query("UPDATE teachers SET school_id = $2 WHERE id = $1", [teacher, spiti]);
      assert.deepEqual(await postings(c, teacher), [
        { school_id: nyoma, start_year: thisYear, end_year: thisYear, source: "auto" },
        { school_id: leh, start_year: thisYear + 1, end_year: thisYear + 1, source: "transfer" },
        { school_id: spiti, start_year: thisYear + 1, end_year: null, source: "auto" },
      ]);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await f.cleanup();
    }
  });
});

test("the years-only overlap rule, case by case", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-overlap");
    const f = fixture(c, t);
    try {
      const { nyoma, leh } = await place(f, t);
      // Each case: an existing closed posting, then a candidate; expected: allowed?
      const cases: Array<[label: string, existing: [number | null, number], candidate: [number | null, number | null], ok: boolean]> = [
        ["shared transfer year", [2022, 2023], [2023, null], true],
        ["two moves in one year", [2023, 2023], [2023, null], true],
        ["disjoint", [2018, 2020], [2021, 2022], true],
        ["contained", [2018, 2025], [2020, 2021], false],
        ["containing", [2020, 2021], [2018, 2025], false],
        ["overlapping by a year", [2018, 2021], [2020, 2022], false],
        ["open candidate starting inside", [2018, 2022], [2020, null], false],
        ["unknown start never conflicts", [2018, 2022], [null, null], true],
        ["closed with unknown start is its end year", [null, 2021], [2020, 2022], false],
      ];
      for (const [label, [es, ee], [cs, ce], ok] of cases) {
        // Each case in a transaction that is rolled back: without the trigger's
        // open posting she has none at her school, and no other file may ever
        // see such a teacher (catalog-check.test.ts counts them).
        await c.query("BEGIN");
        try {
          const { rows } = await c.query("INSERT INTO teachers (school_id, full_name) VALUES ($1, $2) RETURNING id", [nyoma, `T ${label} ${t}`]);
          const teacher = rows[0].id as string;
          await c.query("DELETE FROM teacher_postings WHERE teacher_id = $1", [teacher]); // drop the trigger's 'auto' row
          await c.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, end_year) VALUES ($1, $2, $3, $4)", [teacher, nyoma, es, ee]);
          const attempt = c.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, end_year) VALUES ($1, $2, $3, $4)", [teacher, leh, cs, ce]);
          if (ok) await assert.doesNotReject(attempt, label);
          else await assert.rejects(attempt, (e: { code?: string; constraint?: string }) => e.code === "23514" && e.constraint === "teacher_postings_no_overlap", label);
        } finally {
          await c.query("ROLLBACK");
        }
      }
    } finally {
      await f.cleanup();
    }
  });
});

test("one open posting per teacher; years are checked; deletes keep integrity", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-rules");
    const f = fixture(c, t);
    try {
      const { nyoma, leh } = await place(f, t);
      const teacher = await f.row("teachers", { school_id: nyoma, full_name: `T ${t}` });
      await assert.rejects(
        c.query("INSERT INTO teacher_postings (teacher_id, school_id) VALUES ($1, $2)", [teacher, leh]),
        (e: { code?: string }) => e.code === "23505",
        "a second open posting",
      );
      await assert.rejects(
        c.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, end_year) VALUES ($1, $2, 2020, 2019)", [teacher, leh]),
        (e: { code?: string }) => e.code === "23514",
        "an end before its start",
      );
      await assert.rejects(c.query("DELETE FROM schools WHERE id = $1", [nyoma]), (e: { code?: string }) => e.code === "23503", "a school with postings");
      await c.query("DELETE FROM teachers WHERE id = $1", [teacher]);
      assert.equal((await postings(c, teacher)).length, 0, "a teacher's postings go with her");
    } finally {
      await f.cleanup();
    }
  });
});

test("two connections racing to add overlapping postings: exactly one wins", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-race");
    const f = fixture(c, t);
    const a = new Client({ connectionString: DATABASE_URL });
    const b = new Client({ connectionString: DATABASE_URL });
    await a.connect();
    await b.connect();
    try {
      const { nyoma, leh } = await place(f, t);
      const teacher = await f.row("teachers", { school_id: nyoma, full_name: `T ${t}` });
      await a.query("BEGIN");
      await b.query("BEGIN");
      await a.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, end_year) VALUES ($1, $2, 2015, 2018)", [teacher, leh]);
      const second = b.query("INSERT INTO teacher_postings (teacher_id, school_id, start_year, end_year) VALUES ($1, $2, 2016, 2017)", [teacher, nyoma]);
      // The handler goes on before the COMMIT, so b's refusal is never an unhandled rejection under load.
      const refused = assert.rejects(second, (e: { constraint?: string }) => e.constraint === "teacher_postings_no_overlap");
      await a.query("COMMIT"); // b was waiting on the teacher row lock
      await refused;
      await b.query("ROLLBACK");
    } finally {
      await a.end();
      await b.end();
      await f.cleanup();
    }
  });
});

// Over this file's own teachers, and rolled back. Run over every teacher and
// committed, it raced the parallel suite: catalog-check.test.ts holds a teacher
// with no posting ON PURPOSE while its check runs, this gave her one, and both
// files failed. The whole-database count is that file's invariant
// (teachersWithoutOneOpenPostingAtTheirSchool).
test("the backfill is idempotent: re-running it inserts nothing", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("post-backfill");
    const f = fixture(c, t);
    try {
      const { nyoma, leh } = await place(f, t);
      const moved = await f.row("teachers", { school_id: nyoma, full_name: `M ${t}` });
      await f.row("teachers", { school_id: leh, full_name: `S ${t}` });
      await c.query("UPDATE teachers SET school_id = $2 WHERE id = $1", [moved, leh]);
      const mine = [nyoma, leh];
      await c.query("BEGIN");
      const { rowCount } = await c.query(
        `INSERT INTO teacher_postings (teacher_id, school_id, start_year, end_year, source)
         SELECT t.id, t.school_id, NULL, NULL, 'backfill' FROM teachers t
          WHERE t.school_id = ANY($1::uuid[])
            AND NOT EXISTS (SELECT 1 FROM teacher_postings p WHERE p.teacher_id = t.id AND p.end_year IS NULL)`,
        [mine],
      );
      assert.equal(rowCount, 0);
      const { rows } = await c.query(
        `SELECT count(*)::int AS n FROM teachers t
          WHERE t.school_id = ANY($1::uuid[])
            AND (SELECT count(*) FROM teacher_postings p WHERE p.teacher_id = t.id AND p.end_year IS NULL AND p.school_id = t.school_id) <> 1`,
        [mine],
      );
      assert.equal(rows[0].n, 0, "every teacher has one open posting at her current school");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await f.cleanup();
    }
  });
});
