// RTT's screens and admin pickers stay RTT-only once another programme has phases
// (spec 172 F2-02; requirements PM-03, DM-03).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
// Migration 0045 gave `phases` a programme_id (default: RTT), so ASCEND can have
// phases of its own. A page that lists "every phase" would then show ASCEND's
// inside RTT:
//
//   /rtt                 the phase index and matrix
//   /dashboard           the programme-wide "current phase" in the subtitle
//   /repo/teachers       the current-phase filter
//
// and the admin registry would let a term or a teacher's current phase point at
// one: the pickers (terms.phaseId, teachers.currentPhaseId) offer RTT's phases
// only, and the server refuses another programme's phase on a grid write and on
// a CSV import, in words.
//
// Executed: the real pages rendered against Postgres as a programme_admin, the
// real picker query, the real create/update actions and CSV import, with a
// second programme and a phase of its own.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { signIn, closeAppDb } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { form } from "./_admin-fixture.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

type Other = { programmeId: string; phaseId: string; label: string };

/**
 * A second programme with one phase that is current right now and has the
 * highest sequence there can be, so any "current phase" or "every phase" read
 * that forgot the programme would pick it.
 */
async function otherProgramme(w: RttWorld): Promise<Other> {
  const code = w.T.toUpperCase().slice(0, 24);
  const { rows: [p] } = await w.c.query(
    `INSERT INTO programmes (code, name, workflow) VALUES ($1, $2, 'tracking') RETURNING id`,
    [code, `Other ${w.T}`],
  );
  const label = `NR ${w.T}`.slice(0, 24);
  const { rows: [ph] } = await w.c.query(
    `INSERT INTO phases (label, sequence, programme_id, start_date, end_date)
     VALUES ($1, $2, $3, now() - interval '1 day', now() + interval '1 day') RETURNING id`,
    [label, 2_100_000_000 + randomInt(40_000_000), p.id],
  );
  return { programmeId: p.id, phaseId: ph.id, label };
}

async function withOther(body: (w: RttWorld, o: Other, rttLabel: string) => Promise<void>): Promise<void> {
  const w = await rttWorld("rttonly");
  let o: Other | undefined;
  try {
    o = await otherProgramme(w);
    const { rows: [rtt] } = await w.c.query(`SELECT label FROM phases WHERE id = $1`, [w.phaseId]);
    await body(w, o, rtt.label as string);
  } finally {
    // Rows the test made, before the world they hang off (its cleanup closes the connection).
    await w.c.query(`DELETE FROM terms WHERE name LIKE $1`, [`Made %${w.T}`]).catch(() => undefined);
    if (o) {
      await w.c.query(`DELETE FROM phases WHERE id = $1`, [o.phaseId]).catch(() => undefined);
      await w.c.query(`DELETE FROM programmes WHERE id = $1`, [o.programmeId]).catch(() => undefined);
    }
    await w.cleanup();
  }
}

test("/rtt, /repo/teachers and the dashboard show RTT's phases and none of another programme's", { skip }, async () => {
  await withOther(async (w, o, rttLabel) => {
    // The premise: without a programme filter, the dashboard's query would name the other programme's phase.
    const { rows: [unfiltered] } = await w.c.query(
      `SELECT label FROM phases WHERE start_date IS NOT NULL AND start_date <= now()
          AND (end_date IS NULL OR end_date >= now()) ORDER BY sequence DESC LIMIT 1`,
    );
    assert.equal(unfiltered.label, o.label, "the other programme's phase must be the one an unfiltered read would pick");

    signIn(w.admin);
    const { default: RttIndexPage } = await import("../../apps/web/src/app/(authenticated)/rtt/page.tsx");
    const hub = text(await render(withAppRouter(await RttIndexPage({ searchParams: Promise.resolve({}) }))));
    assert.ok(hub.includes(rttLabel), `/rtt must still show RTT's phase ${rttLabel}`);
    assert.ok(!hub.includes(o.label), `/rtt shows the other programme's phase ${o.label}`);

    const { default: TeachersPage } = await import("../../apps/web/src/app/(authenticated)/repo/teachers/page.tsx");
    const roster = await render(withAppRouter(await TeachersPage({ searchParams: Promise.resolve({}) })));
    const options = [...roster.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => decodeEntities(m[1]!.trim()));
    assert.ok(options.includes(rttLabel), `the phase filter must offer RTT's phase ${rttLabel}: ${options.join(" | ")}`);
    assert.ok(!options.includes(o.label), `the phase filter offers the other programme's phase ${o.label}`);

    const { default: DashboardPage } = await import("../../apps/web/src/app/(authenticated)/dashboard/page.tsx");
    const dashboard = text(await render(withAppRouter(await DashboardPage())));
    assert.ok(!dashboard.includes(o.label), `the dashboard names the other programme's phase ${o.label} as current`);
  });
});

test("the term and current-phase pickers offer RTT's phases only", { skip }, async () => {
  const { referenceOptions } = await import("../../apps/web/src/admin/references.ts");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
  await withOther(async (w, o) => {
    const offered = async (slug: string, field: string) => {
      const options = await referenceOptions(drizzle(w.c) as never, ADMIN_ENTITIES[slug]!, { gateOpen: async () => true });
      return (options[field] ?? []).map((x) => x.id);
    };
    for (const [slug, field] of [["terms", "phaseId"], ["teachers", "currentPhaseId"]] as const) {
      const ids = await offered(slug, field);
      assert.ok(ids.includes(w.phaseId), `${slug}.${field}: RTT's phase must be offered`);
      assert.ok(!ids.includes(o.phaseId), `${slug}.${field}: another programme's phase is offered`);
    }
    // The restriction is for these two fields: an enrolment's phase may be any programme's.
    const ids = await offered("enrolment-phases", "phaseId");
    assert.ok(ids.includes(w.phaseId) && ids.includes(o.phaseId), "enrolment-phases.phaseId offers every programme's phases");
  });
});

test("a term or a teacher's current phase in another programme is refused, in the grid and in a CSV", { skip }, async () => {
  const { createRowAction, updateRowAction } = await actions();
  const { importCsv } = await csv();
  await withOther(async (w, o, rttLabel) => {
    signIn(w.admin);
    const termsOn = async (phaseId: string) =>
      (await w.c.query(`SELECT count(*)::int AS n FROM terms WHERE phase_id = $1 AND name LIKE $2`, [phaseId, `Made %${w.T}`])).rows[0].n as number;

    // Grid create: refused with the field named, nothing written.
    const refused = await createRowAction(undefined, form({ entitySlug: "terms", phaseId: o.phaseId, name: `Made grid ${w.T}`, sequence: "1" }));
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.match(refused.fieldErrors?.phaseId ?? "", /RTT's phases/, JSON.stringify(refused));
    assert.equal(await termsOn(o.phaseId), 0);
    const made = await createRowAction(undefined, form({ entitySlug: "terms", phaseId: w.phaseId, name: `Made grid ${w.T}`, sequence: "77" }));
    assert.equal(made.ok, true, JSON.stringify(made));

    // CSV: by id and by name. The other programme's phase is not even a name the import knows.
    const byId = await importCsv("terms", `phaseId,name,sequence\n${o.phaseId},Made id ${w.T},2\n`);
    assert.equal(byId.inserted, 0, JSON.stringify(byId));
    assert.match(byId.errors[0]?.message ?? "", /RTT's phases/, JSON.stringify(byId));
    const byName = await importCsv("terms", `phase,name,sequence\n${o.label},Made name ${w.T},3\n`);
    assert.equal(byName.inserted, 0, JSON.stringify(byName));
    assert.match(byName.errors[0]?.message ?? "", /no record is named/, JSON.stringify(byName));
    const ok = await importCsv("terms", `phase,name,sequence\n${rttLabel},Made csv ${w.T},4\n`);
    assert.equal(ok.inserted, 1, JSON.stringify(ok));
    assert.equal(await termsOn(o.phaseId), 0);

    // A teacher's current phase: the grid's update.
    const { rows: [teacher] } = await w.c.query(`SELECT full_name, school_id FROM teachers WHERE id = $1`, [w.teacherId]);
    const edit = (phaseId: string) =>
      updateRowAction(undefined, form({ entitySlug: "teachers", rowId: w.teacherId, fullName: teacher.full_name, schoolId: teacher.school_id, currentPhaseId: phaseId }));
    const wrong = await edit(o.phaseId);
    assert.equal(wrong.ok, false, JSON.stringify(wrong));
    assert.match(wrong.fieldErrors?.currentPhaseId ?? "", /RTT's phases/, JSON.stringify(wrong));
    const right = await edit(w.phaseId);
    assert.equal(right.ok, true, JSON.stringify(right));
    const { rows: [after] } = await w.c.query(`SELECT current_phase_id FROM teachers WHERE id = $1`, [w.teacherId]);
    assert.equal(after.current_phase_id, w.phaseId);
  });
});
