// Who reaches the ASCEND workbook, and how (spec 174; plan E3 to E6), against the
// real database: the refusal table over every function, the video, trainers, the
// states of E3 and the version a person stays on. All text is invented.

import { stubSupabaseServer } from "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { needsDatabase, withClient } from "./_harness.js";
import { closeAppDb, outcome, signIn } from "./_server-actions.js";
import { answersOf, ASCEND, daysFromNow, definition, workbookWorld, type Person } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const access = () => import("../../apps/web/src/lib/workbook/access.ts");
const draft = () => import("../../apps/web/src/lib/workbook/draft.ts");
const notes = () => import("../../apps/web/src/lib/workbook/notes.ts");
const state = () => import("../../apps/web/src/lib/workbook/state.ts");
const authz = () => import("../../apps/web/src/lib/authz.ts");
const playlist = () => import("../../apps/web/src/app/api/media/playlist/[id]/route.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
const said = (r: { ok: boolean; error?: string }) => (r.ok ? "ok" : r.error!);
const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function video(x: World, values: Record<string, unknown> = {}) {
  const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${randomUUID()}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  return x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin, ...values });
}
const videoMedia = (x: World, videoId: string, values: Record<string, unknown> = {}) => x.media({ kind: "video", video_submission_id: videoId, ...values });

/** Reading only: nothing to answer and nothing to tick. */
const reading = () => ({
  schema: 1,
  title: { en: "Invented reading" },
  purpose: { en: "Invented purpose." },
  parts: [{ id: "only", title: { en: "Only" }, blocks: [{ id: "intro", type: "text", body: { en: "Invented." } }] }],
});
async function confirmWorkbook(x: World, opts: Parameters<World["release"]>[3] = {}) {
  const activity = await x.activity("confirm");
  const version = await x.version(activity, { definition: reading() });
  return { activity, version, cohort: opts.cohort ?? x.cohort, policy: "confirm" as const, ...(await x.release(activity, version, "confirm", opts)) };
}

/** A school to make teachers in. */
async function school(x: World) {
  const place = await x.place();
  return x.f.row("schools", { zone_id: place.zone1, name: `School ${x.t}`, code: randomUUID().slice(0, 11) });
}
const rttTeacher = (x: World, userId: string, schoolId: string) => x.f.row("teachers", { user_id: userId, school_id: schoolId, full_name: `Teacher ${x.t}` });

test("refusal table: every function against every kind of login", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-table");
    const db = drizzle(c);
    const setting = process.env.WORKBOOK_TRAINER_ACCESS;
    delete process.env.WORKBOOK_TRAINER_ACCESS;
    try {
      const { workbookAccess, trainerWorkbookAccess } = await access();
      const { openActivity, saveAnswers, finishConfirm } = await draft();
      const { saveNote, deleteNote, myNotes, mySavedCopies, resolveSavedCopy, deleteSavedCopy } = await notes();
      const { workbookHome, activityState } = await state();
      const { workbookVideoAccess } = await authz();

      const clip = await video(x);
      const w = await x.workbook("submit", { media: [await videoMedia(x, clip)] });
      const r = await confirmWorkbook(x);
      const owner = await x.person("owner");
      await x.start(owner, w);
      const attempt = await x.draft(owner, w, answersOf("OWNER answer"), { revision: 1 });
      const noteId = await x.note(owner, w, "OWNER note");
      const copyId = await x.savedCopy(owner, w, { why: "OWNER older answer" });

      // A second cohort, with something of its own.
      const cohort2 = await x.newCohort("two");
      await x.workbook("submit", { cohort: cohort2 });

      const paused = await x.person("paused");
      await x.setStatus(paused, "paused");
      const completed = await x.person("completed");
      await x.setStatus(completed, "completed");
      const withdrawn = await x.person("withdrawn");
      await x.start(withdrawn, w);
      await x.setStatus(withdrawn, "withdrawn");
      const emptyHanded = await x.person("emptyhanded");
      await x.setStatus(emptyHanded, "withdrawn");
      const schoolId = await school(x);
      const both = await x.person("both", { role: "teacher" });
      await rttTeacher(x, both.user, schoolId);
      const off = await x.person("off");
      await c.query(`UPDATE users SET active = false WHERE id = $1`, [off.user]);
      const deleted = await x.person("deleted");
      await c.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [deleted.user]);
      const profileOff = await x.person("profileoff");
      await c.query(`UPDATE ascend_participants SET active = false WHERE id = $1`, [profileOff.participant]);
      const rttOnly = await x.f.user("teacher", "rttonly");
      await rttTeacher(x, rttOnly, schoolId);
      // A participant record does not let a mentor or an observer in either.
      const mentor = await x.person("mentor", { role: "mentor" });
      const observer = await x.person("observer", { role: "observer" });
      const trainer = await x.f.user("member", "trainer");
      await x.f.row("programme_staff", { user_id: trainer, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer" });

      type Expect = { mode: string | null; video: boolean; home: number; state: string | null; open: string; save: string; finish: string; note: string };
      const none: Expect = { mode: null, video: false, home: 0, state: null, open: "not_found", save: "not_found", finish: "not_found", note: "not_found" };
      const working: Expect = { mode: "work", video: true, home: 1, state: "not_started", open: "ok", save: "ok", finish: "ok", note: "ok" };
      const rows: [string, string, Expect, Person?][] = [
        ["signed out", randomUUID(), none],
        ["not an id", "x'; --", none],
        ["deactivated login", off.user, none, off],
        ["deleted login", deleted.user, none, deleted],
        ["participant record switched off", profileOff.user, none, profileOff],
        ["RTT-only teacher", rttOnly, none],
        ["mentor", mentor.user, none, mentor],
        ["observer", observer.user, none, observer],
        ["trainer, setting off", trainer, none],
        ["trainer, setting on", trainer, none],
        ["programme administrator", x.admin, none],
        ["another cohort's participant", (await x.person("second", { cohortId: cohort2 })).user, { ...none, home: 1 }],
        ["same cohort's other participant", (await x.person("other")).user, working],
        ["teacher in both", both.user, working, both],
        ["paused", paused.user, working, paused],
        ["completed", completed.user, { mode: "read", video: true, home: 1, state: "closed", open: "enrolment_closed", save: "enrolment_closed", finish: "enrolment_closed", note: "ok" }, completed],
        ["withdrawn with work", withdrawn.user, { mode: "own", video: false, home: 1, state: "closed", open: "enrolment_closed", save: "enrolment_closed", finish: "not_found", note: "enrolment_closed" }, withdrawn],
        ["withdrawn without work", emptyHanded.user, none, emptyHanded],
      ];

      for (const [label, user, expected, person] of rows) {
        const trainerReads = label === "trainer, setting on";
        if (trainerReads) process.env.WORKBOOK_TRAINER_ACCESS = "on";
        else delete process.env.WORKBOOK_TRAINER_ACCESS;
        const got: Expect = {
          mode: (await workbookAccess(db, user, w.activity))?.mode ?? null,
          video: await workbookVideoAccess(db, user, clip),
          home: (await workbookHome(db, user)).enrolments.length,
          state: (await activityState(db, user, w.activity))?.state ?? null,
          open: said(await openActivity(db, user, w.activity, { versionId: w.version })),
          save: said(await saveAnswers(db, user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: "Invented" } })),
          finish: said(await finishConfirm(db, user, r.activity, { versionId: r.version })),
          note: said(await saveNote(db, user, { id: randomUUID(), activityId: w.activity, versionId: w.version, blockId: "own-note", body: "Invented", baseRevision: 0 })),
        };
        assert.deepEqual(got, expected, label);
        assert.equal((await trainerWorkbookAccess(db, user, w.activity, x.cohort)) !== null, trainerReads, `${label}: published content for a trainer with the setting on, nobody else`);

        // Nothing of the owner's is shown, and nothing of hers can be touched.
        assert.ok(!JSON.stringify((await activityState(db, user, w.activity))?.answers ?? {}).includes("OWNER"), `${label}: sees her draft`);
        assert.ok(!(await myNotes(db, user)).some((n) => n.id === noteId), `${label}: sees her note`);
        assert.ok(!(await mySavedCopies(db, user)).some((s) => s.id === copyId), `${label}: sees her saved copy`);
        assert.equal(said(await saveNote(db, user, { id: noteId, activityId: w.activity, blockId: "own-note", body: "Taken over", baseRevision: 1 })), "not_found", `${label}: writes her note`);
        assert.equal(said(await deleteNote(db, user, { id: noteId, baseRevision: 1 })), "not_found", `${label}: deletes her note`);
        assert.equal(said(await resolveSavedCopy(db, user, copyId)), "not_found", `${label}: resolves her copy`);
        assert.equal(said(await deleteSavedCopy(db, user, copyId)), "not_found", `${label}: deletes her copy`);
        if (expected.open !== "ok" && person && label !== "withdrawn with work") {
          const { rows: left } = await c.query(`SELECT count(*)::int AS n FROM workbook_progress WHERE enrolment_id = $1`, [person.enrolment]);
          assert.equal(left[0].n, 0, `${label}: a refusal leaves no progress`);
        }
      }

      // And she still has it all, as it was.
      assert.deepEqual((await c.query(`SELECT body, revision FROM workbook_notes WHERE id = $1`, [noteId])).rows[0], { body: "OWNER note", revision: 1 });
      assert.deepEqual((await c.query(`SELECT answers, revision FROM assignment_submissions WHERE id = $1`, [attempt])).rows[0], { answers: answersOf("OWNER answer"), revision: 1 });
      assert.deepEqual((await c.query(`SELECT payload, resolved_at FROM workbook_saved_copies WHERE id = $1`, [copyId])).rows[0], { payload: { why: "OWNER older answer" }, resolved_at: null });
      assert.equal((await workbookAccess(db, owner.user, w.activity))?.mode, "work");
      assert.equal(await workbookVideoAccess(db, owner.user, clip), true);
      assert.deepEqual([(await myNotes(db, owner.user)).length, (await mySavedCopies(db, owner.user)).length], [1, 1]);

      // An enrolment id picks among her own only.
      assert.equal(await workbookAccess(db, completed.user, w.activity, { enrolmentId: owner.enrolment }), null);
      assert.equal(await workbookAccess(db, owner.user, w.activity, { enrolmentId: "nonsense" }), null);

      // Own work only, without the content, once withdrawn.
      const own = await workbookAccess(db, withdrawn.user, w.activity);
      assert.deepEqual(
        own!.version.definition.parts.flatMap((p) => p.blocks.map((b) => b.type)),
        ["acknowledge", "choice", "longText", "note"],
      );
    } finally {
      if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = setting;
      await x.finish();
    }
  });
});

test("video: approved rights, in the version she sees now, and only a video fit to be material; the playlist route follows", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-video");
    const db = drizzle(c);
    try {
      const { workbookVideoAccess } = await authz();
      const [clip, pending, draftOnly, later, meeting, teachersOwn, unreleased, unopened] = [
        await video(x),
        await video(x),
        await video(x),
        await video(x),
        await video(x, { context_type: "mentor_meeting" }),
        await video(x, { submitted_by_user_id: await x.f.user("teacher", "uploader") }),
        await video(x),
        await video(x),
      ];
      const clipMedia = await videoMedia(x, clip);
      const w = await x.workbook("submit", { media: [clipMedia, await videoMedia(x, meeting), await videoMedia(x, teachersOwn)] });
      // Publishing does not ask for approved rights of the database, so one version may carry a pending record.
      await x.workbook("submit", { media: [await videoMedia(x, pending, { rights_status: "pending" })] });
      const her = await x.person("her");
      const fresh = await x.person("fresh");
      await x.start(her, w);
      const laterMedia = await videoMedia(x, later);
      const v2 = await x.version(w.activity, { media: [clipMedia, laterMedia] });
      await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);
      await x.version(w.activity, { media: [await videoMedia(x, draftOnly)], publish: false });
      const spare = await x.activity("confirm");
      await x.version(spare, { media: [await videoMedia(x, unreleased)] });
      await x.workbook("confirm", { media: [await videoMedia(x, unopened)], opensAt: daysFromNow(2) });

      const sees = (p: Person, id: string) => workbookVideoAccess(db, p.user, id);
      assert.equal(await sees(her, clip), true);
      assert.equal(await sees(her, later), false, "hers is version 1");
      assert.equal(await sees(fresh, later), true, "not started: the release's version");
      for (const [label, id] of Object.entries({ pending, draftOnly, meeting, teachersOwn, unreleased, unopened })) {
        assert.equal(await sees(fresh, id), false, label);
      }
      assert.equal(await sees(her, "not-an-id"), false);

      // The route every player uses. 409 is "not transcoded yet", which is after the access check.
      const statusOf = async (userId: string, role: string) => {
        signIn({ id: userId, role });
        const o = await outcome(async () => (await (await playlist()).GET(new Request(`http://x/api/media/playlist/${clip}`), { params: Promise.resolve({ id: clip }) })).status);
        return o.kind === "notFound" ? 404 : (o as { value: number }).value;
      };
      const stranger = await x.person("stranger", { cohortId: await x.newCohort("else") });
      assert.equal(await statusOf(her.user, "member"), 409);
      assert.equal(await statusOf(stranger.user, "member"), 404);
      assert.equal(await statusOf(x.admin, "programme_admin"), 409, "administrators, as before");

      await x.setStatus(her, "completed");
      assert.equal(await sees(her, clip), true, "read only still plays");
      await x.setStatus(her, "withdrawn");
      assert.equal(await sees(her, clip), false);
      assert.equal(await statusOf(her.user, "member"), 404);

      await c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [clipMedia]);
      assert.equal(await sees(fresh, clip), false, "withdrawn rights, at once");
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});

test("trainers: only with the setting on, a role live today for that cohort, and published content alone", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-trainer");
    const db = drizzle(c);
    const setting = process.env.WORKBOOK_TRAINER_ACCESS;
    try {
      const { trainerWorkbookAccess, workbookAccess } = await access();
      const w = await x.workbook("submit");
      const soon = await x.workbook("submit", { opensAt: daysFromNow(2) });
      const her = await x.person("her");
      await x.draft(her, w, answersOf("Draft of hers"));
      await x.note(her, w, "Note of hers");

      const staff = async (label: string, values: Record<string, unknown> = {}) => {
        const user = await x.f.user("member", label);
        const role = await x.f.row("programme_staff", { user_id: user, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", ...values });
        return { user, role };
      };
      const trainer = await staff("trainer");
      const everywhere = await staff("everywhere", { cohort_id: null });
      const elsewhere = await staff("elsewhere", { cohort_id: await x.newCohort("far") });
      const assistant = await staff("assistant", { staff_role: "assistant_trainer" });
      const ended = await staff("ended", { valid_from: "2020-01-01", valid_to: "2020-02-01" });
      const see = (user: string, activity = w.activity) => trainerWorkbookAccess(db, user, activity, x.cohort);

      for (const value of [undefined, "", "off", "true"]) {
        if (value === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
        else process.env.WORKBOOK_TRAINER_ACCESS = value;
        assert.equal(await see(trainer.user), null, `setting ${value}`);
      }
      process.env.WORKBOOK_TRAINER_ACCESS = "on";
      const content = await see(trainer.user);
      assert.equal(content?.version.id, w.version);
      assert.deepEqual(Object.keys(content!).sort(), ["activity", "release", "version"]);
      assert.ok(!JSON.stringify(content).includes("of hers"), "no draft, no note");
      assert.ok(await see(everywhere.user), "a role without a cohort covers this one");
      for (const [label, who] of Object.entries({ elsewhere, assistant, ended })) assert.equal(await see(who.user), null, label);
      assert.equal(await see(trainer.user, soon.activity), null, "not opened");
      assert.equal(await see(x.admin), null, "an administrator has her own screens");
      assert.equal(await see(her.user), null);
      // It is not participation.
      assert.equal(await workbookAccess(db, trainer.user, w.activity), null);

      await c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'Invented' WHERE id = $1`, [trainer.role]);
      assert.equal(await see(trainer.user), null, "revoked");
      await c.query(`UPDATE users SET active = false WHERE id = $1`, [everywhere.user]);
      assert.equal(await see(everywhere.user), null, "deactivated");
    } finally {
      if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = setting;
      await x.finish();
    }
  });
});

test("home: every state of the E3 table, counts per module without the exempt, later additions, and nothing written by looking", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-home");
    const db = drizzle(c);
    try {
      const { workbookHome, activityState } = await state();
      const { workbookAccess } = await access();
      const her = await x.person("her");
      const later = await x.workbook("submit", { opensAt: daysFromNow(2) });
      const fresh = await x.workbook("submit");
      const begun = await x.workbook("submit");
      await x.start(her, begun);
      const ready = await x.workbook("submit");
      await x.start(her, ready);
      await x.draft(her, ready, answersOf());
      const sent = await x.workbook("submit", { dueOn: "2030-01-31" });
      await x.start(her, sent);
      await x.submit(her, await x.draft(her, sent));
      const decided = async (w: typeof sent, status: string) => {
        await x.start(her, w);
        const id = await x.draft(her, w);
        await x.submit(her, id);
        if (status !== "submitted") await c.query(`UPDATE assignment_submissions SET status = $2, decided_at = now(), feedback = 'Invented comment' WHERE id = $1`, [id, status]);
      };
      const waiting = await x.workbook("approve");
      await decided(waiting, "submitted");
      const back = await x.workbook("approve");
      await decided(back, "changes_requested");
      const approved = await x.workbook("approve");
      await decided(approved, "approved");
      const confirmed = await confirmWorkbook(x);
      await x.start(her, confirmed, { done_at: daysFromNow(0) });
      const exempt = await x.workbook("submit");
      await x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: her.enrolment, activity_id: exempt.activity, exempt_at: daysFromNow(0), exempt_by_user_id: x.admin, exempt_reason: "Invented reason" });
      const stopped = await x.workbook("submit");
      await x.start(her, stopped);
      await x.stop(stopped);
      const extra = await x.workbook("submit", { required: false });

      const count = async () => (await c.query(`SELECT (SELECT count(*) FROM workbook_progress WHERE enrolment_id = $1) + (SELECT count(*) FROM assignment_submissions WHERE enrolment_id = $1) AS n`, [her.enrolment])).rows[0].n;
      const before = await count();

      // Everything so far was released before this cohort's workbook showed anything.
      await c.query(`UPDATE workbook_releases SET created_at = now() - interval '10 days' WHERE cohort_id = $1`, [x.cohort]);
      const added = await x.workbook("submit");

      const home = await workbookHome(db, her.user);
      assert.equal(home.enrolments.length, 1);
      const e = home.enrolments[0]!;
      assert.equal(e.modules.length, 1);
      const m = e.modules[0]!;
      const byId = new Map(m.activities.map((a) => [a.activityId, a]));
      const states = Object.fromEntries(Object.entries({ later, fresh, begun, ready, sent, waiting, back, approved, confirmed, exempt, stopped, extra, added }).map(([k, w]) => [k, byId.get(w.activity)?.state]));
      assert.deepEqual(states, {
        later: "not_open",
        fresh: "not_started",
        begun: "in_progress",
        ready: "ready",
        sent: "submitted",
        waiting: "waiting",
        back: "changes_requested",
        approved: "done",
        confirmed: "done",
        exempt: "exempt",
        stopped: "closed",
        extra: "not_started",
        added: "not_started",
      });
      // Required: all but the optional, the exempt and the one stopped unfinished. The later one counts already.
      assert.deepEqual(m.counts, { done: 3, required: 10, exempt: 1 });
      assert.equal(e.next, fresh.activity);
      assert.deepEqual(e.added, [{ date: istToday(), count: 1 }]);
      assert.equal(byId.get(added.activity)!.addedOn, istToday());
      assert.equal(byId.get(fresh.activity)!.addedOn, null);
      assert.equal(byId.get(exempt.activity)!.exemptReason, "Invented reason");
      assert.equal(byId.get(sent.activity)!.dueOn, "2030-01-31");
      assert.ok(byId.get(later.activity)!.opensAt instanceof Date);
      assert.equal(byId.get(fresh.activity)!.opensAt, null);
      assert.deepEqual(byId.get(begun.activity)!.progress, { finished: 0, total: 2 });
      assert.equal(byId.get(fresh.activity)!.progress, null);
      assert.ok(!JSON.stringify(home).includes("Invented answer"), "the home carries no answers");
      assert.ok(!/percent/i.test(JSON.stringify(home)));

      // Not open: its title and date on the home, nothing anywhere else.
      assert.equal(await workbookAccess(db, her.user, later.activity), null);
      assert.equal(await activityState(db, her.user, later.activity), null);

      const one = (await activityState(db, her.user, back.activity))!;
      assert.deepEqual([one.state, one.done, one.revision, one.feedback], ["changes_requested", false, 0, "Invented comment"]);
      assert.deepEqual(one.answers, answersOf(), "what was sent back is there to go on from");
      const own = (await activityState(db, her.user, ready.activity))!;
      assert.deepEqual([own.state, own.revision, own.canFinish], ["ready", 0, false]);
      const read = await confirmWorkbook(x);
      assert.equal((await activityState(db, her.user, read.activity))!.canFinish, true);
      assert.equal(await count(), before, "looking wrote nothing");
    } finally {
      await x.finish();
    }
  });
});

test("two cohorts are shown apart; a withdrawn enrolment keeps only her own work, outside the figures", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-two");
    const db = drizzle(c);
    try {
      const { workbookHome } = await state();
      const { workbookAccess } = await access();
      const her = await x.person("her");
      const w = await x.workbook("submit");
      const untouched = await x.workbook("submit");
      await x.start(her, w);
      await x.setStatus(her, "completed");
      const cohort2 = await x.newCohort("next");
      const enrolment2 = await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort2, ascend_participant_id: her.participant });
      await x.release(w.activity, w.version, "submit", { cohort: cohort2 });

      let home = await workbookHome(db, her.user);
      assert.deepEqual(
        home.enrolments.map((e) => [e.enrolmentId, e.status, e.current, e.modules[0]!.activities.map((a) => a.state)]),
        [
          [enrolment2, "active", true, ["not_started"]],
          [her.enrolment, "completed", true, ["closed", "closed"]],
        ],
      );
      // The open enrolment is the one an action reaches; the old one is picked by name.
      assert.equal((await workbookAccess(db, her.user, w.activity))!.enrolment.id, enrolment2);
      assert.equal((await workbookAccess(db, her.user, w.activity, { enrolmentId: her.enrolment }))!.mode, "read");

      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn' WHERE id = $1`, [her.enrolment]);
      home = await workbookHome(db, her.user);
      const old = home.enrolments.find((e) => e.enrolmentId === her.enrolment)!;
      assert.equal(old.current, false);
      assert.equal(old.next, null);
      assert.equal(old.modules[0]!.counts, null);
      assert.deepEqual(old.modules[0]!.activities.map((a) => a.activityId), [w.activity], `not ${untouched.activity}, where she left nothing`);

      // "Not completed" is ended too: approval A names completed people only.
      await c.query(`UPDATE programme_enrolments SET status = 'not_completed' WHERE id = $1`, [her.enrolment]);
      assert.equal((await workbookAccess(db, her.user, w.activity, { enrolmentId: her.enrolment }))!.mode, "own");

      // Completed: an activity that opened after her end was never opened to her.
      await c.query(`UPDATE programme_enrolments SET status = 'completed', ended_on = current_date - 30 WHERE id = $1`, [her.enrolment]);
      assert.equal(await workbookAccess(db, her.user, untouched.activity, { enrolmentId: her.enrolment }), null);

      // Stopped: read only, if it had opened; stopped before opening: never there.
      const halted = await x.workbook("submit", { cohort: cohort2 });
      await x.stop(halted);
      assert.equal((await workbookAccess(db, her.user, halted.activity))!.mode, "read");
      const never = await x.workbook("submit", { cohort: cohort2, opensAt: daysFromNow(3), stopped: true });
      assert.equal(await workbookAccess(db, her.user, never.activity), null);
      const after = (await workbookHome(db, her.user)).enrolments.find((e) => e.enrolmentId === enrolment2)!;
      assert.ok(!after.modules[0]!.activities.some((a) => a.activityId === never.activity));
    } finally {
      await x.finish();
    }
  });
});

test("the version she started stays hers when the cohort moves to a new one", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-version");
    const db = drizzle(c);
    try {
      const { workbookAccess } = await access();
      const { saveAnswers, openActivity } = await draft();
      const { activityState, workbookHome } = await state();
      const w = await x.workbook("submit");
      const [started, fresh, attempted] = [await x.person("started"), await x.person("fresh"), await x.person("attempted")];
      assert.equal((await openActivity(db, started.user, w.activity, { versionId: w.version })).ok, true);
      await x.draft(attempted, w);

      const v2 = await x.version(w.activity, { definition: definition([], "Invented second version") });
      await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);

      for (const [p, version, title] of [
        [started, w.version, "Invented activity"],
        [attempted, w.version, "Invented activity"],
        [fresh, v2, "Invented second version"],
      ] as const) {
        const a = (await workbookAccess(db, p.user, w.activity))!;
        assert.equal(a.version.id, version);
        assert.equal((await activityState(db, p.user, w.activity))!.version.definition.title.en, title);
        assert.equal((await workbookHome(db, p.user)).enrolments[0]!.modules[0]!.activities[0]!.title.en, title);
      }
      assert.equal((await saveAnswers(db, started.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: "Invented" } })).ok, true);
      const { rows } = await c.query(`SELECT activity_version_id FROM assignment_submissions WHERE enrolment_id = $1`, [started.enrolment]);
      assert.deepEqual(rows, [{ activity_version_id: w.version }]);
    } finally {
      await x.finish();
    }
  });
});

test("the E3 table as one calculation", async () => {
  const { stateOf } = await state();
  const base = { policy: "approve", exempt: false, opened: true, closed: false, started: false, confirmed: false, attempt: null, ready: false };
  const is = (over: Partial<typeof base> | { attempt: string }) => stateOf({ ...base, ...over }).state;
  assert.equal(is({ exempt: true, attempt: "approved" }), "exempt", "approved only after the exemption");
  assert.equal(is({ exempt: true, attempt: "approved", doneFirst: true }), "done");
  assert.equal(is({ attempt: "submitted", closed: true }), "waiting");
  assert.equal(is({ attempt: "changes_requested", closed: true }), "closed");
  assert.equal(is({ attempt: "rejected" }), "rejected");
  assert.equal(is({ attempt: "rejected", closed: true }), "rejected");
  assert.equal(is({ attempt: "draft" }), "in_progress");
  assert.equal(is({ opened: false }), "not_open");
  assert.deepEqual(stateOf({ ...base, policy: "submit", attempt: "submitted", closed: true }), { state: "submitted", done: true });
  assert.deepEqual(stateOf({ ...base, policy: "confirm", confirmed: true, closed: true }), { state: "done", done: true });
});

test("2: the home gives each activity's version, and the page the attempt", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-names");
    const db = drizzle(c);
    try {
      const { workbookHome, activityState } = await state();
      const w = await x.workbook("approve");
      const her = await x.person("her");
      assert.equal((await workbookHome(db, her.user)).enrolments[0]!.modules[0]!.activities[0]!.versionId, w.version);
      assert.equal((await activityState(db, her.user, w.activity))!.attempt, 0);
      await x.start(her, w);
      const id = await x.draft(her, w, answersOf(), { revision: 1 });
      assert.deepEqual([(await activityState(db, her.user, w.activity))!.attempt, (await activityState(db, her.user, w.activity))!.revision], [1, 1]);
      await x.submit(her, id);
      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [id]);
      assert.deepEqual([(await activityState(db, her.user, w.activity))!.attempt, (await activityState(db, her.user, w.activity))!.revision], [1, 0]);
    } finally {
      await x.finish();
    }
  });
});

test("5: work done before an exemption stays done; rejected is its own state; stopped work in the queue still counts", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-counts");
    const db = drizzle(c);
    try {
      const { workbookHome } = await state();
      const her = await x.person("her");
      const exempt = (w: { activity: string }, at: string) =>
        c.query(
          `INSERT INTO workbook_progress (programme_id, enrolment_id, activity_id, exempt_at, exempt_by_user_id, exempt_reason)
           VALUES ($1, $2, $3, $4, $5, 'Invented')
           ON CONFLICT (enrolment_id, activity_id) DO UPDATE SET exempt_at = $4, exempt_by_user_id = $5, exempt_reason = 'Invented', revision = workbook_progress.revision + 1`,
          [ASCEND, her.enrolment, w.activity, at, x.admin],
        );
      const sent = async (w: Awaited<ReturnType<typeof x.workbook>>) => {
        await x.start(her, w);
        const id = await x.draft(her, w);
        await x.submit(her, id);
        return id;
      };
      const decide = (id: string, status: string, at = daysFromNow(0)) => c.query(`UPDATE assignment_submissions SET status = $2, decided_at = $3 WHERE id = $1`, [id, status, at]);

      const confirmed = await confirmWorkbook(x);
      await x.start(her, confirmed, { done_at: daysFromNow(-2) });
      await exempt(confirmed, daysFromNow(-1));
      const handedIn = await x.workbook("submit");
      await sent(handedIn);
      await exempt(handedIn, daysFromNow(1));
      const approved = await x.workbook("approve");
      await decide(await sent(approved), "approved", daysFromNow(-2));
      await exempt(approved, daysFromNow(-1));
      // Exempted first, done after: the exemption stands.
      const later = await confirmWorkbook(x);
      await x.start(her, later, { done_at: daysFromNow(-1) });
      await exempt(later, daysFromNow(-2));
      const decidedAfter = await x.workbook("approve");
      const pending = await sent(decidedAfter);
      await exempt(decidedAfter, daysFromNow(-1));
      await decide(pending, "approved");

      const rejected = await x.workbook("approve");
      await decide(await sent(rejected), "rejected");
      const stoppedWaiting = await x.workbook("approve");
      await sent(stoppedWaiting);
      await x.stop(stoppedWaiting);
      const stoppedBack = await x.workbook("approve");
      await decide(await sent(stoppedBack), "changes_requested");
      await x.stop(stoppedBack);
      const stoppedDone = await x.workbook("approve");
      await decide(await sent(stoppedDone), "approved");
      await x.stop(stoppedDone);

      const m = (await workbookHome(db, her.user)).enrolments[0]!.modules[0]!;
      const got = new Map(m.activities.map((a) => [a.activityId, [a.state, a.done]]));
      const of = (w: { activity: string }) => got.get(w.activity);
      assert.deepEqual(of(confirmed), ["done", true]);
      assert.deepEqual(of(handedIn), ["submitted", true]);
      assert.deepEqual(of(approved), ["done", true]);
      assert.deepEqual(of(later), ["exempt", false]);
      assert.deepEqual(of(decidedAfter), ["exempt", false]);
      assert.deepEqual(of(rejected), ["rejected", false]);
      assert.deepEqual(of(stoppedWaiting), ["waiting", false]);
      assert.deepEqual(of(stoppedBack), ["closed", false]);
      assert.deepEqual(of(stoppedDone), ["done", true]);
      // Counted: the three done before their exemption, rejected, the one waiting and the one approved. Not the two exempt, not the one sent back and stopped.
      assert.deepEqual(m.counts, { done: 4, required: 6, exempt: 2 });
    } finally {
      await x.finish();
    }
  });
});

test("6: trainers again: a deleted login, a role for another programme, a release stopped before it opened", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-trainer2");
    const db = drizzle(c);
    const setting = process.env.WORKBOOK_TRAINER_ACCESS;
    process.env.WORKBOOK_TRAINER_ACCESS = "on";
    try {
      const { trainerWorkbookAccess } = await access();
      const w = await x.workbook("submit");
      const staff = async (label: string, values: Record<string, unknown> = {}) => {
        const user = await x.f.user("member", label);
        await x.f.row("programme_staff", { user_id: user, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", ...values });
        return user;
      };
      const see = (user: string, activity = w.activity) => trainerWorkbookAccess(db, user, activity, x.cohort);
      const good = await staff("good");
      assert.ok(await see(good));
      const deleted = await staff("deleted");
      await c.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [deleted]);
      assert.equal(await see(deleted), null);
      const programme = await x.f.row("programmes", { code: `W${x.t.slice(-20)}`, name: `Invented other ${x.t}`, workflow: "tracking" });
      assert.equal(await see(await staff("abroad", { programme_id: programme, cohort_id: null })), null);
      const never = await x.workbook("submit", { stopped: true });
      await c.query(`UPDATE workbook_releases SET stopped_at = opens_at - interval '1 hour' WHERE id = $1`, [never.release]);
      assert.equal(await see(good, never.activity), null);
    } finally {
      if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = setting;
      await x.finish();
    }
  });
});

test("6 and 16: a video in two activities plays through either; no definition is read to say so", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-video2");
    const db = drizzle(c);
    try {
      const { workbookVideoAccess } = await authz();
      const her = await x.person("her");
      const clip = await video(x);
      const media = await videoMedia(x, clip);
      await x.workbook("submit", { media: [media], cohort: await x.newCohort("notHers") });
      await x.workbook("submit", { media: [media] });
      assert.equal(await workbookVideoAccess(db, her.user, clip), true);

      // A version nothing can read still plays its video: access needs no content.
      const broken = await video(x);
      const activity = await x.activity("submit");
      const brokenMedia = await videoMedia(x, broken);
      const version = await x.version(activity, { media: [brokenMedia], definition: { ...definition([brokenMedia]), extra: 1 } });
      await x.release(activity, version, "submit");
      assert.equal(await workbookVideoAccess(db, her.user, broken), true);
    } finally {
      await x.finish();
    }
  });
});

test("11: one version that cannot be read is left out of the home, and only its ids are logged", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wba-broken");
    const db = drizzle(c);
    const error = console.error;
    const logged: unknown[][] = [];
    try {
      const { workbookHome } = await state();
      const { myNotes } = await notes();
      const her = await x.person("her");
      const good = await x.workbook("submit");
      const activity = await x.activity("submit");
      const version = await x.version(activity, { definition: { ...definition([], "Invented unreadable"), extra: 1 } });
      await x.release(activity, version, "submit");
      await x.note(her, { activity, version } as never, "Kept words");
      console.error = (...args: unknown[]) => void logged.push(args);
      const home = await workbookHome(db, her.user);
      assert.deepEqual(home.enrolments[0]!.modules[0]!.activities.map((a) => a.activityId), [good.activity]);
      assert.deepEqual(home.enrolments[0]!.modules[0]!.counts, { done: 0, required: 1, exempt: 0 });
      const said = JSON.stringify(logged);
      assert.ok(said.includes(activity) && said.includes(version), said);
      assert.ok(!/Invented|extra|Kept/.test(said), said);
      // Her words are still listed, without the wording that cannot be read.
      assert.deepEqual((await myNotes(db, her.user)).map((n) => [n.body, n.activityTitle]), [["Kept words", undefined]]);
    } finally {
      console.error = error;
      await x.finish();
    }
  });
});
