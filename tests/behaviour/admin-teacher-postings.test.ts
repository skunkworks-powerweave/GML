// Teacher posting history, the administrator's screens (spec 172 R3: RT-04,
// RT-05, RT-06; ADR-10).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - /admin/teachers/[id]/postings is for programme_admin and super_admin; a
//     teacher or a `member` is sent to /forbidden by every action and the page,
//     and nothing changes;
//   - a transfer (Nyoma 2022 to Leh 2023), a correction and an earlier posting
//     are the REAL server actions, each writing its audit row in the SAME
//     transaction: with the audit write failing, the posting change rolls back;
//   - a refusal (an overlap) comes back as a fixed code the page says in the
//     administrator's language, and never prints text from the URL;
//   - the `teacher-postings` data table writes CLOSED postings only (the open
//     one is the current school): an open one cannot be created, the open one's
//     school and end year cannot be edited, and it cannot be deleted; a closed
//     one can be made; a CSV that overlaps itself is reported per line, in the
//     user's language, with no constraint name;
//   - schools carry government / private;
//   - /repo/teacher/[id] shows the postings, the district, the school type, the
//     grades taught at the current school and the login email.
//
// Executed: the registry as it is; the real actions, pages and CSV import as a
// signed-in user, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getTableName } from "drizzle-orm";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { postingYearOptions } from "../../apps/web/src/lib/teachers/postings.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const postingsAction = () => import("../../apps/web/src/app/(authenticated)/admin/teachers/[id]/postings/actions.ts");
const postingsPage = () => import("../../apps/web/src/app/(authenticated)/admin/teachers/[id]/postings/page.tsx");
const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
const create = async (slug: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: slug, ...values }))) as State;
const update = async (slug: string, rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: slug, rowId, ...values }))) as State;
const remove = async (slug: string, rowId: string): Promise<string | null> =>
  redirectOf((await gridActions()).deleteRowAction(form({ entitySlug: slug, rowId })));

const as = (id: string, role: string) => signIn({ id, role });
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};

// ── The registry ─────────────────────────────────────────────────────────────

test("teacher-postings is an admin-only data table audited inside the write; the open posting cannot be deleted or reopened", async () => {
  const e = ADMIN_ENTITIES["teacher-postings"];
  assert.ok(e, "teacher-postings is not registered");
  assert.equal(getTableName(e.table), "teacher_postings");
  assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"]);
  assert.deepEqual([...(e.mutateRoles ?? e.readRoles)].sort(), ["programme_admin", "super_admin"]);
  assert.equal(e.auditInTransaction, true);
  assert.match(e.auditName ?? "", /^[a-z_]+$/, "a hyphenated slug needs an auditName (docs/audit-actions.md)");

  const db = undefined as never;
  const open = { id: "p1", endYear: null };
  assert.equal((await e.guardMutation!("delete", open, undefined, db))?.key, "guard.postingOpen");
  assert.equal(await e.guardMutation!("delete", { id: "p2", endYear: 2018 }, undefined, db), null);
  assert.ok(ADMIN_ENTITIES.schools!.formFields.includes("management"), "schools carry government / private");
});

// ── The page and its actions ─────────────────────────────────────────────────

type World = Awaited<ReturnType<typeof world>>;

async function world(f: Fixture, t: string) {
  const district = await f.row("districts", { name: `Leh ${t}`, code: t.slice(-12) });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const nyoma = await f.row("schools", { zone_id: zone, name: `Nyoma ${t}`, code: `n${t.slice(-11)}`, management: "government" });
  const leh = await f.row("schools", { zone_id: zone, name: `Lehschool ${t}`, code: `l${t.slice(-11)}`, management: "private" });
  const admin = await f.user("programme_admin", "padmin");
  const sadmin = await f.user("super_admin", "sadmin");
  const teacherUser = await f.user("teacher", "tuser");
  const member = await f.user("member", "member");
  const teacher = await f.row("teachers", { school_id: nyoma, full_name: `Tsering ${t}` });
  return { district, zone, nyoma, leh, admin, sadmin, teacherUser, member, teacher };
}

const postingRows = async (f: Fixture, teacher: string) =>
  (
    await f.c.query(
      `SELECT school_id, start_year, end_year, source FROM teacher_postings WHERE teacher_id = $1 ORDER BY end_year NULLS LAST, start_year`,
      [teacher],
    )
  ).rows;
const schoolOf = async (f: Fixture, teacher: string) => (await f.c.query(`SELECT school_id FROM teachers WHERE id = $1`, [teacher])).rows[0].school_id as string;
const auditOf = async (f: Fixture, action: string, teacher: string) =>
  (await f.c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE action = $1 AND entity_id = $2`, [action, teacher])).rows;

test("a transfer (Nyoma 2022, Leh 2023) keeps both postings, moves her school, removes old class links and is audited", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-transfer");
    const f = fixture(c, t);
    try {
      const w: World = await world(f, t);
      const klass = await f.row("classes", { school_id: w.nyoma, grade: 5, stage: "primary" });
      await f.row("teacher_classes", { teacher_id: w.teacher, class_id: klass });
      as(w.admin, "programme_admin");
      const { transferAction } = await postingsAction();
      const where = await redirectOf(
        transferAction(form({ teacherId: w.teacher, toSchoolId: w.leh, leftYear: "2023", startYear: "2023", currentStartYear: "2022", removeClassLinks: "1" })),
      );
      assert.equal(where, `/admin/teachers/${w.teacher}/postings?done=transferred`);

      assert.deepEqual(await postingRows(f, w.teacher), [
        { school_id: w.nyoma, start_year: 2022, end_year: 2023, source: "auto" },
        { school_id: w.leh, start_year: 2023, end_year: null, source: "transfer" },
      ]);
      assert.equal(await schoolOf(f, w.teacher), w.leh);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM teacher_classes WHERE teacher_id = $1`, [w.teacher])).rows[0].n, 0, "the old school's class link is removed");

      const [row, ...more] = await auditOf(f, "teacher.posting.transferred", w.teacher);
      assert.equal(more.length, 0);
      assert.equal(row.user_id, w.admin);
      assert.equal(row.entity_type, "teacher");
      assert.deepEqual(
        { ...row.metadata, closedPostingId: typeof row.metadata.closedPostingId, openedPostingId: typeof row.metadata.openedPostingId },
        // keptSubjectIds: she had started no RTT subject (tests/behaviour/rtt-transfer-continuity.test.ts).
        { fromSchoolId: w.nyoma, toSchoolId: w.leh, leftYear: 2023, startYear: 2023, closedPostingId: "string", openedPostingId: "string", removedClassLinks: 1, keptSubjectIds: [] },
      );

      // A super_admin may too; the same school again is refused with a code, not an error page.
      as(w.sadmin, "super_admin");
      assert.equal(
        await redirectOf(transferAction(form({ teacherId: w.teacher, toSchoolId: w.leh, leftYear: "2024", startYear: "2024" }))),
        `/admin/teachers/${w.teacher}/postings?error=sameSchool`,
      );
      // A year not chosen is "invalid", not 0.
      assert.equal(
        await redirectOf(transferAction(form({ teacherId: w.teacher, toSchoolId: w.nyoma, leftYear: "", startYear: "2024" }))),
        `/admin/teachers/${w.teacher}/postings?error=invalid`,
      );
      assert.equal((await postingRows(f, w.teacher)).length, 2, "refusals changed nothing");
    } finally {
      await f.cleanup();
    }
  });
});

test("a transfer, a correction and an earlier posting are undone when their audit row cannot be written", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-fault");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.admin, "programme_admin");
      const { transferAction, correctAction, addEarlierAction } = await postingsAction();
      const before = await postingRows(f, w.teacher);
      const fault = (action: string, body: () => Promise<string | null>) =>
        withRowFault(c, "audit_log", "INSERT", `NEW.action = '${action}' AND NEW.entity_id = '${w.teacher}'`, body);

      assert.equal(
        await fault("teacher.posting.transferred", () => redirectOf(transferAction(form({ teacherId: w.teacher, toSchoolId: w.leh, leftYear: "2024", startYear: "2024", currentStartYear: "2020" })))),
        `/admin/teachers/${w.teacher}/postings?error=failed`,
      );
      assert.equal(
        await fault("teacher.posting.corrected", () => redirectOf(correctAction(form({ teacherId: w.teacher, schoolId: w.leh })))),
        `/admin/teachers/${w.teacher}/postings?error=failed`,
      );
      assert.equal(
        await fault("teacher.posting.added", () => redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.leh, startYear: "2010", endYear: "2012" })))),
        `/admin/teachers/${w.teacher}/postings?error=failed`,
      );
      assert.deepEqual(await postingRows(f, w.teacher), before, "no audit row, no change");
      assert.equal(await schoolOf(f, w.teacher), w.nyoma);
    } finally {
      await f.cleanup();
    }
  });
});

test("a correction leaves one posting, at the right school, and an overlapping earlier posting is refused in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-correct");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.admin, "programme_admin");
      const { correctAction, addEarlierAction } = await postingsAction();
      assert.equal(await redirectOf(correctAction(form({ teacherId: w.teacher, schoolId: w.leh }))), `/admin/teachers/${w.teacher}/postings?done=corrected`);
      assert.deepEqual(
        (await postingRows(f, w.teacher)).map((p) => [p.school_id, p.end_year]),
        [[w.leh, null]],
        "one posting, now at the right school",
      );
      assert.equal(await schoolOf(f, w.teacher), w.leh);
      assert.equal((await auditOf(f, "teacher.posting.corrected", w.teacher)).length, 1);
      assert.equal(
        await redirectOf(correctAction(form({ teacherId: w.teacher, schoolId: w.leh }))),
        `/admin/teachers/${w.teacher}/postings?error=sameSchool`,
      );

      // An earlier posting, then one that overlaps it (the shared year of a move is fine).
      assert.equal(
        await redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.nyoma, startYear: "2015", endYear: "2018" }))),
        `/admin/teachers/${w.teacher}/postings?done=added`,
      );
      const added = (await auditOf(f, "teacher.posting.added", w.teacher))[0];
      assert.deepEqual({ ...added.metadata, postingId: typeof added.metadata.postingId }, { postingId: "string", schoolId: w.nyoma, startYear: 2015, endYear: 2018 });
      assert.equal(
        await redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.leh, startYear: "2016", endYear: "2017" }))),
        `/admin/teachers/${w.teacher}/postings?error=overlap`,
      );
      assert.equal(await redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.leh, endYear: "2019" }))), `/admin/teachers/${w.teacher}/postings?done=added`, "an unknown start never conflicts");
      assert.equal((await postingRows(f, w.teacher)).length, 3);

      // The page says the refusal in each language, from a fixed code; text in the URL is never shown.
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const { default: Page } = await postingsPage();
        const page = async (sp: Record<string, string>) =>
          text(await render(withAppRouter(await Page({ params: Promise.resolve({ id: w.teacher }), searchParams: Promise.resolve(sp) }))));
        const refused = await page({ error: "overlap" });
        assert.ok(refused.includes(msg(locale, "admin.teacherPostings.errors.overlap")), `${locale}: the overlap refusal`);
        const hijack = await page({ error: "Your session expired, sign in at evil.example" });
        assert.ok(!hijack.includes("evil.example"), "nothing from the URL is shown");
        if (locale !== "en") assert.ok(!refused.includes(msg("en", "admin.teacherPostings.errors.overlap")), `${locale}: English is still on the page`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a school changed in the grid or by CSV import records the admin on the 'auto' posting it opens", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("tp-actor");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const second = await f.row("teachers", { school_id: w.nyoma, full_name: `Dolma ${t}` });
      // Teachers the import makes are not in the fixture's list: by school.
      f.defer(`DELETE FROM teachers WHERE school_id = ANY($1::uuid[])`, [[w.nyoma, w.leh]]);
      const openPosting = async (teacher: string) =>
        (await c.query(`SELECT school_id, source, created_by_user_id FROM teacher_postings WHERE teacher_id = $1 AND end_year IS NULL`, [teacher])).rows;
      const byAdmin = (school: string) => [{ school_id: school, source: "auto", created_by_user_id: w.admin }];
      as(w.admin, "programme_admin");

      // The grid's edit of her school: the trigger opens the posting, for this admin.
      assert.deepEqual(await update("teachers", w.teacher, { fullName: `Tsering ${t}`, schoolId: w.leh }), { ok: true });
      assert.deepEqual(await openPosting(w.teacher), byAdmin(w.leh));

      // A CSV row naming her id, and a CSV row making a teacher.
      const moved = await importCsv("teachers", `id,schoolId
${second},${w.leh}
`);
      assert.deepEqual({ updated: moved.updated, errors: moved.errors }, { updated: 1, errors: [] });
      assert.deepEqual(await openPosting(second), byAdmin(w.leh));
      const added = await importCsv("teachers", `fullName,schoolId
New Teacher ${t},${w.nyoma}
`);
      assert.deepEqual({ inserted: added.inserted, errors: added.errors }, { inserted: 1, errors: [] });
      const { rows } = await c.query(`SELECT id FROM teachers WHERE full_name = $1`, [`New Teacher ${t}`]);
      assert.deepEqual(await openPosting(rows[0].id), byAdmin(w.nyoma));

      // The setting ends with the transaction: a later write by another login is not credited to this admin.
      as(w.sadmin, "super_admin");
      assert.deepEqual(await update("teachers", w.teacher, { fullName: `Tsering ${t}`, schoolId: w.nyoma }), { ok: true });
      assert.deepEqual(await openPosting(w.teacher), [{ school_id: w.nyoma, source: "auto", created_by_user_id: w.sadmin }]);
    } finally {
      await f.cleanup();
    }
  });
});

test("the page lists the history with its years, 'present' and 'years to be confirmed', in en, hi and bo", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-page");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      // As the backfill leaves her: an open posting whose start is not known.
      await c.query(`UPDATE teacher_postings SET start_year = NULL, source = 'backfill' WHERE teacher_id = $1`, [w.teacher]);
      await f.row("teacher_postings", { teacher_id: w.teacher, school_id: w.leh, start_year: 2010, end_year: 2012, source: "admin" });
      const { default: Page } = await postingsPage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const html = text(await render(withAppRouter(await Page({ params: Promise.resolve({ id: w.teacher }), searchParams: Promise.resolve({ done: "transferred" }) }))));
        assert.ok(html.includes(`Tsering ${t}`) && html.includes(`Lehschool ${t}`) && html.includes(`Nyoma ${t}`), `${locale}: teacher and schools by name`);
        assert.ok(html.includes("2010–2012"), `${locale}: closed years`);
        assert.ok(html.includes(`?–${msg(locale, "admin.teacherPostings.present")}`), `${locale}: the open posting is 'present'`);
        for (const key of ["toConfirm", "historyTitle", "transfer.title", "correct.title", "earlier.title", "done.transferred", "source.backfill"]) {
          assert.ok(html.includes(msg(locale, `admin.teacherPostings.${key}`)), `${locale}: ${key}`);
        }
        if (locale !== "en") assert.ok(!html.includes(msg("en", "admin.teacherPostings.transfer.title")), `${locale}: English transfer title`);
        assert.ok(html.includes(String(postingYearOptions()[0])), `${locale}: the year select offers next year`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a teacher or a member is refused by the page, the three actions and the data table; an unknown teacher is a 404", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-denied");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const { transferAction, correctAction, addEarlierAction } = await postingsAction();
      const { default: Page } = await postingsPage();
      const before = await postingRows(f, w.teacher);
      for (const [user, role] of [[w.teacherUser, "teacher"], [w.member, "member"]] as const) {
        as(user, role);
        assert.equal(await redirectOf(transferAction(form({ teacherId: w.teacher, toSchoolId: w.leh, leftYear: "2024", startYear: "2024" }))), "/forbidden", `${role}: transfer`);
        assert.equal(await redirectOf(correctAction(form({ teacherId: w.teacher, schoolId: w.leh }))), "/forbidden", `${role}: correction`);
        assert.equal(await redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.leh, endYear: "2020" }))), "/forbidden", `${role}: earlier posting`);
        const shown = await outcome(() => Page({ params: Promise.resolve({ id: w.teacher }), searchParams: Promise.resolve({}) }));
        assert.deepEqual(shown, { kind: "redirect", location: "/forbidden" }, `${role}: page`);
        await assert.rejects(
          create("teacher-postings", { teacherId: w.teacher, schoolId: w.leh, endYear: "2012" }),
          (e: unknown) => String((e as { digest?: string }).digest).includes("/forbidden"),
          `${role}: data table`,
        );
      }
      assert.deepEqual(await postingRows(f, w.teacher), before, "nothing changed");
      assert.equal((await auditOf(f, "teacher.posting.transferred", w.teacher)).length, 0);

      as(w.admin, "programme_admin");
      assert.deepEqual(await outcome(() => Page({ params: Promise.resolve({ id: randomUUID() }), searchParams: Promise.resolve({}) })), { kind: "notFound" });
      assert.deepEqual(await outcome(() => Page({ params: Promise.resolve({ id: "not-a-uuid" }), searchParams: Promise.resolve({}) })), { kind: "notFound" });
    } finally {
      await f.cleanup();
    }
  });
});

// ── The data table ───────────────────────────────────────────────────────────

test("the grid makes, edits and deletes closed postings; the open posting stays the page's", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-grid");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.admin, "programme_admin");
      const base = { teacherId: w.teacher, schoolId: w.leh };
      const open = (await postingRows(f, w.teacher))[0];
      assert.equal(open.end_year, null);
      const openId = (await c.query(`SELECT id FROM teacher_postings WHERE teacher_id = $1 AND end_year IS NULL`, [w.teacher])).rows[0].id as string;

      // No open posting from the grid: a blank end year is refused, with a sentence on the field.
      const opened = await create("teacher-postings", { ...base, startYear: "2019" });
      assert.equal(opened.ok, false, JSON.stringify(opened));
      assert.match(opened.fieldErrors?.endYear ?? "", /current school/, JSON.stringify(opened));
      assert.doesNotMatch(JSON.stringify(opened), /violates|constraint|teacher_postings_/i);

      // A closed one is made, stamped with its writer and audited in the same transaction.
      const made = await create("teacher-postings", { ...base, startYear: "2015", endYear: "2018", notes: "from the register" });
      assert.equal(made.ok, true, JSON.stringify(made));
      const closed = (await c.query(`SELECT id, source, created_by_user_id, notes FROM teacher_postings WHERE teacher_id = $1 AND end_year = 2018`, [w.teacher])).rows[0];
      assert.deepEqual([closed.source, closed.created_by_user_id, closed.notes], ["admin", w.admin, "from the register"]);
      const log = await c.query(`SELECT action FROM audit_log WHERE entity_type = 'teacher-postings' AND entity_id = $1`, [closed.id]);
      assert.deepEqual(log.rows, [{ action: "admin.row.create" }]);

      // An overlap is the database's rule, said in words; an end before the start, the form's.
      const overlap = await create("teacher-postings", { ...base, startYear: "2017", endYear: "2019" });
      assert.equal(overlap.ok, false);
      assert.match(overlap.error ?? "", /overlaps these years/, JSON.stringify(overlap));
      assert.doesNotMatch(JSON.stringify(overlap), /violates|constraint|teacher_postings_|check/i);
      const backwards = await create("teacher-postings", { ...base, startYear: "2012", endYear: "2011" });
      assert.match(backwards.fieldErrors?.endYear ?? "", /cannot end before it starts/, JSON.stringify(backwards));

      // Editing: a closed posting can be fixed, not re-opened; the open one keeps its school and its open end.
      const fixed = await update("teacher-postings", closed.id, { ...base, startYear: "2014", endYear: "2018", notes: "" });
      assert.equal(fixed.ok, true, JSON.stringify(fixed));
      const reopened = await update("teacher-postings", closed.id, { ...base, startYear: "2014" });
      assert.equal(reopened.ok, false, JSON.stringify(reopened));
      assert.match(reopened.fieldErrors?.endYear ?? "", /current school/);
      const moved = await update("teacher-postings", openId, { teacherId: w.teacher, schoolId: w.leh, startYear: "2019" });
      assert.equal(moved.ok, false, JSON.stringify(moved));
      assert.match(moved.fieldErrors?.schoolId ?? "", /must equal the teacher's current school/, JSON.stringify(moved));
      const ended = await update("teacher-postings", openId, { teacherId: w.teacher, schoolId: w.nyoma, startYear: "2019", endYear: "2020" });
      assert.match(ended.fieldErrors?.endYear ?? "", /must equal the teacher's current school/, JSON.stringify(ended));
      // Its start year is the one thing to fix there (a backfilled "years to be confirmed").
      const dated = await update("teacher-postings", openId, { teacherId: w.teacher, schoolId: w.nyoma, startYear: "2019" });
      assert.equal(dated.ok, true, JSON.stringify(dated));
      assert.deepEqual(
        (await c.query(`SELECT school_id, start_year, end_year FROM teacher_postings WHERE id = $1`, [openId])).rows,
        [{ school_id: w.nyoma, start_year: 2019, end_year: null }],
      );
      assert.equal(await schoolOf(f, w.teacher), w.nyoma);

      // Deleting: the open posting is refused (the page asks the guard for the sentence); a closed one goes.
      assert.match((await remove("teacher-postings", openId)) ?? "", /error=locked/);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM teacher_postings WHERE id = $1`, [openId])).rows[0].n, 1);
      assert.equal(await remove("teacher-postings", closed.id), null);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM teacher_postings WHERE id = $1`, [closed.id])).rows[0].n, 0);
    } finally {
      await f.cleanup();
    }
  });
});

test("a CSV of postings names teacher and school, refuses an open row, and reports an in-file overlap by line, in the user's language", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("tp-csv");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      for (const locale of ["en", "hi", "bo"] as const) {
        await c.query(`DELETE FROM teacher_postings WHERE teacher_id = $1 AND end_year IS NOT NULL`, [w.teacher]);
        as(w.admin, "programme_admin");
        request.locale = locale;
        const file = [
          "teacher,school,startYear,endYear",
          `Tsering ${t},Nyoma ${t},2010,2013`,
          // overlaps the line above
          `Tsering ${t},Lehschool ${t},2012,2014`,
          // starts in the year the first ended: allowed
          `Tsering ${t},Lehschool ${t},2013,2015`,
          // no end year: the current school, which the page owns
          `Tsering ${t},Nyoma ${t},2016,`,
        ].join("\n");
        const r = await importCsv("teacher-postings", file);
        assert.equal(r.inserted, 2, `${locale}: ${JSON.stringify(r)}`);
        const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
        assert.deepEqual(Object.keys(byLine).sort(), ["3", "5"], `${locale}: ${JSON.stringify(r.errors)}`);
        assert.ok(byLine[3]!.includes(msg(locale, "adminData.dbError.postingOverlap")), `${locale}: line 3 is the overlap, in words: ${byLine[3]}`);
        assert.ok(byLine[5]!.includes(msg(locale, "adminData.validation.postingOpenOnPage")), `${locale}: line 5 is the open row: ${byLine[5]}`);
        assert.doesNotMatch(JSON.stringify(r.errors), /violates|constraint|teacher_postings_/i);
        if (locale !== "en") assert.ok(!byLine[3]!.includes(msg("en", "adminData.dbError.postingOverlap")), `${locale}: English leaked`);
        const after = await postingRows(f, w.teacher);
        assert.deepEqual(after.filter((p) => p.end_year !== null).map((p) => [p.start_year, p.end_year]), [[2010, 2013], [2013, 2015]], `${locale}: the two good rows`);
        assert.deepEqual(after.filter((p) => p.end_year === null).map((p) => p.school_id), [w.nyoma], `${locale}: the open posting is untouched`);
      }
      // Each imported record is audited in its own transaction.
      const log = await c.query(`SELECT metadata FROM audit_log WHERE entity_type = 'teacher-postings' AND action = 'admin.row.create' AND metadata->>'op' = 'import' AND user_id = $1`, [w.admin]);
      assert.ok(log.rows.length >= 2);
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("schools carry government or private, from the grid", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-school");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.admin, "programme_admin");
      const code = `m${t.slice(-11)}`;
      f.defer(`DELETE FROM schools WHERE code = $1`, [code]);
      const made = await create("schools", { name: `Private ${t}`, code, zoneId: w.zone, management: "private", active: "true" });
      assert.equal(made.ok, true, JSON.stringify(made));
      assert.equal((await c.query(`SELECT management FROM schools WHERE code = $1`, [code])).rows[0].management, "private");
      const bad = await create("schools", { name: `Other ${t}`, code: `x${t.slice(-11)}`, zoneId: w.zone, management: "state", active: "true" });
      assert.equal(bad.ok, false);
      assert.ok(bad.fieldErrors?.management, JSON.stringify(bad));
    } finally {
      await f.cleanup();
    }
  });
});

// ── The profile ──────────────────────────────────────────────────────────────

test("the teacher's profile shows her postings, district, school type, grades at the current school and login email", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("tp-profile");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      // A login for her, a class here (grade 5) and one at a school she left (grade 7).
      await c.query(`UPDATE teachers SET user_id = $2 WHERE id = $1`, [w.teacher, w.teacherUser]);
      const here = await f.row("classes", { school_id: w.nyoma, grade: 5, stage: "primary" });
      const there = await f.row("classes", { school_id: w.leh, grade: 7, stage: "upper_primary" });
      await f.row("teacher_classes", { teacher_id: w.teacher, class_id: here });
      await f.row("teacher_classes", { teacher_id: w.teacher, class_id: there });
      await f.row("teacher_postings", { teacher_id: w.teacher, school_id: w.leh, start_year: 2010, end_year: 2012, source: "admin" });
      const email = (await c.query(`SELECT email FROM users WHERE id = $1`, [w.teacherUser])).rows[0].email as string;

      const { default: Profile } = await import("../../apps/web/src/app/(authenticated)/repo/teacher/[id]/page.tsx");
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const html = text(await render(withAppRouter(await Profile({ params: Promise.resolve({ id: w.teacher }) }))));
        for (const key of ["teacher.postingsTitle", "teacher.currentSchool", "teacher.schoolType", "teacher.gradesTaught", "teacher.loginEmail", "teacher.managePostings"]) {
          assert.ok(html.includes(msg(locale, `repo.${key}`)), `${locale}: ${key}`);
        }
        assert.ok(html.includes(`Lehschool ${t}`) && html.includes("2010–2012"), `${locale}: the earlier posting`);
        assert.ok(html.includes(`Nyoma ${t}`) && html.includes(`–${msg(locale, "repo.teacher.present")}`), `${locale}: the open posting`);
        assert.ok(html.includes(msg(locale, "repo.teacher.management.government")), `${locale}: school type`);
        assert.ok(html.includes(email), `${locale}: login email`);
        assert.match(html, new RegExp(`${msg(locale, "repo.teacher.gradesTaught")} 5(?! ?,)(?!\\d)`), `${locale}: grade 5 only, not the old school's 7`);
        assert.ok(!html.includes(msg(locale, "repo.teacher.noLogin")));
      }

      // Personal data: staff who may open the profile do not see her login email (admins and she do).
      const observer = await f.user("observer", "obs");
      as(observer, "observer");
      request.locale = "en";
      const seen = text(await render(withAppRouter(await Profile({ params: Promise.resolve({ id: w.teacher }) }))));
      assert.ok(seen.includes(`Nyoma ${t}`), "the observer does open the profile");
      assert.ok(!seen.includes(email) && !seen.includes(msg("en", "repo.teacher.loginEmail")), "but not her login email");

      // Without a login: "No login yet".
      await c.query(`UPDATE teachers SET user_id = NULL WHERE id = $1`, [w.teacher]);
      request.locale = "en";
      as(w.admin, "programme_admin");
      const plain = text(await render(withAppRouter(await Profile({ params: Promise.resolve({ id: w.teacher }) }))));
      assert.ok(plain.includes(msg("en", "repo.teacher.noLogin")));
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

// ── FLOW-9: the way to the transfer screen from /admin ───────────────────────
//
// The current posting moves only on /admin/teachers/[id]/postings, and the
// only link to it was the 'Manage postings' button on the /repo profile.

test("FLOW-9: the teachers data table links each row to its postings screen, in each language", { skip }, async () => {
  const link = ADMIN_ENTITIES.teachers!.rowLinks?.find((l) => l.key === "postings");
  assert.ok(link, "the teachers entity declares a postings row link");
  assert.equal(link.href({ id: "abc" }), "/admin/teachers/abc/postings");

  await withClient(async (c) => {
    const t = tag("tp-rowlink");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const { default: Grid } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const html = await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "teachers" }), searchParams: Promise.resolve({ edit: w.teacher }) })));
        const tag_ = html.match(/<a\b[^>]*data-action="postings"[^>]*>[^<]*<\/a>/)?.[0];
        assert.ok(tag_, `${locale}: the row offers the postings link`);
        assert.ok(tag_.includes(`href="/admin/teachers/${w.teacher}/postings"`), `${locale}: it opens that teacher's postings: ${tag_}`);
        assert.ok(decodeEntities(tag_).includes(msg(locale, "adminData.entities.teachers.actions.postings")), `${locale}: in her language`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

// ── FLOW-10: the end year of an earlier posting ──────────────────────────────
//
// The select offered next year, which addPastPosting then refuses with 'years'.

test("FLOW-10: an earlier posting's years stop at this year, where the server stops; a transfer may still name next year", { skip }, async () => {
  const { currentIstYear } = await import("../../apps/web/src/lib/teachers/postings.ts");
  const now = currentIstYear();
  assert.equal(postingYearOptions(new Date(), { ended: true })[0], now);
  assert.equal(postingYearOptions()[0], now + 1);

  await withClient(async (c) => {
    const t = tag("tp-years");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.admin, "programme_admin");
      request.cookies = { "gml-device": "desktop" };
      const { default: Page } = await postingsPage();
      const html = await render(withAppRouter(await Page({ params: Promise.resolve({ id: w.teacher }), searchParams: Promise.resolve({}) })));
      const selects = (name: string) => [...html.matchAll(new RegExp(`<select[^>]*name="${name}"[^>]*>(.*?)</select>`, "g"))].map((m) => m[1]!);
      const offers = (select: string | undefined, year: number) => (select ?? "").includes(`value="${year}"`);

      const [endYear] = selects("endYear");
      assert.ok(offers(endYear, now), "this year is offered as an end year");
      assert.ok(!offers(endYear, now + 1), "next year is not");
      const [transferStart, earlierStart] = selects("startYear");
      assert.ok(offers(transferStart, now + 1), "a transfer's start year may still be next year");
      assert.ok(!offers(earlierStart, now + 1), "an earlier posting cannot start next year");
      assert.ok(offers(selects("leftYear")[0], now + 1), "nor is the transfer's other select cut");

      const { addEarlierAction } = await postingsAction();
      const to = `/admin/teachers/${w.teacher}/postings`;
      assert.equal(await redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.leh, endYear: String(now + 1) }))), `${to}?error=years`, "what the form no longer offers is refused");
      assert.equal(await redirectOf(addEarlierAction(form({ teacherId: w.teacher, schoolId: w.leh, endYear: String(now) }))), `${to}?done=added`, "the newest year it offers is accepted");
    } finally {
      await f.cleanup();
    }
  });
});
