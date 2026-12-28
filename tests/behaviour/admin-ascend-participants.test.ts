// ASCEND participants and States as admin data tables, and the
// read-only list of training observations (spec 172 R5: AS-04; R4: RT-16;
// migrations 0047 and 0048).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - States are written by programme_admin and super_admin; a district names
//     its State; a duplicate State code is reported on its field;
//   - the designation is free text (AP-H), 1 to 120 characters, with no list to
//     pick from; any save through the grid or a CSV drops the old list's pointer;
//   - a participant's profile is personal data and a compliance record: reading
//     the grid is audited, an update's audit row names the changed fields and not
//     their values, and the write is audited INSIDE its transaction;
//   - picking a school fills its zone, district and State; a zone, its district
//     and State; a district, its State; the more specific place wins; a district
//     with no State is refused in words;
//   - where she works is a school, a named institution or none, and each shape's
//     missing or surplus part is refused in words; the year she joined is not in
//     the future, retirement is not before it; the language is English or Hindi;
//     a phone is E.164 (a 10-digit Indian mobile is completed), else refused;
//   - a CSV names the school, State and login (its designation column is the
//     text itself), reports each bad line in the user's language, and reports a repeated person (by name and
//     phone, whichever way the number was written) by line;
//   - a name is stored as it reads, in the grid and a CSV: each run of
//     whitespace (JavaScript's \s, no-break spaces included) is one space and
//     the ends are trimmed, so the same CSV again is reported as already there;
//   - training observations are a read-only list: nobody writes them in the grid;
//   - every grid speaks English, Hindi and Bhoti.
//
// Executed: the registry as it is; the real server actions, pages and CSV
// import as a signed-in user, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { getTableName } from "drizzle-orm";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { day, trainingWorld } from "./_training-admin-world.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");
const gridPage = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
const create = async (slug: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: slug, ...values }))) as State;
const update = async (slug: string, rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: slug, rowId, ...values }))) as State;

const as = (id: string, role: string) => signIn({ id, role });
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const NO_NAMES = /violates|constraint|ascend_participants_|_fk\b|_check\b/i;
const THIS_YEAR = Number(day(0).slice(0, 4));

/** Two places: one district placed in a State (a zone and a school in it), one with no State yet. */
async function places(f: Fixture, t: string) {
  const w = await trainingWorld(f, t);
  const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
  await f.c.query(`UPDATE districts SET state_id = $2 WHERE id = $1`, [w.district, state]);
  const bare = await f.row("districts", { name: `Bare ${t}`, code: `b${t.slice(-11)}` });
  const bareZone = await f.row("zones", { district_id: bare, name: `BZ ${t}` });
  // Registered after the world's rows, so it runs before them.
  f.defer(`DELETE FROM ascend_participants WHERE full_name LIKE $1`, [`% ${t}`]);
  return { ...w, state, bare, bareZone, designation: `Principal ${t}` };
}

test("States and ASCEND participants are admin data tables; participants are personal data audited inside the write; there is no designations list", () => {
  assert.equal(ADMIN_ENTITIES.designations, undefined, "the designation is free text: no list to keep");
  for (const [slug, table] of [
    ["states", "states"],
    ["ascend-participants", "ascend_participants"],
  ] as const) {
    const e = ADMIN_ENTITIES[slug];
    assert.ok(e, `${slug} is not registered`);
    assert.equal(getTableName(e.table), table);
    assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"], slug);
    assert.deepEqual([...(e.mutateRoles ?? e.readRoles)].sort(), ["programme_admin", "super_admin"], slug);
    assert.notEqual(e.noImport, true, `${slug} takes a CSV import`);
  }
  const p = ADMIN_ENTITIES["ascend-participants"]!;
  assert.equal(p.piiAudited, true);
  assert.equal(p.auditInTransaction, true);
  assert.match(p.auditName ?? "", /^[a-z_]+$/, "a hyphenated slug needs an auditName (docs/audit-actions.md)");
  assert.deepEqual(p.duplicateKey, ["fullName", "phone"]);
  assert.ok(p.formFields.includes("designation") && !p.formFields.includes("designationId"), "the text, not the old list's pointer");
  assert.ok(ADMIN_ENTITIES.districts!.formFields.includes("stateId"), "a district names its State");
  // Training observations: a read-only list, as the approvals history is.
  const o = ADMIN_ENTITIES["training-observations"]!;
  assert.equal(getTableName(o.table), "training_observations");
  assert.deepEqual(o.mutateRoles, []);
  assert.deepEqual([...o.readRoles].sort(), ["programme_admin", "super_admin"]);
});

test("a State and a district's State are kept in the grid; a duplicate code is reported on its field", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("as-ref");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      as(w.admin, "programme_admin");
      f.defer(`DELETE FROM states WHERE code = $1`, [t.slice(-8)]);
      const state = await create("states", { name: `State ${t}`, code: t.slice(-8) });
      assert.equal(state.ok, true, JSON.stringify(state));
      const dup = await create("states", { name: `Other ${t}`, code: t.slice(-8) });
      assert.equal(dup.ok, false);
      assert.match(dup.fieldErrors?.code ?? "", /already exists/, JSON.stringify(dup));
      assert.doesNotMatch(JSON.stringify(dup), NO_NAMES);
      assert.match(dup.error ?? "", /^code: /);

      // A district names its State; one that is not placed still saves, as before.
      const stateId = (await c.query(`SELECT id FROM states WHERE code = $1`, [t.slice(-8)])).rows[0].id as string;
      const placed = await update("districts", w.district, { name: `D ${t}`, code: t.slice(-12), stateId });
      assert.equal(placed.ok, true, JSON.stringify(placed));
      assert.equal((await c.query(`SELECT state_id FROM districts WHERE id = $1`, [w.district])).rows[0].state_id, stateId);
      const cleared = await update("districts", w.district, { name: `D ${t}`, code: t.slice(-12), stateId: "" });
      assert.equal(cleared.ok, true, JSON.stringify(cleared));
      assert.equal((await c.query(`SELECT state_id FROM districts WHERE id = $1`, [w.district])).rows[0].state_id, null);
    } finally {
      await f.cleanup();
    }
  });
});

test("the place follows the most specific one given; a district with no State, a missing school, and a shape that does not fit are refused in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("as-place");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      as(w.admin, "programme_admin");
      const name = (n: string) => `${n} ${t}`;
      const placeOf = async (n: string) =>
        (await c.query(`SELECT institution_kind, school_id, institution_name, zone_id, district_id, state_id FROM ascend_participants WHERE full_name = $1`, [name(n)])).rows[0];

      // A school fills its zone, district and State; a typed zone elsewhere does not win over it.
      const school = await create("ascend-participants", { fullName: name("Dolma"), institutionKind: "school", schoolId: w.school, zoneId: w.bareZone });
      assert.equal(school.ok, true, JSON.stringify(school));
      assert.deepEqual(await placeOf("Dolma"), { institution_kind: "school", school_id: w.school, institution_name: null, zone_id: w.zone, district_id: w.district, state_id: w.state });
      // A zone fills its district and State; a district its State.
      assert.equal((await create("ascend-participants", { fullName: name("Norbu"), institutionKind: "institution", institutionName: "DIET Leh", zoneId: w.zone })).ok, true);
      assert.deepEqual(await placeOf("Norbu"), { institution_kind: "institution", school_id: null, institution_name: "DIET Leh", zone_id: w.zone, district_id: w.district, state_id: w.state });
      assert.equal((await create("ascend-participants", { fullName: name("Pema"), institutionKind: "na", districtId: w.district })).ok, true);
      assert.deepEqual(await placeOf("Pema"), { institution_kind: "na", school_id: null, institution_name: null, zone_id: null, district_id: w.district, state_id: w.state });
      // No place at all is fine for a leader who has none.
      assert.equal((await create("ascend-participants", { fullName: name("Tashi"), institutionKind: "na" })).ok, true);

      // A district with no State yet: said, and not left to a check constraint.
      const bare = await create("ascend-participants", { fullName: name("Rigzin"), institutionKind: "institution", institutionName: "Office", zoneId: w.bareZone });
      assert.equal(bare.ok, false);
      assert.match(bare.fieldErrors?.districtId ?? "", /no State yet/, JSON.stringify(bare));
      assert.doesNotMatch(JSON.stringify(bare), NO_NAMES);

      // The shape, field by field.
      const shape = async (values: Record<string, string>, field: string, re: RegExp) => {
        const r = await create("ascend-participants", { fullName: name("Shape"), ...values });
        assert.equal(r.ok, false, JSON.stringify(values));
        assert.match(r.fieldErrors?.[field] ?? "", re, JSON.stringify(r));
        assert.doesNotMatch(JSON.stringify(r), NO_NAMES);
      };
      await shape({ institutionKind: "school" }, "schoolId", /Choose the school/);
      await shape({ institutionKind: "school", schoolId: w.school, institutionName: "Also an office" }, "institutionName", /Leave the institution name empty/);
      await shape({ institutionKind: "institution" }, "institutionName", /Type the name of the institution/);
      await shape({ institutionKind: "institution", institutionName: "DIET", schoolId: w.school }, "schoolId", /Leave the school empty/);
      await shape({ institutionKind: "na", schoolId: w.school }, "schoolId", /Leave the school empty/);
      await shape({ institutionKind: "na", institutionName: "Office" }, "institutionName", /Leave the institution name empty/);
      await shape({ institutionKind: "na", schoolId: "00000000-0000-4000-8000-0000000000aa" }, "schoolId", /Leave the school empty/);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ascend_participants WHERE full_name = $1`, [name("Shape")])).rows[0].n, 0);
      // A school that is not there: the field, in words.
      const ghost = await create("ascend-participants", { fullName: name("Ghost"), institutionKind: "school", schoolId: "00000000-0000-4000-8000-0000000000bb" });
      assert.match(ghost.fieldErrors?.schoolId ?? "", /refers to a row that does not exist/, JSON.stringify(ghost));
    } finally {
      await f.cleanup();
    }
  });
});

test("years, language and phone are checked in words; a phone is saved as E.164", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("as-fields");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      as(w.admin, "programme_admin");
      const base = (n: string) => ({ fullName: `${n} ${t}`, institutionKind: "na" });

      for (const [typed, saved] of [["9876543210", "+919876543210"], ["+91 98765-43210", "+919876543210"], ["098765 43210", "+919876543210"], ["+14155550123", "+14155550123"]] as const) {
        const ok = await create("ascend-participants", { ...base(`Phone ${typed.replace(/\D/g, "")}`), phone: typed });
        assert.equal(ok.ok, true, `${typed}: ${JSON.stringify(ok)}`);
        assert.equal((await c.query(`SELECT phone FROM ascend_participants WHERE full_name = $1`, [`Phone ${typed.replace(/\D/g, "")} ${t}`])).rows[0].phone, saved, typed);
      }
      const phone = await create("ascend-participants", { ...base("Badphone"), phone: "12345" });
      assert.match(phone.fieldErrors?.phone ?? "", /country code/, JSON.stringify(phone));

      const years = async (values: Record<string, string>, field: string, re: RegExp) => {
        const r = await create("ascend-participants", { ...base("Years"), ...values });
        assert.equal(r.ok, false, JSON.stringify(values));
        assert.match(r.fieldErrors?.[field] ?? "", re, JSON.stringify(r));
        assert.doesNotMatch(JSON.stringify(r), NO_NAMES);
      };
      await years({ roleJoinedYear: String(THIS_YEAR + 1) }, "roleJoinedYear", /cannot be later than this year/);
      await years({ roleJoinedYear: "2015", expectedRetirementYear: "2010" }, "expectedRetirementYear", /cannot be before the year/);
      await years({ roleJoinedYear: "1949" }, "roleJoinedYear", /./);
      await years({ leadershipYears: "61" }, "leadershipYears", /./);
      await years({ preferredTrainingLanguage: "fr" }, "preferredTrainingLanguage", /./);
      const fine = await create("ascend-participants", { ...base("Fine"), roleJoinedYear: String(THIS_YEAR), expectedRetirementYear: String(THIS_YEAR + 20), leadershipYears: "0", preferredTrainingLanguage: "hi" });
      assert.equal(fine.ok, true, JSON.stringify(fine));
    } finally {
      await f.cleanup();
    }
  });
});

test("reading the grid is audited, an update names the changed fields and not their values, and the write is audited inside the transaction", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("as-audit");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      as(w.admin, "programme_admin");
      const made = await create("ascend-participants", { fullName: `Dolma ${t}`, institutionKind: "school", schoolId: w.school, phone: "9876543210" });
      assert.equal(made.ok, true, JSON.stringify(made));
      const [{ id }] = (await c.query(`SELECT id FROM ascend_participants WHERE full_name = $1`, [`Dolma ${t}`])).rows;
      // Audited in the write: no waiting for a fire-and-forget row.
      const created = await c.query(`SELECT action, metadata FROM audit_log WHERE entity_type = 'ascend-participants' AND entity_id = $1`, [id]);
      assert.deepEqual(created.rows.map((r) => r.action), ["admin.row.create"]);
      assert.equal(created.rows[0].metadata.row, undefined, "a person's name is not copied into the log");

      const edited = await update("ascend-participants", id, { fullName: `Dolma ${t}`, institutionKind: "school", schoolId: w.school, phone: "9811111111", designation: w.designation });
      assert.equal(edited.ok, true, JSON.stringify(edited));
      const upd = (await c.query(`SELECT metadata FROM audit_log WHERE entity_type = 'ascend-participants' AND entity_id = $1 AND action = 'admin.row.update'`, [id])).rows;
      assert.equal(upd.length, 1);
      assert.deepEqual([...upd[0].metadata.changedFields].sort(), ["designation", "phone"]);
      assert.doesNotMatch(JSON.stringify(upd[0].metadata), /9811111111|9876543210|Principal/, "no phone number or designation in the log");

      // A failed audit write undoes the create.
      // The new row has no id yet and the log keeps no name: the audit row is found by its actor, this test's own administrator.
      const fault = await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'admin.row.create' AND NEW.entity_type = 'ascend-participants' AND NEW.user_id = '${w.admin}'`, () =>
        create("ascend-participants", { fullName: `Faulty ${t}`, institutionKind: "na" }),
      );
      assert.equal(fault.ok, false);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ascend_participants WHERE full_name = $1`, [`Faulty ${t}`])).rows[0].n, 0);

      // Reading the grid is a recorded act.
      const { default: Grid } = await gridPage();
      request.cookies = { "gml-device": "desktop" };
      request.locale = "en";
      await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "ascend-participants" }), searchParams: Promise.resolve({}) })));
      let views: Array<{ metadata: { rowCount: number } }> = [];
      for (let i = 0; i < 40 && views.length === 0; i++) {
        views = (await c.query(`SELECT metadata FROM audit_log WHERE action = 'ascend_participants.view' AND user_id = $1`, [w.admin])).rows;
        if (views.length === 0) await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(views.length >= 1 && views[0]!.metadata.rowCount >= 1, "the grid read is audited");
    } finally {
      await f.cleanup();
    }
  });
});

test("the designation is text of 1 to 120 characters, trimmed, refused in words when longer; every save through the grid or a CSV drops the old list's pointer", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("as-desig");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      as(w.admin, "programme_admin");
      const stored = async (id: string) => (await c.query(`SELECT designation, designation_id FROM ascend_participants WHERE id = $1`, [id])).rows[0] as { designation: string | null; designation_id: string | null };
      const mine = async (n: string) => (await c.query(`SELECT id FROM ascend_participants WHERE full_name = $1`, [`${n} ${t}`])).rows[0].id as string;
      const base = (n: string) => ({ fullName: `${n} ${t}`, institutionKind: "na" });

      // As written, trimmed; 120 characters fit, 121 are said to be too many, and nothing but spaces is none.
      const exact = "D".repeat(120);
      assert.equal((await create("ascend-participants", { ...base("Exact"), designation: `  ${exact} ` })).ok, true);
      assert.equal((await stored(await mine("Exact"))).designation, exact);
      const spaces = await create("ascend-participants", { ...base("Spaces"), designation: "   " });
      assert.equal(spaces.ok, true, JSON.stringify(spaces));
      assert.deepEqual(await stored(await mine("Spaces")), { designation: null, designation_id: null });
      const long = await create("ascend-participants", { ...base("Long"), designation: "D".repeat(121) });
      assert.equal(long.ok, false);
      assert.match(long.fieldErrors?.designation ?? "", /120/, JSON.stringify(long));
      assert.doesNotMatch(JSON.stringify(long), NO_NAMES);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ascend_participants WHERE full_name = $1`, [`Long ${t}`])).rows[0].n, 0);

      // A profile written before the free text: its text and the old list's pointer. The pointer goes on the next save, edited or not.
      const legacy = await f.row("designations", { label: `Legacy ${t}` });
      f.defer(`DELETE FROM ascend_participants WHERE full_name LIKE $1`, [`% ${t}`]);
      const point = async (id: string) => c.query(`UPDATE ascend_participants SET designation = 'Principal', designation_id = $2 WHERE id = $1`, [id, legacy]);
      const grid = await mine("Exact");
      await point(grid);
      const same = await update("ascend-participants", grid, { ...base("Exact"), designation: "Principal", phone: "9811111111" });
      assert.equal(same.ok, true, JSON.stringify(same));
      assert.deepEqual(await stored(grid), { designation: "Principal", designation_id: null }, "a grid save drops the pointer");
      await point(grid);
      assert.equal((await update("ascend-participants", grid, { ...base("Exact"), designation: "" })).ok, true);
      assert.deepEqual(await stored(grid), { designation: null, designation_id: null }, "clearing the text clears the pointer too");

      assert.equal((await create("ascend-participants", { ...base("Imported"), phone: "9822222222" })).ok, true);
      const imported = await mine("Imported");
      await point(imported);
      const file = ["id,fullName,institutionKind,designation", `${imported},Imported ${t},na,Headmaster`].join("\n");
      const r = await importCsv("ascend-participants", file);
      assert.equal(r.updated, 1, JSON.stringify(r));
      assert.deepEqual(await stored(imported), { designation: "Headmaster", designation_id: null }, "a CSV update drops the pointer");
    } finally {
      await f.cleanup();
    }
  });
});

test("a CSV names school, State and login, takes the designation as text, reports each bad line in the user's language, and a repeated person by line", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("as-csv");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      const login = await f.user("member", "leader");
      const email = (await c.query(`SELECT email FROM users WHERE id = $1`, [login])).rows[0].email as string;
      as(w.sadmin, "super_admin"); // a file that links a login is a super admin's (spec 175, D2)
      const header = "fullName,phone,institutionKind,institutionName,school,designation,state,roleJoinedYear,preferredTrainingLanguage,userId";
      const file = [
        header,
        // the school by its name and the login by e-mail: place filled from the school; the designation is the text as written
        `Dolma ${t},9876543210,school,,S ${t},Principal ${t},,2015,hi,${email}`,
        // the same person, the number written another way, the school by its code
        `Dolma ${t},+91 98765 43210,school,,s${t.slice(-11)},,,,,`,
        // a named institution in a named State
        `Norbu ${t},,institution,DIET Kargil,,,State ${t},2019,en,`,
        `Lobzang ${t},,school,,,,,,,`,
        `Rigzin ${t},,na,,,,,${THIS_YEAR + 3},,`,
        `Tashi ${t},12345,na,,,,,,,`,
        // no list to match: any text is a designation
        `Pema ${t},,na,,,Deputy Director ${t},,,,`,
        // one character too many for the database's CHECK
        `Kavita ${t},,na,,,${"D".repeat(121)},,,,`,
      ].join("\n");
      for (const locale of ["en", "hi", "bo"] as const) {
        // A participant with a username is never deleted (_post/033): this connection only.
        await c.query("SET session_replication_role = replica");
        await c.query(`DELETE FROM ascend_participants WHERE full_name LIKE $1`, [`% ${t}`]);
        await c.query("RESET session_replication_role");
        request.locale = locale;
        const r = await importCsv("ascend-participants", file);
        assert.equal(r.inserted, 3, `${locale}: ${JSON.stringify(r)}`);
        const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
        assert.deepEqual(Object.keys(byLine).sort(), ["3", "5", "6", "7", "9"], `${locale}: ${JSON.stringify(r.errors)}`);
        assert.ok(byLine[3]!.includes(msg(locale, "adminData.import.repeatsLine").replace("{line}", "2")), `${locale}: line 3 repeats line 2 (the number written another way): ${byLine[3]}`);
        assert.ok(byLine[5]!.includes(msg(locale, "adminData.validation.ascendNeedsSchool")), `${locale}: line 5: ${byLine[5]}`);
        assert.ok(byLine[6]!.includes(msg(locale, "adminData.validation.ascendJoinedInFuture")), `${locale}: line 6: ${byLine[6]}`);
        assert.ok(byLine[7]!.includes(msg(locale, "adminData.validation.phoneFormat")), `${locale}: line 7: ${byLine[7]}`);
        assert.ok(byLine[9]!.startsWith("designation:") && byLine[9]!.includes("120"), `${locale}: line 9 is a designation of 121 characters: ${byLine[9]}`);
        if (locale !== "en") assert.ok(!byLine[9]!.includes("String must contain"), `${locale}: English leaked: ${byLine[9]}`);
        assert.doesNotMatch(JSON.stringify(r.errors), NO_NAMES);
        if (locale !== "en") assert.ok(!byLine[5]!.includes(msg("en", "adminData.validation.ascendNeedsSchool")), `${locale}: English leaked`);

        const rows = (await c.query(
          `SELECT full_name, phone, institution_kind, school_id, institution_name, zone_id, district_id, state_id, designation, designation_id, user_id, role_joined_year
             FROM ascend_participants WHERE full_name LIKE $1 ORDER BY full_name`,
          [`% ${t}`],
        )).rows;
        assert.deepEqual(rows, [
          { full_name: `Dolma ${t}`, phone: "+919876543210", institution_kind: "school", school_id: w.school, institution_name: null, zone_id: w.zone, district_id: w.district, state_id: w.state, designation: w.designation, designation_id: null, user_id: login, role_joined_year: 2015 },
          { full_name: `Norbu ${t}`, phone: null, institution_kind: "institution", school_id: null, institution_name: "DIET Kargil", zone_id: null, district_id: null, state_id: w.state, designation: null, designation_id: null, user_id: null, role_joined_year: 2019 },
          { full_name: `Pema ${t}`, phone: null, institution_kind: "na", school_id: null, institution_name: null, zone_id: null, district_id: null, state_id: null, designation: `Deputy Director ${t}`, designation_id: null, user_id: null, role_joined_year: null },
        ], `${locale}: the good lines, named and placed`);
        const named = (await c.query(`SELECT full_name FROM ascend_participants WHERE full_name LIKE $1 AND access_id ~ '^[a-z]+-[0-9]{3}$'`, [`% ${t}`])).rows;
        assert.deepEqual(named, [{ full_name: `Dolma ${t}` }], `${locale}: a username for the linked login only`);
      }
      // The whole file again: the three people are reported as already there, each by its line.
      request.locale = "en";
      const again = await importCsv("ascend-participants", file);
      assert.equal(again.inserted, 0, JSON.stringify(again));
      const dupes = again.errors.filter((e) => /looks like a record already/.test(e.message)).map((e) => e.row).sort();
      assert.deepEqual(dupes, [2, 3, 4, 8], JSON.stringify(again.errors));
      // The login is linked to one profile only: a second profile for it is refused in words.
      const second = await importCsv("ascend-participants", [header, `Other ${t},,na,,,,,,,${email}`].join("\n"));
      assert.equal(second.inserted, 0);
      assert.ok(second.errors[0]?.message.includes(msg("en", "adminData.dbError.participantLoginTaken")), JSON.stringify(second.errors));
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a name is stored as it reads: each run of spaces, no-break ones too, is one space and the ends go, in the grid and a CSV", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("as-name");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      as(w.admin, "programme_admin");
      const named = async (like: string) => (await c.query(`SELECT id, full_name FROM ascend_participants WHERE full_name LIKE $1 ORDER BY full_name`, [like])).rows as Array<{ id: string; full_name: string }>;

      // The grid: a name pasted from Word, and one typed with a plain space, which is kept as typed.
      const made = await create("ascend-participants", { fullName: `\u00a0Dolma\u00a0\u00a0Angmo \u202f${t}\u2007`, institutionKind: "na" });
      assert.equal(made.ok, true, JSON.stringify(made));
      const [dolma] = await named(`Dolma% ${t}`);
      assert.equal(dolma?.full_name, `Dolma Angmo ${t}`);
      assert.equal((await create("ascend-participants", { fullName: `Lobzang Tsering ${t}`, institutionKind: "na" })).ok, true);
      assert.deepEqual((await named(`Lobzang% ${t}`)).map((r) => r.full_name), [`Lobzang Tsering ${t}`]);
      // An edit stores it the same way.
      const edited = await update("ascend-participants", dolma!.id, { fullName: `Dolma\ufeffAngmo\t ${t}`, institutionKind: "na" });
      assert.equal(edited.ok, true, JSON.stringify(edited));
      assert.deepEqual((await named(`Dolma% ${t}`)).map((r) => r.full_name), [`Dolma Angmo ${t}`]);

      // A CSV: stored with plain spaces, so the same file again is reported as already there, not added twice.
      const file = ["fullName,phone,institutionKind", `Tsering\u202fDolkar\u00a0 ${t},9876500011,na`].join("\n");
      const first = await importCsv("ascend-participants", file);
      assert.equal(first.inserted, 1, JSON.stringify(first));
      assert.deepEqual((await named(`Tsering% ${t}`)).map((r) => r.full_name), [`Tsering Dolkar ${t}`]);
      const again = await importCsv("ascend-participants", file);
      assert.equal(again.inserted, 0, JSON.stringify(again));
      assert.deepEqual(again.errors.map((e) => e.row), [2], JSON.stringify(again.errors));
      assert.match(again.errors[0]!.message, /looks like a record already/);
      assert.equal((await named(`Tsering% ${t}`)).length, 1);
    } finally {
      await f.cleanup();
    }
  });
});

test("training observations are a read-only list: no role writes them, and the grid names the session and both people", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("as-obs");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const trainer = await f.user("member", "trainer");
      const observer = await f.user("member", "observer");
      f.defer(`DELETE FROM programme_staff WHERE user_id = ANY($1)`, [[trainer, observer]]);
      const session = await w.session(2);
      const trainerDuty = await w.duty(session, await w.staff(trainer, "trainer", { valid_from: day(-30) }), trainer, "trainer");
      const observerDuty = await w.duty(session, await w.staff(observer, "training_observer", { valid_from: day(-30) }), observer, "training_observer");
      const observation = await f.row("training_observations", { rtt_session_id: session, observer_session_staff_id: observerDuty, observed_session_staff_id: trainerDuty });
      const title = (await c.query(`SELECT title FROM rtt_sessions WHERE id = $1`, [session])).rows[0].title as string;

      // Nobody writes it: every write path sends the administrator away, the row stays.
      as(w.sadmin, "super_admin");
      const forbidden = (e: unknown) => String((e as { digest?: string }).digest).includes("/forbidden");
      const values = { rttSessionId: session, observerSessionStaffId: observerDuty, observedSessionStaffId: trainerDuty, status: "draft" };
      await assert.rejects(create("training-observations", values), forbidden);
      await assert.rejects(update("training-observations", observation, values), forbidden);
      const { deleteRowAction } = await gridActions();
      await assert.rejects(deleteRowAction(form({ entitySlug: "training-observations", rowId: observation })), forbidden);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM training_observations WHERE id = $1`, [observation])).rows[0].n, 1);
      await assert.rejects(csv().then((m) => m.importCsv("training-observations", "rttSessionId\nx")), forbidden);

      const { default: Grid } = await gridPage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const html = await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "training-observations" }), searchParams: Promise.resolve({}) })));
        const shown = text(html);
        assert.ok(shown.includes(msg(locale, "adminData.entities.training-observations.label")), `${locale}: the title`);
        assert.ok(shown.includes(msg(locale, "adminData.grid.readOnly")), `${locale}: read-only`);
        assert.ok(!shown.includes(msg(locale, "adminData.grid.addNew")), `${locale}: no add form`);
        assert.ok(!shown.includes(msg(locale, "adminData.client.importCsv.open")), `${locale}: no import`);
        assert.ok(shown.includes(`trainer ${t} · ${msg(locale, "adminData.references.staffRole.trainer")} · ${title}`), `${locale}: the observed, by person, duty and session`);
        assert.ok(shown.includes(`observer ${t} · ${msg(locale, "adminData.references.staffRole.training_observer")} · ${title}`), `${locale}: the observer`);
        assert.ok(shown.includes(msg(locale, "adminData.entities.training-observations.enum.status.draft")), `${locale}: the status`);
        assert.ok(!shown.includes(observation) && !shown.includes(trainerDuty), `${locale}: no ids`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("the ASCEND grids speak English, Hindi and Bhoti and name what they link to", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("as-ui");
    const f = fixture(c, t);
    try {
      const w = await places(f, t);
      as(w.admin, "programme_admin");
      assert.equal((await create("ascend-participants", { fullName: `Dolma ${t}`, institutionKind: "school", schoolId: w.school, designation: w.designation, preferredTrainingLanguage: "hi", phone: "9876543210" })).ok, true);
      const { default: Grid } = await gridPage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const grid = async (slug: string) => text(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: slug }), searchParams: Promise.resolve({}) }))));
        const p = await grid("ascend-participants");
        assert.ok(p.includes(msg(locale, "adminData.entities.ascend-participants.label")), `${locale}: the title`);
        assert.ok(p.includes(`Dolma ${t}`) && p.includes(`S ${t} (s${t.slice(-11)})`) && p.includes(`Principal ${t}`) && p.includes(`State ${t}`), `${locale}: the school, the designation as written and the State by name`);
        assert.ok(p.includes(msg(locale, "adminData.entities.ascend-participants.enum.institutionKind.school")), `${locale}: the kind`);
        for (const key of ["institutionKind", "designation"]) assert.ok(p.includes(msg(locale, `adminData.entities.ascend-participants.columns.${key}`)), `${locale}: column ${key}`);
        for (const key of ["roleJoinedYear", "preferredTrainingLanguage"]) assert.ok(p.includes(msg(locale, `adminData.entities.ascend-participants.fields.${key}`)), `${locale}: field ${key}`);
        assert.ok(p.includes(msg(locale, "adminData.entities.ascend-participants.enum.preferredTrainingLanguage.hi")), `${locale}: the language choice`);
        assert.ok(p.includes(msg(locale, "adminData.entities.ascend-participants.help.designation")), `${locale}: the designation is only a description`);
        assert.ok(p.includes(msg(locale, "adminData.client.importCsv.open")), `${locale}: a CSV import is offered`);
        if (locale !== "en") assert.ok(!p.includes(msg("en", "adminData.entities.ascend-participants.label")), `${locale}: English title`);

        const states = await grid("states");
        assert.ok(states.includes(msg(locale, "adminData.entities.states.label")) && states.includes(`State ${t}`), `${locale}: States`);
        const districts = await grid("districts");
        assert.ok(districts.includes(msg(locale, "adminData.entities.districts.columns.stateId")) && districts.includes(`State ${t}`), `${locale}: a district's State, by name`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});
