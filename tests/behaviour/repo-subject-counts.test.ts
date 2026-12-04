// /repo/subjects shows each subject's own outline, session and reading counts,
// and /repo/resources lists each resource's own subjects -- executed: the real
// pages, rendered, against Postgres.
//
// ── THE DEFECT (PLAN section 12, L-4) ────────────────────────────────────────
//
// Both pages computed these in correlated subqueries inside a single-table
// select. Drizzle drops the table qualifier from every column of such a select,
// so the subquery rendered WHERE "subject_id" = "id" (and, on /repo/resources,
// WHERE "resource_id" = "id" over a join with subjects): "id" binds to the
// inner table, nothing matches, and every subject showed 0 outlines, 0 sessions
// and 0 readings for every role while every resource showed no subject at all.
//
// ── HOW ──────────────────────────────────────────────────────────────────────
//
// ./_repo-privacy-world.ts commits two teachers with their sessions, programme
// outlines and plans for one subject. A second subject, a second and a third
// resource are added here, so a count that lands on the wrong subject or a
// subject list that lands on the wrong resource fails. Counts are per subject
// and the pages are searched for the world's tag, so other files' rows do not
// move them. The privacy predicates are unchanged: a teacher counts her own
// sessions and plans and the approved programme outlines; staff count every
// session and every outline but a teacher's unsent draft.
//
//   SUB  outlines P, PD, PA, PB   sessions SA (A), SB (B)   reading R
//   SUB2 outline P2 (approved programme)   no session   readings R, R2
//   R: SUB, SUB2   R2: SUB2   R3: no subject

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { render, withAppRouter, decodeEntities } from "./_ui.js";
import { signIn, outcome, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient } from "./_harness.js";
import { privacyWorld, type PrivacyWorld } from "./_repo-privacy-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const REPO = "../../apps/web/src/app/(authenticated)/repo";

type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>;

const text = (html: string) =>
  decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** The text of every cell of the table row whose first cell holds `name`. */
async function rowOf(file: string, name: string, searchParams: Record<string, string>): Promise<string[]> {
  const { default: page } = (await import(`${REPO}/${file}`)) as { default: Page };
  const r = await outcome(() => page({ searchParams: Promise.resolve(searchParams) }));
  if (r.kind !== "returned") assert.fail(`/repo/${file} answered ${r.kind}`);
  const html = await render(withAppRouter(r.value));
  const row = html.split("<tr").find((tr) => text(tr.split("</td>")[0] ?? "").endsWith(name));
  assert.ok(row, `/repo/${file} lists no row for ${name}: ${text(html).slice(0, 1500)}`);
  return [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => text(m[1]!));
}

/** [outlines, sessions, readings] of one subject on /repo/subjects. */
async function counts(w: Extended, subject: "SUB" | "SUB2"): Promise<string[]> {
  const cells = await rowOf("subjects/page.tsx", subject === "SUB" ? w.names.subject : w.names.subject2, { q: w.T });
  return cells.slice(2, 5);
}

/** The subjects cell of one resource on /repo/resources. */
async function subjectsOf(w: Extended, name: string): Promise<string> {
  return (await rowOf("resources/page.tsx", name, { q: w.T }))[2]!;
}

type Extended = PrivacyWorld & { subject2: string; resource2: string; resource3: string; names: PrivacyWorld["names"] & { subject: string; subject2: string; resource2: string; resource3: string } };

/** The privacy world, a second subject, and two more readings linked as above. */
async function world(c: Parameters<typeof privacyWorld>[0]): Promise<Extended> {
  const w = await privacyWorld(c, "rsub");
  const { T, f } = w;
  const code = T.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase();
  const names = { ...w.names, subject: `Subject ${T}`, subject2: `Second subject ${T}`, resource2: `Second reading ${T}`, resource3: `Loose reading ${T}` };
  // SUB has display_order 0; the second subject sorts after it.
  const subject2 = await f.row("subjects", { name: names.subject2, code: `S2${code}`, grades_min: 1, grades_max: 10, display_order: 5 });
  await f.row("course_outlines", { subject_id: subject2, term: 1, grade: 4, name: `Outline two ${T}`, approval_status: "approved" });
  const resource2 = await f.row("resources", { name: names.resource2, kind: "Guide", external_url: "https://example.test/r2.pdf" });
  const resource3 = await f.row("resources", { name: names.resource3, kind: "Guide", external_url: "https://example.test/r3.pdf" });
  for (const [resource, subject] of [
    [w.resource, w.subject],
    [w.resource, subject2],
    [resource2, subject2],
  ] as const) {
    await c.query(`INSERT INTO resource_subjects (resource_id, subject_id) VALUES ($1, $2)`, [resource, subject]);
    f.defer(`DELETE FROM resource_subjects WHERE resource_id = $1 AND subject_id = $2`, [resource, subject]);
  }
  return { ...w, subject2, resource2, resource3, names };
}

async function withWorld(body: (w: Extended) => Promise<void>): Promise<void> {
  await withClient(async (c) => {
    const w = await world(c);
    try {
      await body(w);
    } finally {
      signIn(null);
      await w.f.cleanup();
    }
  });
}

test("/repo/subjects counts each subject's own outlines, sessions and readings for a teacher", { skip }, async () => {
  await withWorld(async (w) => {
    // Teacher A: the approved programme outline P and her own plan PA; her session SA.
    signIn({ id: w.users.teacherA, role: "teacher" });
    assert.deepEqual(await counts(w, "SUB"), ["2", "1", "1"], "teacher A, SUB");
    assert.deepEqual(await counts(w, "SUB2"), ["1", "0", "2"], "teacher A, SUB2");

    // Teacher B: P and her own approved plan PB; her session SB. Not A's plan or session.
    signIn({ id: w.users.teacherB, role: "teacher" });
    assert.deepEqual(await counts(w, "SUB"), ["2", "1", "1"], "teacher B, SUB");
    assert.deepEqual(await counts(w, "SUB2"), ["1", "0", "2"], "teacher B, SUB2");

    // A teacher login with no teachers row owns no session and no plan; the approved programme outline is shared.
    signIn({ id: w.users.noRow, role: "teacher" });
    assert.deepEqual(await counts(w, "SUB"), ["1", "0", "1"], "a teacher with no teachers row, SUB");
    assert.deepEqual(await counts(w, "SUB2"), ["1", "0", "2"], "a teacher with no teachers row, SUB2");
  });
});

test("/repo/subjects counts every session and every outline for staff", { skip }, async () => {
  await withWorld(async (w) => {
    // P, the programme draft PD (no owner, so not a teacher's draft), PA and PB; both teachers' sessions.
    for (const [who, role] of [
      ["admin", "programme_admin"],
      ["mentor", "mentor"],
    ] as const) {
      signIn({ id: w.users[who], role });
      assert.deepEqual(await counts(w, "SUB"), ["4", "2", "1"], `${role}, SUB`);
      assert.deepEqual(await counts(w, "SUB2"), ["1", "0", "2"], `${role}, SUB2`);
    }
  });
});

test("/repo/resources lists each resource's own subjects", { skip }, async () => {
  await withWorld(async (w) => {
    const n = w.names;
    signIn({ id: w.users.admin, role: "programme_admin" });
    assert.equal(await subjectsOf(w, n.resource), `${n.subject}, ${n.subject2}`, "R is in SUB and SUB2, in display order");
    assert.equal(await subjectsOf(w, n.resource2), n.subject2, "R2 is in SUB2 only");
    assert.equal(await subjectsOf(w, n.resource3), "—", "R3 is in no subject");
  });
});
