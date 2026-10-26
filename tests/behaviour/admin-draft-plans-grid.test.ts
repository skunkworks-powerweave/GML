// A teacher's unsent lesson plan is hers alone in the data tables too (spec
// 172 AP-M; area 1 M.2 and M.4, the admin grid part).
//
// ── THE DEFECT ───────────────────────────────────────────────────────────────
//
// The Repository and Teaching pages hide a plan in `draft` from everyone but
// its author, yet the course-outlines and outline-lessons grids listed, opened,
// edited, deleted and exported it and its lessons, a CSV could update it by id,
// and every picker and link cell named it. Now both entities declare a
// rowScope (the shared outlines, and their lessons), and the labels a secret:
// for the grid, its row actions and the CSV, the draft does not exist. Once
// she sends it, everything shows as before.
//
// Executed: the real grid page, its create/update/delete actions, the CSV
// import and the export route, signed in as a programme administrator,
// against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities, request } from "./_ui.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { needsDatabase, withClient, tag } from "./_harness.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

/** The grid page of `entity` with these query parameters, as HTML. */
async function grid(entity: string, searchParams: Record<string, string> = {}): Promise<string> {
  const { default: AdminGridPage } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
  return render(withAppRouter(await AdminGridPage({ params: Promise.resolve({ entity }), searchParams: Promise.resolve(searchParams) })));
}

/** The export route's CSV for `entity`. */
async function exported(entity: string): Promise<string> {
  const { GET } = await import("../../apps/web/src/app/api/admin/data/[entity]/export/route.ts");
  const res = await GET(new Request(`http://x/api/admin/data/${entity}/export`), { params: Promise.resolve({ entity }) });
  assert.equal(res.status, 200, `${entity} export answered ${res.status}`);
  return res.text();
}

function shows(out: string, shown: string[], hidden: string[], where: string): void {
  for (const s of shown) assert.ok(out.includes(s), `${where}: "${s}" should be shown`);
  for (const s of hidden) assert.ok(!out.includes(s), `${where}: "${s}" must not be shown`);
}

/**
 * Teacher A's draft plan PD (one lesson L, which her session S uses) and a
 * second, empty draft PE; a programme outline PO with two lessons and a spare
 * programme outline PX, for one subject.
 */
async function world(f: Fixture, T: string) {
  const code = T.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase();
  const district = await f.row("districts", { name: `District ${T}`, code: `D${code}` });
  const zone = await f.row("zones", { district_id: district, name: `Zone ${T}` });
  const school = await f.row("schools", { zone_id: zone, name: `School ${T}`, code: `S${code}`.slice(0, 16) });
  const admin = await f.user("programme_admin", "pa");
  const teacher = await f.row("teachers", { school_id: school, full_name: `Teacher ${T}` });
  const klass = await f.row("classes", { school_id: school, grade: 4, stage: "Primary" });
  const subject = await f.row("subjects", { name: `Subject ${T}`, code: `SB${code}`.slice(0, 16), grades_min: 1, grades_max: 10 });
  const names = {
    draft: `Draft plan ${T}`,
    empty: `Empty draft ${T}`,
    programme: `Programme outline ${T}`,
    spare: `Spare outline ${T}`,
    lesson: `Draft lesson ${T}`,
    programmeLesson: `Programme lesson ${T}`,
    spareLesson: `Spare lesson ${T}`,
  };
  const outline = (values: Record<string, unknown>) => f.row("course_outlines", { subject_id: subject, term: 1, ...values });
  const draft = await outline({ grade: 4, name: names.draft, owner_teacher_id: teacher, approval_status: "draft" });
  const empty = await outline({ grade: 5, name: names.empty, owner_teacher_id: teacher, approval_status: "draft" });
  const programme = await outline({ grade: 4, name: names.programme });
  const spare = await outline({ grade: 5, name: names.spare });
  // Lessons a CSV adds go before the outlines (defers run last-registered first).
  f.defer(`DELETE FROM outline_lessons WHERE outline_id = ANY($1::uuid[])`, [[draft, empty, programme, spare]]);
  const lesson = await f.row("outline_lessons", { outline_id: draft, sequence: 1, title: names.lesson });
  const programmeLesson = await f.row("outline_lessons", { outline_id: programme, sequence: 1, title: names.programmeLesson });
  const spareLesson = await f.row("outline_lessons", { outline_id: programme, sequence: 2, title: names.spareLesson });
  const session = await f.row("sessions", {
    school_id: school,
    class_id: klass,
    subject_id: subject,
    teacher_id: teacher,
    outline_lesson_id: lesson,
    scheduled_date: new Date().toISOString().slice(0, 10),
    topic: `Topic ${T}`,
  });
  return { admin, subject, draft, empty, programme, spare, lesson, programmeLesson, spareLesson, session, names };
}

type World = Awaited<ReturnType<typeof world>>;

/** A grid edit of an outline, posting every field as the form does. */
async function editOutline(w: World, id: string, name: string) {
  return (await actions()).updateRowAction(
    undefined,
    form({ entitySlug: "course-outlines", rowId: id, subjectId: w.subject, grade: "4", term: "1", name, sessionsCount: "0", status: "planned" }),
  );
}

/** What the pickers and link labels offer and name, for the viewer. */
async function references(w: World) {
  const { referenceLabels, referenceOptions } = await import("../../apps/web/src/admin/references.ts");
  const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
  const { db } = await import("@gml/db");
  const ctx = { gateOpen: async () => false };
  const outlines = (await referenceOptions(db as never, ADMIN_ENTITIES["outline-lessons"]!, ctx)).outlineId;
  const lessons = (await referenceOptions(db as never, ADMIN_ENTITIES.sessions!, ctx)).outlineLessonId;
  assert.ok(outlines && lessons, "both pickers are lists, not id boxes");
  const labels = await referenceLabels(db as never, ADMIN_ENTITIES.sessions!, [{ outlineLessonId: w.lesson }], ctx);
  return { outlines: outlines.map((o) => o.id), lessons: lessons.map((o) => o.id), lessonLabel: labels.outlineLessonId?.[w.lesson] };
}

test("an unsent plan and its lessons are not in the data grid, its CSV or its pickers; once sent they all are", { skip }, async () => {
  const { importCsv } = await csv();
  const { deleteRowAction, bulkDeleteAction } = await actions();
  await withClient(async (c) => {
    const T = tag("dpgrid");
    const f = fixture(c, T);
    try {
      const w = await world(f, T);
      const n = w.names;
      signIn({ id: w.admin, role: "programme_admin" });
      request.cookies = { "gml-device": "desktop" };
      const nameOf = async (id: string) => (await c.query(`SELECT name FROM course_outlines WHERE id = $1`, [id])).rows[0]?.name as string | undefined;
      const lessonThere = async (id: string) => (await c.query(`SELECT count(*)::int AS n FROM outline_lessons WHERE id = $1`, [id])).rows[0].n === 1;

      // The lists and the export.
      shows(text(await grid("course-outlines", { "filter[name]": T })), [n.programme, n.spare], [n.draft, n.empty], "course-outlines grid");
      shows(text(await grid("outline-lessons", { "filter[title]": T })), [n.programmeLesson, n.spareLesson], [n.lesson], "outline-lessons grid");
      shows(text(await grid("outline-lessons", { "filter[outlineId]": w.draft })), [], [n.lesson], "the draft's lessons by its id");
      shows(await exported("course-outlines"), [w.programme, n.programme], [w.draft, w.empty, n.draft, n.empty], "course-outlines export");
      shows(await exported("outline-lessons"), [w.programmeLesson, n.programmeLesson], [w.lesson, n.lesson], "outline-lessons export");

      // ?edit= opens nothing.
      const edit = await grid("course-outlines", { edit: w.draft });
      assert.ok(!edit.includes("data-row-panel"), "?edit=PD opened a panel");
      shows(edit, [], [n.draft], "?edit=PD");
      assert.ok(!(await grid("outline-lessons", { edit: w.lesson })).includes("data-row-panel"), "?edit=L opened a panel");

      // An update or delete by id finds no row; a bulk delete leaves it and deletes the rest.
      const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
      const gone = (loadMessages("en") as any).adminData.write.rowGone as string;
      assert.deepEqual(await editOutline(w, w.draft, `Renamed ${T}`), { ok: false, error: gone });
      const lessonEdit = await (await actions()).updateRowAction(
        undefined,
        form({ entitySlug: "outline-lessons", rowId: w.lesson, outlineId: w.draft, sequence: "1", title: `Renamed ${T}` }),
      );
      assert.deepEqual(lessonEdit, { ok: false, error: gone });
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: "course-outlines", rowId: w.empty }))), null);
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: "outline-lessons", rowId: w.lesson }))), null);
      assert.equal(await nameOf(w.empty), n.empty, "PE was deleted by id");
      assert.ok(await lessonThere(w.lesson), "L was deleted by id");
      assert.equal(await redirectOf(bulkDeleteAction(form({ entitySlug: "course-outlines", rowIds: [w.empty, w.spare] }))), null);
      assert.equal(await nameOf(w.empty), n.empty, "a bulk delete took PE");
      assert.equal(await nameOf(w.spare), undefined, "a bulk delete keeps deleting what it may");
      assert.equal(await redirectOf(bulkDeleteAction(form({ entitySlug: "outline-lessons", rowIds: [w.lesson, w.spareLesson] }))), null);
      assert.ok(await lessonThere(w.lesson), "a bulk delete took L");
      assert.ok(!(await lessonThere(w.spareLesson)), "a bulk delete keeps deleting what it may");

      // A CSV line with the draft's id is refused (a taken key), and a cell naming it names nothing.
      const byId = await importCsv("course-outlines", ["id,subjectId,grade,term,name", `${w.draft},${w.subject},6,1,Taken ${T}`].join("\n"));
      assert.equal(byId.inserted + byId.updated, 0, JSON.stringify(byId));
      assert.equal(byId.errors.length, 1, JSON.stringify(byId));
      assert.match(byId.errors[0]!.message, /^id: /, JSON.stringify(byId));
      assert.equal(await nameOf(w.draft), n.draft, "the CSV line changed PD");
      const byName = await importCsv("outline-lessons", ["outline,sequence,title", `${n.draft},2,Added ${T}`, `${n.programme},3,Added ${T}`].join("\n"));
      assert.equal(byName.inserted, 1, JSON.stringify(byName));
      assert.deepEqual(byName.errors.map((e) => e.row), [2], JSON.stringify(byName));
      assert.match(byName.errors[0]!.message, /^outlineId: no record is named/, JSON.stringify(byName));

      // The pickers, and a session's link to L: offered and named by nothing, so its id shows.
      const before = await references(w);
      assert.ok(before.outlines.includes(w.programme) && !before.outlines.includes(w.draft) && !before.outlines.includes(w.empty), "outline picker");
      assert.ok(before.lessons.includes(w.programmeLesson) && !before.lessons.includes(w.lesson), "lesson picker");
      assert.equal(before.lessonLabel, undefined, "the session's lesson is named");
      const sessionEdit = await grid("sessions", { edit: w.session });
      assert.ok(sessionEdit.includes('data-row-panel="edit"'), "the session opens for editing");
      shows(sessionEdit, [`${w.lesson} (current value)`], [n.lesson, n.draft], "the session's lesson in its edit form");

      // She sends both plans: everything shows again.
      await c.query(`UPDATE course_outlines SET approval_status = 'pending' WHERE id = ANY($1::uuid[])`, [[w.draft, w.empty]]);
      shows(text(await grid("course-outlines", { "filter[name]": T })), [n.programme, n.draft, n.empty], [], "course-outlines grid, sent");
      shows(text(await grid("outline-lessons", { "filter[title]": T })), [n.programmeLesson, n.lesson], [], "outline-lessons grid, sent");
      shows(await exported("course-outlines"), [w.draft, n.draft], [], "course-outlines export, sent");
      shows(await exported("outline-lessons"), [w.lesson, n.lesson], [], "outline-lessons export, sent");
      assert.ok((await grid("course-outlines", { edit: w.draft })).includes('data-row-panel="edit"'), "?edit=PD, sent");
      const after = await references(w);
      assert.ok(after.outlines.includes(w.draft) && after.lessons.includes(w.lesson), "the pickers, sent");
      assert.equal(after.lessonLabel, `#1 ${n.lesson}`, "the session's lesson, sent");
      shows(await grid("sessions", { edit: w.session }), [n.lesson], [`${w.lesson} (current value)`], "the session's edit form, sent");
      const renamed = await importCsv("course-outlines", ["id,name", `${w.draft},Renamed ${T}`].join("\n"));
      assert.equal(renamed.updated, 1, JSON.stringify(renamed));
      assert.equal((await editOutline(w, w.draft, n.draft)).ok, true, "a grid edit, sent");
      assert.equal(await nameOf(w.draft), n.draft);
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: "course-outlines", rowId: w.empty }))), null);
      assert.equal(await nameOf(w.empty), undefined, "a delete by id, sent");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
