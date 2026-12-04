// ASCEND tracking: the database rules (spec 172, AS-01; ADR-16/17, BD-3).
//
// Raw SQL, because the grid's create and the CSV import validate outside their
// transaction: these constraints are what every writer meets. A leader's
// workplace shape, years, language and geography; one participant per
// enrolment; one current consent per participant and programme.

import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";

const skip = needsDatabase();
const ASCEND = "00000000-0000-0000-0000-000000000102";
type PgError = { code?: string; constraint?: string };
const violates = (constraint: string) => (e: PgError) => e.constraint === constraint;

async function place(f: Fixture, t: string) {
  // Random codes: varchar(8) and unique, shared with every other test that makes a State.
  const state = await f.row("states", { name: `State ${t}`, code: randomUUID().slice(0, 8) });
  const other = await f.row("states", { name: `Other ${t}`, code: randomUUID().slice(0, 8) });
  const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12), state_id: state });
  const district2 = await f.row("districts", { name: `D2 ${t}`, code: `x${t.slice(-11)}`, state_id: state });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const zone2 = await f.row("zones", { district_id: district2, name: `Z2 ${t}` });
  const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  return { state, other, district, zone, zone2, school };
}

test("the ASCEND programme and its three phases exist; every district has a State", { skip }, async () => {
  await withClient(async (c) => {
    const { rows } = await c.query(`SELECT code, workflow FROM programmes WHERE id = $1`, [ASCEND]);
    assert.deepEqual(rows, [{ code: "ASCEND", workflow: "tracking" }]);
    const phases = await c.query(`SELECT label FROM phases WHERE programme_id = $1 ORDER BY sequence`, [ASCEND]);
    assert.deepEqual(phases.rows.map((r) => r.label), ["ASCEND Phase 1", "ASCEND Phase 2", "ASCEND Phase 3"]);
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM states WHERE code = 'LA'`)).rows[0].n, 1);
  });
});

test("a leader works at a school, at a named institution, or nowhere listed; years, language and geography hold", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asc-shape");
    const f = fixture(c, t);
    try {
      const p = await place(f, t);
      const leader = (values: Record<string, unknown>) => f.row("ascend_participants", { full_name: `Dolma ${t}`, ...values });
      const shape = violates("ascend_participants_institution_shape");

      await leader({ institution_kind: "school", school_id: p.school, zone_id: p.zone, district_id: p.district, state_id: p.state });
      await leader({ institution_kind: "institution", institution_name: "DIET Leh", district_id: p.district, state_id: p.state });
      await leader({ institution_kind: "na" });
      await leader({ institution_kind: "na", zone_id: p.zone, district_id: p.district, state_id: p.state }); // a ZEO attached to a zone
      await assert.rejects(leader({ institution_kind: "school" }), shape, "a school leader without a school");
      await assert.rejects(leader({ institution_kind: "na", school_id: p.school, zone_id: p.zone, district_id: p.district, state_id: p.state }), shape, "na with a school");
      await assert.rejects(leader({ institution_kind: "institution" }), shape, "an institution without a name");

      await assert.rejects(
        leader({ institution_kind: "school", school_id: p.school, zone_id: p.zone2, district_id: p.district, state_id: p.state }),
        (e: PgError) => e.code === "23503",
        "the school is not in that zone",
      );
      await assert.rejects(leader({ institution_kind: "na", zone_id: p.zone2, district_id: p.district, state_id: p.state }), (e: PgError) => e.code === "23503", "the zone is not in that district");
      await assert.rejects(leader({ institution_kind: "na", district_id: p.district, state_id: p.other }), (e: PgError) => e.code === "23503", "the district is not in that State");
      await assert.rejects(leader({ institution_kind: "na", zone_id: p.zone }), violates("ascend_participants_place_check"), "a zone without its district");

      await leader({ institution_kind: "na", role_joined_year: 2015, expected_retirement_year: 2031, leadership_years: 11, preferred_training_language: "hi" });
      await assert.rejects(leader({ institution_kind: "na", role_joined_year: 2015, expected_retirement_year: 2010 }), violates("ascend_participants_years_check"), "retiring before joining");
      await assert.rejects(leader({ institution_kind: "na", leadership_years: 61 }), violates("ascend_participants_years_check"));
      await assert.rejects(leader({ institution_kind: "na", preferred_training_language: "bo" }), violates("ascend_participants_language_check"), "training is in English or Hindi");

      const user = await f.user("member", "dolma");
      await leader({ institution_kind: "na", user_id: user });
      await assert.rejects(leader({ institution_kind: "na", user_id: user }), (e: PgError) => e.code === "23505", "one profile per login");
      await assert.rejects(c.query(`DELETE FROM districts WHERE id = $1`, [p.district]), (e: PgError) => e.code === "23503", "a district in use stays");
    } finally {
      await f.cleanup();
    }
  });
});

test("an enrolment has exactly one participant; an ASCEND leader has one open enrolment per programme", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asc-enrol");
    const f = fixture(c, t);
    try {
      const p = await place(f, t);
      const leader = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const teacher = await f.row("teachers", { school_id: p.school, full_name: `T ${t}` });
      const v01 = await f.row("cohorts", { programme_id: ASCEND, code: `v${t.slice(-6)}`, label: `ASCEND 0.1 ${t}` });
      const v02 = await f.row("cohorts", { programme_id: ASCEND, code: `w${t.slice(-6)}`, label: `ASCEND 0.2 ${t}` });
      const enrol = (values: Record<string, unknown>) => f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: v01, ...values });

      await enrol({ ascend_participant_id: leader });
      await assert.rejects(enrol({}), violates("programme_enrolments_participant_check"), "nobody");
      await assert.rejects(enrol({ ascend_participant_id: leader, teacher_id: teacher }), violates("programme_enrolments_participant_check"), "two people");
      await assert.rejects(
        f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: v02, ascend_participant_id: leader }),
        (e: PgError) => e.code === "23505",
        "a second open ASCEND enrolment",
      );
      // A teacher can be in ASCEND too (a headmaster): the teacher half applies.
      await enrol({ teacher_id: teacher });
    } finally {
      await f.cleanup();
    }
  });
});

test("one current consent per participant and programme; review, withdrawal and erasure leave a trace", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asc-consent");
    const f = fixture(c, t);
    try {
      const leader = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const file = (n: number) =>
        f.row("files", { bucket: "documents", object_key: `consent/${t}/${n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const consent = async (n: number, values: Record<string, unknown> = {}) =>
        f.row("consent_documents", { participant_id: leader, programme_id: ASCEND, file_id: await file(n), ...values });

      const first = await consent(1);
      await assert.rejects(consent(2), (e: PgError) => e.code === "23505", "a second current consent for ASCEND");
      await consent(3, { programme_id: null }); // a general one is a separate current consent
      await assert.rejects(consent(4, { programme_id: null }), (e: PgError) => e.code === "23505", "and there is one of those too");

      await assert.rejects(c.query(`UPDATE consent_documents SET status = 'verified' WHERE id = $1`, [first]), violates("consent_documents_reviewed_check"));
      await c.query(`UPDATE consent_documents SET status = 'verified', reviewed_at = now() WHERE id = $1`, [first]);
      await assert.rejects(c.query(`UPDATE consent_documents SET status = 'withdrawn' WHERE id = $1`, [first]), violates("consent_documents_withdrawn_check"));
      await assert.rejects(c.query(`UPDATE consent_documents SET status = 'erased' WHERE id = $1`, [first]), violates("consent_documents_erased_check"));
      await c.query(`UPDATE consent_documents SET status = 'superseded' WHERE id = $1`, [first]);
      await consent(5, { supersedes_id: first }); // the replacement is now the current one
    } finally {
      await f.cleanup();
    }
  });
});
