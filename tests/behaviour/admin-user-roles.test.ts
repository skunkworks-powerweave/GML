// A field that links a login account says which roles it is for
// (AdminFieldMeta.userRoles), and the SERVER holds the link to that (spec 172
// SEC-3: AS-06, "never an administrator's login").
//
// ── THE GAP ──────────────────────────────────────────────────────────────────
//
// userRoles only narrowed the picker (admin/references.ts). The create and
// update actions and the CSV import took any user id that was posted, so a
// programme_admin could link her OWN login to an ASCEND participant profile --
// and then start, submit and approve her own assignment attempt.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - every entity that declares userRoles refuses, on the field, an account of
//     another role and a deleted account, in words, in the user's language;
//   - the grid's create and update and the CSV import all enforce it (a CSV
//     names a login by e-mail, which already looked only at the right roles, or
//     by id, which did not);
//   - judged only when the link is set or changed: a login that has since been
//     given another role does not block an unrelated edit.
//
// Executed: the registry as it is; the real create/update actions and CSV import
// as a signed-in administrator, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { request } from "./_ui.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { entityRowProblems } from "../../apps/web/src/admin/access.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
const create = async (slug: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: slug, ...values }))) as State;
const update = async (slug: string, rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: slug, rowId, ...values }))) as State;

const as = (id: string, role: string) => signIn({ id, role });
const MISSING = "00000000-0000-4000-8000-0000000000aa";
const bundle = (locale: "en" | "hi" | "bo") => loadMessages(locale) as any;

/** Every field of every entity that is for logins of some roles. */
const declared = () =>
  Object.values(ADMIN_ENTITIES).flatMap((entity) =>
    Object.entries(entity.fields ?? {}).flatMap(([field, meta]) =>
      meta.userRoles?.length ? [{ entity, field, roles: meta.userRoles }] : [],
    ),
  );

test("the four entities that name login roles are the ones this guards", () => {
  assert.deepEqual(
    declared().map((d) => `${d.entity.slug}.${d.field}`).sort(),
    ["ascend-participants.userId", "mentors.userId", "observation-cycles.observerId", "teachers.userId"],
    "a new entity that declares userRoles is covered by the tests below; add it here",
  );
});

test("every entity that declares userRoles refuses another role's account and a deleted one, and leaves a stored link alone", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ur-rule");
    const f = fixture(c, t);
    try {
      // The writer (entityRowProblems requires one): a super admin, the only one who links a login to a participant (spec 175, D2).
      const admin = await f.user("super_admin", "sa");
      const rowProblems = (entity: Parameters<typeof entityRowProblems>[0], row: Record<string, unknown>, before?: Record<string, unknown>) =>
        entityRowProblems(entity, row, before, undefined, undefined, admin);
      const deleted = new Map<string, string>();
      for (const { entity, field, roles } of declared()) {
        const where = `${entity.slug}.${field}`;
        assert.ok(!roles.includes("programme_admin"), `${where}: an administrator's login is never one of its roles`);
        const right = await f.user(roles[0]!, `${entity.slug}-ok`);
        const gone = await f.user(roles[0]!, `${entity.slug}-gone`);
        await c.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [gone]);
        deleted.set(where, gone);

        const wrong = await rowProblems(entity, { [field]: admin });
        assert.equal(wrong?.[field]?.key === "validation.accountRole" || wrong?.[field]?.key === "validation.activeObserver", true, `${where}: ${JSON.stringify(wrong)}`);
        const names = roles.map((r) => bundle("en").adminData.references.roleNoun[r]);
        if (wrong![field]!.key === "validation.accountRole") {
          assert.equal(wrong![field]!.values?.roles, new Intl.ListFormat("en", { type: "disjunction" }).format(names), where);
        }

        assert.equal((await rowProblems(entity, { [field]: right }))?.[field], undefined, `${where}: an account of its role is accepted`);
        assert.ok((await rowProblems(entity, { [field]: gone }))?.[field], `${where}: a deleted account is refused`);
        assert.equal((await rowProblems(entity, { [field]: null }))?.[field], undefined, `${where}: a blank link is the form's to judge`);
        // (An entity's own rule may still speak: a cycle's observer must be a live one.)
        assert.doesNotMatch(
          (await rowProblems(entity, { [field]: MISSING }))?.[field]?.key ?? "",
          /^validation\.account/,
          `${where}: an account that is not there is the foreign key's to report`,
        );

        // An update that leaves the link as stored is not blocked, whoever the account has become.
        assert.equal(
          (await rowProblems(entity, { [field]: admin }, { [field]: admin }))?.[field],
          undefined,
          `${where}: a stored link is left alone`,
        );
        // Changing it to another unfit account is refused again.
        assert.ok((await rowProblems(entity, { [field]: admin }, { [field]: right }))?.[field], `${where}: a changed link is judged`);
      }
    } finally {
      await f.cleanup();
    }
  });
});

test("the grid refuses an administrator's login on an ASCEND participant, on create and on edit, in each language", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ur-grid");
    const f = fixture(c, t);
    try {
      // Only a super admin links a login to a participant (spec 175, D2); ascend-super-admin-ways.test.ts has the refusals.
      const sadmin = await f.user("super_admin", "sa");
      const other = await f.user("programme_admin", "pa");
      const member = await f.user("member", "leader");
      const gone = await f.user("teacher", "gone");
      await c.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [gone]);
      f.defer(`DELETE FROM ascend_participants WHERE full_name LIKE $1`, [`% ${t}`]);
      const people = async () =>
        (await c.query(`SELECT full_name, user_id FROM ascend_participants WHERE full_name LIKE $1 ORDER BY full_name`, [`% ${t}`])).rows;
      as(sadmin, "super_admin");
      const base = { institutionKind: "na" };

      // Her own login (the review's path A), and another administrator's.
      for (const locale of ["en", "hi", "bo"] as const) {
        request.locale = locale;
        const mine = await create("ascend-participants", { ...base, fullName: `Own ${t}`, userId: sadmin });
        assert.equal(mine.ok, false, `${locale}: ${JSON.stringify(mine)}`);
        const nouns = ["member", "teacher"].map((r) => bundle(locale).adminData.references.roleNoun[r] as string);
        assert.ok(nouns.every((n) => mine.fieldErrors?.userId?.includes(n)), `${locale}: names the roles it is for: ${mine.fieldErrors?.userId}`);
        if (locale !== "en") assert.doesNotMatch(mine.fieldErrors?.userId ?? "", /must be an account/, `${locale}: English leaked`);
      }
      request.locale = "en";
      const theirs = await create("ascend-participants", { ...base, fullName: `Peer ${t}`, userId: other });
      assert.match(theirs.fieldErrors?.userId ?? "", /must be an account whose role is member or teacher/, JSON.stringify(theirs));
      const deletedAccount = await create("ascend-participants", { ...base, fullName: `Gone ${t}`, userId: gone });
      assert.match(deletedAccount.fieldErrors?.userId ?? "", /that account was deleted/, JSON.stringify(deletedAccount));
      assert.deepEqual(await people(), [], "nothing was written");

      // A member's login is the case it is for.
      const made = await create("ascend-participants", { ...base, fullName: `Leader ${t}`, userId: member });
      assert.equal(made.ok, true, JSON.stringify(made));
      const [row] = await people();
      assert.equal(row.user_id, member);
      const id = (await c.query(`SELECT id FROM ascend_participants WHERE full_name = $1`, [`Leader ${t}`])).rows[0].id as string;

      // Editing it to point at an administrator is refused (the review's path A, on edit) and nothing changes.
      const edit = { ...base, fullName: `Leader ${t}` };
      const swapped = await update("ascend-participants", id, { ...edit, userId: sadmin });
      assert.match(swapped.fieldErrors?.userId ?? "", /must be an account whose role is member or teacher/, JSON.stringify(swapped));
      assert.equal((await people())[0].user_id, member);

      // Her login later becomes an administrator's (the review's path B): her profile can still be corrected.
      await c.query(`UPDATE users SET role = 'programme_admin' WHERE id = $1`, [member]);
      const corrected = await update("ascend-participants", id, { ...edit, userId: member, hindiName: "नेता" });
      assert.equal(corrected.ok, true, JSON.stringify(corrected));
      assert.equal((await people())[0].user_id, member, "the stored link is kept");
    } finally {
      request.locale = "en";
      signIn(null);
      await f.cleanup();
    }
  });
});

test("a CSV that names a login by id is held to the same roles, and one that names it by e-mail already was", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("ur-csv");
    const f = fixture(c, t);
    try {
      const sadmin = await f.user("super_admin", "sa");
      const member = await f.user("member", "leader");
      const teacher = await f.user("teacher", "head");
      const email = async (id: string) => (await c.query(`SELECT email FROM users WHERE id = $1`, [id])).rows[0].email as string;
      f.defer(`DELETE FROM ascend_participants WHERE full_name LIKE $1`, [`% ${t}`]);
      as(sadmin, "super_admin");
      const file = [
        "fullName,institutionKind,userId",
        `Byid ${t},na,${sadmin}`,
        `Byname ${t},na,${await email(sadmin)}`,
        `Member ${t},na,${member}`,
        `Teacher ${t},na,${await email(teacher)}`,
      ].join("\n");
      const r = await importCsv("ascend-participants", file);
      assert.equal(r.inserted, 2, JSON.stringify(r));
      const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
      assert.deepEqual(Object.keys(byLine).sort(), ["2", "3"], JSON.stringify(r.errors));
      assert.match(byLine[2] ?? "", /^userId: must be an account whose role is member or teacher/, JSON.stringify(r.errors));
      assert.match(byLine[3] ?? "", /no record is named/, JSON.stringify(r.errors));
      assert.deepEqual(
        (await c.query(`SELECT full_name, user_id FROM ascend_participants WHERE full_name LIKE $1 ORDER BY full_name`, [`% ${t}`])).rows,
        [
          { full_name: `Member ${t}`, user_id: member },
          { full_name: `Teacher ${t}`, user_id: teacher },
        ],
      );
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("the other entities keep working: a mentor's login must be a mentor's, a teacher's a teacher's", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ur-oth");
    const f = fixture(c, t);
    try {
      const sadmin = await f.user("super_admin", "sa");
      const mentorLogin = await f.user("mentor", "m");
      const teacherLogin = await f.user("teacher", "tl");
      f.defer(`DELETE FROM mentors WHERE name LIKE $1`, [`% ${t}`]);
      as(sadmin, "super_admin");
      const wrong = await create("mentors", { name: `Wrong ${t}`, active: "true", userId: teacherLogin });
      assert.match(wrong.fieldErrors?.userId ?? "", /must be an account whose role is mentor/, JSON.stringify(wrong));
      const right = await create("mentors", { name: `Right ${t}`, active: "true", userId: mentorLogin });
      assert.equal(right.ok, true, JSON.stringify(right));
      const none = await create("mentors", { name: `None ${t}`, active: "true" });
      assert.equal(none.ok, true, JSON.stringify(none));
      assert.deepEqual(
        (await c.query(`SELECT name, user_id FROM mentors WHERE name LIKE $1 ORDER BY name`, [`% ${t}`])).rows,
        [
          { name: `None ${t}`, user_id: null },
          { name: `Right ${t}`, user_id: mentorLogin },
        ],
      );
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
