// The workbook's rules in the database (_post/030), written to directly: every
// guard allowed and refused, whatever code writes the row, and every race with
// two real connections. Ordinary tasks keep their own tests, unedited
// (assignments.test.ts and the approval suites).

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { ASCEND, answersOf, beforeTheRule, daysFromNow, definition, workbookWorld, type Workbook } from "./_workbook-world.js";

const skip = needsDatabase();
type PgError = { code?: string; constraint?: string; message?: string; detail?: string };
/** Refused by this rule; `why` also pins which of its sentences. */
const refused = (rule: string, why?: RegExp) => (e: PgError) => {
  assert.equal(e.constraint, rule, `${e.code} ${e.message}`);
  assert.equal(e.code, "23514");
  if (why) assert.match(e.message ?? "", why);
  return true;
};
const later = () => daysFromNow(1);

/** Two connections: `first` holds its transaction open while `second` runs into it, then commits. Returns the second's outcome. */
async function race(c: Client, first: (a: Client) => Promise<unknown>, second: (b: Client) => Promise<unknown>): Promise<PgError | "done"> {
  const a = await connect();
  const b = await connect();
  try {
    await a.query("BEGIN");
    await first(a);
    const pid = (await b.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
    const outcome = second(b).then(() => "done" as const, (e: PgError) => e);
    for (const until = Date.now() + 10_000; ; ) {
      if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) break;
      assert.ok(Date.now() < until, "the second writer waits for the first");
      await new Promise((r) => setTimeout(r, 20));
    }
    await a.query("COMMIT");
    return await outcome;
  } finally {
    await a.end();
    await b.end();
  }
}
const lost = (outcome: PgError | "done", rule: string, why?: RegExp) => {
  assert.notEqual(outcome, "done", "the second writer is refused");
  refused(rule, why)(outcome as PgError);
};

test("a published version and its media list never change; publishing needs the two to agree", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-version");
    try {
      const rule = "workbook_version_final";
      const [m1, m2] = [await x.media(), await x.media()];
      const a = await x.activity("confirm");
      const set = (id: string, assignments: string, params: unknown[] = []) => c.query(`UPDATE workbook_activity_versions SET ${assignments} WHERE id = $1`, [id, ...params]);
      const list = (id: string, mediaId: string) => c.query(`INSERT INTO workbook_version_media (version_id, media_id) VALUES ($1, $2)`, [id, mediaId]);

      await assert.rejects(
        x.insert("workbook_activity_versions", { activity_id: a, version_no: 1, definition: definition(), content_sha256: "0".repeat(64), published_at: daysFromNow(0), published_by_user_id: x.admin }),
        refused(rule, /starts as a draft/),
      );
      // A draft is edited freely, and so is its list.
      const v = await x.version(a, { definition: definition([m1]), publish: false });
      await set(v, "note = 'Invented note'");
      await assert.rejects(x.publish(v), refused(rule, /media/), "named, not listed");
      await list(v, m1);
      await list(v, m2);
      await assert.rejects(x.publish(v), refused(rule, /media/), "listed, not named");
      await c.query(`DELETE FROM workbook_version_media WHERE version_id = $1 AND media_id = $2`, [v, m2]);
      await assert.rejects(set(v, "published_at = now(), content_sha256 = repeat('0', 64)"), refused(rule, /person/), "nobody published it");
      await x.publish(v);

      // Nested anywhere, in any case but its own, and never something that is not an id.
      const b = await x.activity("confirm");
      const deep = await x.version(b, { definition: { ...definition(), extra: [{ deeper: [{ mediaId: m2 }] }] }, publish: false });
      await assert.rejects(x.publish(deep), refused(rule, /media/), "found at any depth");
      await list(deep, m2);
      await x.publish(deep);
      const d = await x.activity("confirm");
      const odd = await x.version(d, { definition: { ...definition(), mediaId: null }, publish: false });
      await assert.rejects(x.publish(odd), refused(rule, /media/), "a mediaId that is not an id");

      for (const change of ["definition = '{}'::jsonb", "note = 'x'", "version_no = 9", "content_sha256 = repeat('1', 64)", "published_at = NULL", "published_at = now()", "published_by_user_id = NULL", "schema_no = 2"]) {
        await assert.rejects(set(v, change), refused(rule), change);
      }
      await assert.rejects(c.query(`DELETE FROM workbook_activity_versions WHERE id = $1`, [v]), refused(rule));
      const media = "workbook_version_media_final";
      await assert.rejects(list(v, m2), refused(media));
      await assert.rejects(c.query(`DELETE FROM workbook_version_media WHERE version_id = $1`, [v]), refused(media));
      await assert.rejects(c.query(`UPDATE workbook_version_media SET media_id = $2 WHERE version_id = $1`, [v, m2]), refused(media));
      // Nor can another version's row be moved onto it.
      const v2 = await x.version(a, { media: [m2], publish: false });
      await assert.rejects(c.query(`UPDATE workbook_version_media SET version_id = $2 WHERE version_id = $1`, [v2, v]), refused(media));
      // A draft may go, list first.
      await c.query(`DELETE FROM workbook_version_media WHERE version_id = $1`, [v2]);
      await c.query(`DELETE FROM workbook_activity_versions WHERE id = $1`, [v2]);

      // A media row added while the version is being published waits, and is refused.
      const v3 = await x.version(a, { publish: false });
      lost(await race(c, (q) => q.query(`UPDATE workbook_activity_versions SET published_at = now(), published_by_user_id = $2, content_sha256 = repeat('0', 64) WHERE id = $1`, [v3, x.admin]),
        (q) => q.query(`INSERT INTO workbook_version_media (version_id, media_id) VALUES ($1, $2)`, [v3, m2])), media);
      // The other way round, the publishing sees it.
      const v4 = await x.version(a, { publish: false });
      lost(await race(c, (q) => q.query(`INSERT INTO workbook_version_media (version_id, media_id) VALUES ($1, $2)`, [v4, m2]),
        (q) => q.query(`UPDATE workbook_activity_versions SET published_at = now(), published_by_user_id = $2, content_sha256 = repeat('0', 64) WHERE id = $1`, [v4, x.admin])), rule, /media/);
    } finally {
      await x.finish();
    }
  });
});

test("withdrawn rights stay withdrawn, and a rights record keeps its source", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-rights");
    try {
      const rule = "learning_media_rights_final";
      const file = (n: number) => x.f.row("files", { bucket: "documents", object_key: `workbook/${x.t}/${n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const [f1, f2] = [await file(1), await file(2)];
      const id = await x.media({ kind: "file", file_id: f1, rights_status: "pending" });
      const set = (assignments: string, params: unknown[] = []) => c.query(`UPDATE learning_media SET ${assignments} WHERE id = $1`, [id, ...params]);
      await set("rights_status = 'approved', offline_allowed = true, rights_note = 'Invented letter'");
      await assert.rejects(set("file_id = $2", [f2]), refused(rule, /source/), "a published version would show something else");
      await assert.rejects(set("rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented'"), (e: PgError) => e.constraint === "learning_media_offline_check", "offline use ends with the rights");
      await set("rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false");
      for (const change of ["rights_status = 'approved', withdrawn_at = NULL, withdrawn_reason = NULL", "withdrawn_reason = 'Other'", "title = 'Other'"]) await assert.rejects(set(change), refused(rule, /needs a new upload/), change);
      await assert.rejects(c.query(`DELETE FROM learning_media WHERE id = $1`, [id]), refused(rule));
      await assert.rejects(x.media({ kind: "file", file_id: f1 }), (e: PgError) => e.code === "23505", "the same file cannot come back under a second record");
    } finally {
      await x.finish();
    }
  });
});

test("a release: a published version, one cohort, activity and task for ever, and its way of finishing fixed once it is open or used", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-release");
    try {
      const rule = "workbook_release_rules";
      const a = await x.activity("submit");
      const draftVersion = await x.version(a, { publish: false });
      await assert.rejects(x.release(a, draftVersion, "submit"), refused(rule, /published/));
      await x.publish(draftVersion);
      const p2 = await x.person("b");
      const w = await x.workbook("submit");
      const set = (id: string, assignments: string, params: unknown[] = []) => c.query(`UPDATE workbook_releases SET ${assignments} WHERE id = $1`, [id, ...params]);

      // Another published version of the same activity: a decision for the cohort, allowed. A draft one: no.
      const v2 = await x.version(w.activity, { publish: false });
      await assert.rejects(set(w.release, "version_id = $2", [v2]), refused(rule, /published/));
      await x.publish(v2);
      await set(w.release, "version_id = $2, position = 4, required = false, session_phase = 'after'", [v2]);
      const more = await x.newCohort("more");
      const twin = await x.version(a, {});
      await assert.rejects(set(w.release, "cohort_id = $2", [more]), refused(rule, /keeps/));
      await assert.rejects(set(w.release, "activity_id = $2, version_id = $3", [a, twin]), refused(rule, /keeps/));
      const task = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}`, requires_review: false });
      await assert.rejects(set(w.release, "assignment_id = $2", [task]), refused(rule, /keeps/));

      // Way of finishing: open since yesterday, so fixed.
      const flip = async (r: Workbook) => {
        await c.query("BEGIN");
        try {
          await c.query(`UPDATE assignments SET requires_review = true WHERE id = $1`, [r.assignment]);
          await set(r.release, "done_policy = 'approve'");
          await c.query("COMMIT");
        } catch (err) {
          await c.query("ROLLBACK");
          throw err;
        }
      };
      await assert.rejects(flip(w), refused(rule, /finishing/), "open");
      const soon = await x.workbook("submit", { opensAt: later() });
      await x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: p2.enrolment, activity_id: soon.activity, exempt_at: daysFromNow(0), exempt_by_user_id: x.admin, exempt_reason: "Invented" });
      await flip(soon); // not open, and an exemption is not work
      // Opening is a one-way step: the date is free until then, and what has opened ends by being stopped.
      await set(soon.release, "opens_at = $2", [daysFromNow(3)]);
      await assert.rejects(set(w.release, "opens_at = $2", [later()]), refused(rule, /has opened/));
      await set(w.release, "opens_at = $2", [daysFromNow(-2)]);

      // Deleted only before anyone could have used it.
      await assert.rejects(c.query(`DELETE FROM workbook_releases WHERE id = $1`, [w.release]), refused(rule, /stopped, not deleted/), "open");
      await assert.rejects(c.query(`DELETE FROM workbook_releases WHERE id = $1`, [soon.release]), refused(rule), "someone is exempt from it");
      const unused = await x.workbook("submit", { opensAt: later() });
      await c.query(`DELETE FROM workbook_releases WHERE id = $1`, [unused.release]);
      await c.query(`DELETE FROM assignments WHERE id = $1`, [unused.assignment]);

      // A task that already has attempts cannot become a workbook task.
      const e = await x.person("c");
      await x.insert("assignment_submissions", { assignment_id: task, programme_id: ASCEND, enrolment_id: e.enrolment, body: "Invented" });
      x.f.defer(`DELETE FROM assignment_submissions WHERE assignment_id = $1`, [task]);
      const own = { programme_id: ASCEND, activity_id: a, cohort_id: x.cohort, version_id: twin, done_policy: "submit" };
      await assert.rejects(x.insert("workbook_releases", { ...own, assignment_id: task }), refused(rule, /attempts/));
      const quiet = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Quiet ${x.t}`, requires_review: false });
      x.f.defer(`DELETE FROM assignment_submissions WHERE assignment_id = $1`, [quiet]);
      lost(
        await race(c, (q) => q.query(`INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, body) VALUES ($1, $2, $3, 'Invented')`, [quiet, ASCEND, e.enrolment]),
          (q) => q.query(`INSERT INTO workbook_releases (programme_id, activity_id, cohort_id, version_id, done_policy, assignment_id) VALUES ($1, $2, $3, $4, 'submit', $5)`, [ASCEND, a, x.cohort, twin, quiet])),
        rule, /attempts/,
      );
    } finally {
      await x.finish();
    }
  });
});

test("a release that has not opened is in use, and kept, as soon as anyone has work on it", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-in-use");
    try {
      const rule = "workbook_release_rules";
      const more = await x.newCohort("more");
      const kept = async (w: Workbook, why: string, on: Client = c) => {
        await assert.rejects(on.query(`UPDATE workbook_releases SET done_policy = 'approve' WHERE id = $1`, [w.release]), refused(rule, /finishing/), why);
        if (on !== c) await on.query("ROLLBACK TO before");
        await assert.rejects(on.query(`DELETE FROM workbook_releases WHERE id = $1`, [w.release]), refused(rule, /stopped, not deleted/), why);
      };
      // Work done under another cohort's release comes along when the person moves here before the opening.
      for (const [why, work] of [["progress", x.start], ["a note", x.note]] as const) {
        const w = await x.workbook("submit", { opensAt: later() });
        await x.release(w.activity, w.version, "submit", { cohort: more });
        const p = await x.person(why.slice(-4), { cohortId: more });
        await work(p, w);
        await c.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [p.enrolment, x.cohort]);
        await kept(w, why);
      }
      // A saved copy needs no open release.
      const w = await x.workbook("submit", { opensAt: later() });
      const p = await x.person("copy");
      await x.savedCopy(p, w);
      await kept(w, "a saved copy");
      // One being made while the release is deleted: the delete waits for it and then sees it.
      const racing = await x.workbook("submit", { opensAt: later() });
      lost(
        await race(c, (q) => q.query(
          `INSERT INTO workbook_saved_copies (id, user_id, programme_id, enrolment_id, activity_id, version_id, kind, reason, payload) VALUES ($1, $2, $3, $4, $5, $6, 'answers', 'draft_conflict', '{}')`,
          [randomUUID(), p.user, ASCEND, p.enrolment, racing.activity, racing.version],
        ), (q) => q.query(`DELETE FROM workbook_releases WHERE id = $1`, [racing.release])),
        rule, /stopped, not deleted/,
      );
      // A transaction that began before the opening (its now() stands still) meets an attempt made after it.
      const soon = await x.workbook("submit", { opensAt: later() });
      await c.query(`UPDATE workbook_releases SET opens_at = now() + interval '1 second' WHERE id = $1`, [soon.release]);
      const early = await connect();
      try {
        await early.query("BEGIN");
        await early.query("SAVEPOINT before");
        await c.query("SELECT pg_sleep(1.1)");
        await x.draft(p, soon);
        await kept(soon, "an attempt", early);
      } finally {
        await early.end();
      }
    } finally {
      await x.finish();
    }
  });
});

test("a release and its task agree at commit; the task's other fields are free", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-agree");
    try {
      const rule = "workbook_assignment_agrees";
      const w = await x.workbook("submit", { dueOn: "2030-01-10" });
      const task = (assignments: string, params: unknown[] = []) => c.query(`UPDATE assignments SET ${assignments} WHERE id = $1`, [w.assignment, ...params]);
      const release = (assignments: string) => c.query(`UPDATE workbook_releases SET ${assignments} WHERE id = $1`, [w.release]);
      const more = await x.newCohort("more");

      // One side alone: refused when the transaction ends (a single statement is its own transaction).
      for (const change of ["due_on = '2030-02-01'", "due_on = NULL", "active = false", "requires_review = true", "cohort_id = NULL"]) await assert.rejects(task(change), refused(rule), `task: ${change}`);
      await assert.rejects(task("cohort_id = $2", [more]), refused(rule), "task: another cohort");
      for (const change of ["due_on = '2030-02-01'", "stopped_at = now()"]) await assert.rejects(release(change), refused(rule), `release: ${change}`);
      await task("title = 'Invented title', instructions = 'Invented', required_for_completion = true");
      await release("position = 7, required = false");

      // Both sides together, in either order of statements.
      await c.query("BEGIN");
      await task("due_on = '2030-02-01'");
      await release("due_on = '2030-02-01'");
      await c.query("COMMIT");
      await x.stop(w);
      const both = await c.query(`SELECT a.active, r.stopped_at IS NOT NULL AS stopped, a.due_on::text, r.due_on::text AS release_due FROM workbook_releases r JOIN assignments a ON a.id = r.assignment_id WHERE r.id = $1`, [w.release]);
      assert.deepEqual(both.rows[0], { active: false, stopped: true, due_on: "2030-02-01", release_due: "2030-02-01" });

      // A release made over a task that says something else.
      const a = await x.activity("submit");
      const v = await x.version(a);
      const own = { programme_id: ASCEND, activity_id: a, cohort_id: x.cohort, version_id: v, done_policy: "submit" };
      for (const [why, values] of [["reviewed", { requires_review: true }], ["every cohort's", { cohort_id: null }], ["closed", { active: false }], ["due", { due_on: "2030-01-10" }]] as const) {
        const other = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}`, requires_review: false, ...values });
        await assert.rejects(x.insert("workbook_releases", { ...own, assignment_id: other }), refused(rule), why);
      }
      // The task changes while the release over it is being made: the change waits, and is refused.
      const other = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}`, requires_review: false });
      lost(
        await race(c, (q) => q.query(`INSERT INTO workbook_releases (programme_id, activity_id, cohort_id, version_id, done_policy, assignment_id) VALUES ($1, $2, $3, $4, 'submit', $5)`, [ASCEND, a, x.cohort, v, other]),
          (q) => q.query(`UPDATE assignments SET requires_review = true WHERE id = $1`, [other])),
        rule,
      );
      // An ordinary task is nobody's business here.
      const ordinary = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}` });
      await c.query(`UPDATE assignments SET due_on = '2030-01-01', active = false, requires_review = false, cohort_id = NULL WHERE id = $1`, [ordinary]);
    } finally {
      await x.finish();
    }
  });
});

test("an ordinary task has no workbook answers; its attempts work as before", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-ordinary");
    try {
      const rule = "workbook_submission_rules";
      const p = await x.person("a");
      const w = await x.workbook("submit");
      const task = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}`, requires_review: false });
      x.f.defer(`DELETE FROM assignment_submissions WHERE assignment_id = $1`, [task]);
      const row = { assignment_id: task, programme_id: ASCEND, enrolment_id: p.enrolment };
      for (const values of [{ answers: {} }, { revision: 1 }, { submit_key: randomUUID() }, { activity_version_id: w.version }]) {
        await assert.rejects(x.insert("assignment_submissions", { ...row, ...values }), refused(rule, /ordinary/), JSON.stringify(Object.keys(values)));
      }
      const id = await x.insert("assignment_submissions", row);
      const set = (assignments: string) => c.query(`UPDATE assignment_submissions SET ${assignments} WHERE id = $1`, [id]);
      await assert.rejects(set("answers = '{}'::jsonb"), refused(rule, /ordinary/));
      await assert.rejects(set("revision = revision + 1"), refused(rule, /ordinary/));
      await set("body = 'Invented'");
      await set("body = 'Invented again', link_url = 'https://example.test'");
      const file = await x.f.row("files", { bucket: "documents", object_key: `evidence/${x.t}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await x.f.row("assignment_submission_files", { submission_id: id, file_id: file });
      await set("status = 'submitted', submitted_at = now()");
      await assert.rejects(set("answers = '{}'::jsonb"), refused(rule), "nor after submitting");
      await set("status = 'changes_requested', decided_at = now(), feedback = 'Invented'");
    } finally {
      await x.finish();
    }
  });
});

test("a workbook attempt: a draft on a published version of its activity, saved one revision at a time", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-draft");
    try {
      const rule = "workbook_submission_rules";
      const p = await x.person("a");
      const w = await x.workbook("submit");
      const other = await x.workbook("submit");
      const unpublished = await x.version(w.activity, { publish: false });
      const bad: Array<[string, Record<string, unknown>, RegExp]> = [
        ["no version", { activity_version_id: null }, /version/],
        ["a draft version", { activity_version_id: unpublished }, /version/],
        ["another activity's version", { activity_version_id: other.version }, /version/],
        ["text in the body", { body: "Invented" }, /body/],
        ["a link", { link_url: "https://example.test" }, /body/],
        ["a revision ahead", { revision: 2 }, /revision/],
        ["a key", { submit_key: randomUUID() }, /key/],
        ["submitted at once", { status: "submitted", submitted_at: daysFromNow(0), submit_key: randomUUID() }, /draft/],
      ];
      for (const [why, values, message] of bad) await assert.rejects(x.draft(p, w, answersOf(), values), refused(rule, message), why);
      await assert.rejects(x.draft(p, w, ["yes"]), refused(rule, /object/), "answers are an object");
      const huge = answersOf("x".repeat(1024 * 1024));
      await assert.rejects(x.draft(p, w, huge), (e: PgError) => refused(rule, /object/)(e) && !JSON.stringify(e).includes("xxxx"), "too large, and the text is not in the error");

      const id = await x.draft(p, w);
      const set = (assignments: string, params: unknown[] = []) => c.query(`UPDATE assignment_submissions SET ${assignments} WHERE id = $1`, [id, ...params]);
      await x.saveDraft(id, answersOf("Invented second"));
      await assert.rejects(set(`answers = '{"why": "lost"}'::jsonb`), refused(rule, /revision/), "no new revision");
      await assert.rejects(set("revision = revision + 2"), refused(rule, /revision/));
      await assert.rejects(set("revision = revision - 1"), refused(rule, /revision/));
      // What the old assignment page writes (lib/assignments.ts saveDraft): text, or nothing at all.
      await assert.rejects(set("body = 'Invented', updated_at = now()"), refused(rule), "the old page's save");
      await assert.rejects(set("body = NULL, link_url = NULL, updated_at = now()"), refused(rule, /revision/), "the old page's empty save");
      await assert.rejects(set("body = 'Invented', revision = revision + 1"), refused(rule, /body/));
      await assert.rejects(set("activity_version_id = $2, revision = revision + 1", [unpublished]), refused(rule, /version/));
      // Her own choice to move to a newer version, although the release still pins the old one.
      await x.publish(unpublished);
      await set("activity_version_id = $2, revision = revision + 1", [unpublished]);

      // A key is left on a draft only inside the submitting transaction.
      const key = "workbook_submit_key_used";
      await assert.rejects(set("submit_key = $2, revision = revision + 1", [randomUUID()]), refused(key), "committed alone");
      await c.query("BEGIN");
      await set("submit_key = $2, revision = revision + 1", [randomUUID()]);
      await c.query("ROLLBACK");

      // No file unless the version asks for one.
      const file = await x.f.row("files", { bucket: "documents", object_key: `evidence/${x.t}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await assert.rejects(c.query(`INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)`, [id, file]), refused("workbook_attempt_without_files"));
      const task = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}` });
      x.f.defer(`DELETE FROM assignment_submissions WHERE assignment_id = $1`, [task]);
      const ordinary = await x.insert("assignment_submissions", { assignment_id: task, programme_id: ASCEND, enrolment_id: p.enrolment });
      const evidence = await x.f.row("assignment_submission_files", { submission_id: ordinary, file_id: file });
      await assert.rejects(c.query(`UPDATE assignment_submission_files SET submission_id = $2 WHERE id = $1`, [evidence, id]), refused("workbook_attempt_without_files"), "nor moved onto it");
      const plain = definition();
      const asks = { ...plain, parts: [...plain.parts, { id: "evidence", title: { en: "Invented" }, blocks: [{ id: "photo", type: "upload", label: { en: "Invented" } }] }] };
      const activity = await x.activity("submit");
      const version = await x.version(activity, { definition: asks });
      const open = await x.draft(p, { activity, version, cohort: x.cohort, policy: "submit", ...(await x.release(activity, version, "submit")) });
      const kept = await x.f.row("assignment_submission_files", { submission_id: open, file_id: await x.f.row("files", { bucket: "documents", object_key: `evidence/${x.t}-2.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" }) });
      assert.ok(kept, "a version with an upload block takes one");

      // The start is open only while the release is.
      const soon = await x.workbook("submit", { opensAt: later() });
      await assert.rejects(x.draft(p, soon), refused(rule, /not open/));
      const stopped = await x.workbook("submit", { stopped: true });
      await assert.rejects(x.draft(p, stopped), refused("assignment_submission_rules"), "the task is closed too");
      await x.draft(p, other, {}); // nothing answered yet
      await x.stop(other);
      const draftOfOther = (await c.query(`SELECT id FROM assignment_submissions WHERE assignment_id = $1`, [other.assignment])).rows[0].id;
      await assert.rejects(x.saveDraft(draftOfOther, answersOf()), refused(rule, /not open/), "stopped: the draft stays as it is");
      await c.query(`DELETE FROM assignment_submissions WHERE id = $1`, [draftOfOther]);
    } finally {
      await x.finish();
    }
  });
});

test("submitting: answers and a key, once, then nothing it holds changes", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-submit");
    try {
      const rule = "workbook_submission_rules";
      const p = await x.person("a");
      const w = await x.workbook("submit");
      const id = await x.draft(p, w, {});
      const set = (assignments: string, params: unknown[] = [], on: Client = c) => on.query(`UPDATE assignment_submissions SET ${assignments} WHERE id = $1`, [id, ...params]);
      const sent = "status = 'submitted', submitted_at = now()";
      await assert.rejects(set(sent), refused(rule), "direct SQL without a key (S8)");
      await assert.rejects(set(`${sent}, submit_key = $2`, [randomUUID()]), refused(rule, /answers/), "nothing answered");
      await set("answers = NULL, revision = revision + 1");
      await assert.rejects(set(`${sent}, submit_key = $2`, [randomUUID()]), refused(rule, /answers/), "no answers at all");
      await x.saveDraft(id, answersOf());
      await assert.rejects(set(sent), refused(rule, /key/), "answers, no key");
      await assert.rejects(set(`${sent}, submit_key = $2, revision = revision + 2`, [randomUUID()]), refused(rule, /revision/));
      await assert.rejects(set(`${sent}, submit_key = $2, body = 'Invented'`, [randomUUID()]), refused(rule, /body/));

      // The path with review: the key first, on the draft, then the approval's own change of status, in one transaction.
      const key = randomUUID();
      await c.query("BEGIN");
      await set("submit_key = $2, answers = $3, revision = revision + 1", [key, JSON.stringify(answersOf("Invented final"))]);
      await set(`${sent}, submitted_by_user_id = $2`, [p.user]);
      await c.query("COMMIT");
      const row = (await c.query(`SELECT status, revision, submit_key, answers FROM assignment_submissions WHERE id = $1`, [id])).rows[0];
      assert.deepEqual(row, { status: "submitted", revision: 3, submit_key: key, answers: answersOf("Invented final") });

      const v2 = await x.version(w.activity);
      for (const [change, params] of [["answers = '{}'::jsonb", []], ["revision = revision + 1", []], ["submit_key = $2", [randomUUID()]], ["submit_key = NULL", []], ["activity_version_id = $2", [v2]]] as const) {
        await assert.rejects(set(change, [...params]), refused(rule, /submitted/), change);
      }
      await assert.rejects(c.query(`DELETE FROM assignment_submissions WHERE id = $1`, [id]), refused("assignment_submission_rules"));

      // The same key cannot send a second attempt.
      const q = await x.person("b");
      const second = await x.draft(q, w);
      await assert.rejects(x.submit(q, second, c, key), (e: PgError) => e.constraint === "assignment_submissions_submit_key_uq");
      await x.submit(q, second); // revision unchanged: the state alone moves

      // With review: a decision after the release closed, and the answers are still hers as she sent them.
      const r = await x.workbook("approve");
      const third = await x.draft(p, r);
      await x.submit(p, third);
      await x.stop(r);
      await assert.rejects(c.query(`UPDATE assignment_submissions SET status = 'approved', decided_at = now(), answers = '{}'::jsonb WHERE id = $1`, [third]), refused(rule));
      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Invented' WHERE id = $1`, [third]);
      await assert.rejects(x.draft(p, r, answersOf(), { attempt: 2 }), refused("assignment_submission_rules"), "no new attempt at a closed one");
      const s = await x.workbook("approve");
      await x.submit(p, await x.draft(p, s));
      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Invented' WHERE assignment_id = $1`, [s.assignment]);
      await x.draft(p, s, answersOf("Invented next"), { attempt: 2 });

      // Paused people save and submit; closed enrolments do not.
      const t = await x.workbook("submit");
      await x.setStatus(p, "paused");
      const paused = await x.draft(p, t);
      await x.saveDraft(paused, answersOf("Invented while paused"));
      await x.setStatus(p, "withdrawn");
      await assert.rejects(x.submit(p, paused), refused("assignment_submission_rules"));
      await x.setStatus(p, "active");
      await x.submit(p, paused);
    } finally {
      await x.finish();
    }
  });
});

test("two writers at once: one wins, the other is told", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-race");
    try {
      const rule = "workbook_submission_rules";
      const p = await x.person("a");
      const ready = async () => {
        const w = await x.workbook("submit");
        return { w, id: await x.draft(p, w) };
      };
      const status = async (id: string) => (await c.query(`SELECT status, revision, answers FROM assignment_submissions WHERE id = $1`, [id])).rows[0];
      const save = (id: string, revision: number, why: string) => (q: Client) => q.query(`UPDATE assignment_submissions SET answers = $2, revision = $3 WHERE id = $1`, [id, JSON.stringify(answersOf(why)), revision]);

      // Submit against stop, both orders.
      let k = await ready();
      lost(await race(c, (q) => x.stop(k.w, q), (q) => x.submit(p, k.id, q)), rule, /not open/);
      assert.equal((await status(k.id)).status, "draft");
      k = await ready();
      assert.equal(await race(c, (q) => x.submit(p, k.id, q), async (q) => {
        await q.query("BEGIN");
        await x.stop(k.w, q);
        await q.query("COMMIT");
      }), "done", "sent just before the stop: it counts, and the release closes after it");
      assert.equal((await status(k.id)).status, "submitted");

      // Submit against withdrawal, both orders.
      k = await ready();
      lost(await race(c, (q) => x.setStatus(p, "withdrawn", q), (q) => x.submit(p, k.id, q)), rule, /enrolment/);
      assert.equal((await status(k.id)).status, "draft");
      await x.setStatus(p, "active");
      assert.equal(await race(c, (q) => x.submit(p, k.id, q), (q) => x.setStatus(p, "withdrawn", q)), "done");
      assert.equal((await status(k.id)).status, "submitted");
      await x.setStatus(p, "active");

      // Two saves made from the same revision; two submits; a save against a submit.
      k = await ready();
      lost(await race(c, save(k.id, 1, "Invented A"), save(k.id, 1, "Invented B")), rule, /revision/);
      assert.deepEqual(await status(k.id), { status: "draft", revision: 1, answers: answersOf("Invented A") });
      lost(await race(c, (q) => x.submit(p, k.id, q), save(k.id, 2, "Invented C")), rule, /submitted/);
      k = await ready();
      lost(await race(c, (q) => x.submit(p, k.id, q), (q) => x.submit(p, k.id, q)), "assignment_submission_rules");
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM assignment_submissions WHERE assignment_id = $1`, [k.w.assignment])).rows[0].n, 1);

      // A first attempt against the stop.
      const w = await x.workbook("submit");
      lost(await race(c, (q) => x.stop(w, q), (q) => q.query(`INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, activity_version_id, answers) VALUES ($1, $2, $3, $4, '{}')`, [w.assignment, ASCEND, p.enrolment, w.version])), "assignment_submission_rules");
    } finally {
      await x.finish();
    }
  });
});

test("progress: released, open, one revision at a time, and parts only grow", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-progress");
    try {
      const rule = "workbook_progress_rules";
      const p = await x.person("a");
      const w = await x.workbook("confirm");
      const more = await x.newCohort("more");
      const elsewhere = await x.person("b", { cohortId: more });
      await assert.rejects(x.start(elsewhere, w), refused(rule, /not released/), "another cohort's activity");
      await assert.rejects(x.start(p, await x.workbook("confirm", { opensAt: later() })), refused(rule, /not open/));
      await assert.rejects(x.start(p, await x.workbook("confirm", { stopped: true })), refused(rule, /not open/));
      const unpublished = await x.version(w.activity, { publish: false });
      await assert.rejects(x.start(p, w, { version_id: unpublished }), refused(rule, /published/));
      await assert.rejects(x.start(p, w, { revision: 2 }), refused(rule, /revision/));

      const id = await x.start(p, w, { parts: '["seen"]' });
      const set = (assignments: string, params: unknown[] = []) => c.query(`UPDATE workbook_progress SET revision = revision + 1, ${assignments} WHERE id = $1`, [id, ...params]);
      await set(`parts = '["start", "seen"]', resume = '{"part": "think"}'`);
      await assert.rejects(set(`parts = '["start"]'`), refused(rule, /grow/));
      await assert.rejects(c.query(`UPDATE workbook_progress SET resume = '{}' WHERE id = $1`, [id]), refused(rule, /revision/));
      await assert.rejects(c.query(`UPDATE workbook_progress SET revision = revision + 2 WHERE id = $1`, [id]), refused(rule, /revision/));
      await assert.rejects(set("started_at = NULL"), refused(rule, /start/));
      await assert.rejects(set("enrolment_id = $2", [elsewhere.enrolment]), refused(rule, /keeps/));
      const other = await x.workbook("confirm");
      await assert.rejects(set("activity_id = $2, version_id = $3", [other.activity, other.version]), refused(rule, /keeps/));

      // What she has started is kept; a row that holds only an exemption may go.
      await assert.rejects(c.query(`DELETE FROM workbook_progress WHERE id = $1`, [id]), refused(rule, /kept/));
      const unstarted = await x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: p.enrolment, activity_id: other.activity, exempt_at: daysFromNow(0), exempt_by_user_id: x.admin, exempt_reason: "Invented" });
      await c.query(`DELETE FROM workbook_progress WHERE id = $1`, [unstarted]);

      // Two devices.
      const at = (await c.query(`SELECT revision FROM workbook_progress WHERE id = $1`, [id])).rows[0].revision as number;
      const save = (part: string) => (q: Client) => q.query(`UPDATE workbook_progress SET resume = $2, revision = $3 WHERE id = $1`, [id, JSON.stringify({ part }), at + 1]);
      lost(await race(c, save("start"), save("think")), rule, /revision/);

      // Done: only where nothing is handed in, and what was confirmed keeps its wording.
      await assert.rejects(set("version_id = $2", [unpublished]), refused(rule, /published/));
      await x.publish(unpublished);
      await set("version_id = $2", [unpublished]);
      await set("done_at = now()");
      await assert.rejects(set("version_id = $2", [w.version]), refused(rule, /finished/));
      for (const change of ["done_at = NULL", "done_at = now() + interval '1 minute'"]) await assert.rejects(set(change), refused(rule, /confirmed once/), change);
      await assert.rejects(set("done_at = NULL, version_id = $2", [w.version]), refused(rule, /confirmed once/), "nor as a way back to another version");
      await set("exempt_at = now(), exempt_by_user_id = $2, exempt_reason = 'Invented'", [x.admin]); // finished people can be exempted
      await set("exempt_at = NULL, exempt_by_user_id = NULL, exempt_reason = NULL");
      await set(`resume = '{"part": "seen"}'`); // and may read on
      const task = await x.workbook("submit");
      await assert.rejects(x.start(p, task, { done_at: daysFromNow(0) }), refused(rule, /submission/));

      // Stopped, or closed with the enrolment: nothing more is written.
      await x.setStatus(p, "paused");
      await set(`resume = '{"part": "start"}'`);
      for (const status of ["completed", "withdrawn"]) {
        await x.setStatus(p, status);
        await assert.rejects(set("resume = '{}'"), refused(rule, /enrolment/), status);
      }
      await x.setStatus(p, "active");
      lost(await race(c, (q) => x.setStatus(p, "withdrawn", q), (q) => q.query(`UPDATE workbook_progress SET revision = revision + 1 WHERE id = $1`, [id])), rule, /enrolment/);
      await x.setStatus(p, "active");
      lost(await race(c, (q) => x.stop(w, q), (q) => q.query(`UPDATE workbook_progress SET revision = revision + 1 WHERE id = $1`, [id])), rule, /not open/);

      // Moved to a cohort with its own release: the progress goes along.
      await x.release(w.activity, w.version, "confirm", { cohort: more });
      await c.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [p.enrolment, more]);
      await set(`resume = '{"part": "think"}'`);
    } finally {
      await x.finish();
    }
  });
});

test("a started person keeps her version; she may move it herself until she has submitted", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-move");
    try {
      const rule = "workbook_progress_rules";
      const p = await x.person("a");
      const w = await x.workbook("approve");
      const id = await x.start(p, w);
      const attempt = await x.draft(p, w);
      const v2 = await x.version(w.activity);
      await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);
      assert.equal((await c.query(`SELECT version_id FROM workbook_progress WHERE id = $1`, [id])).rows[0].version_id, w.version, "the release's new version moves nobody");
      const move = (version: string) => (q: Client) => q.query(`UPDATE workbook_progress SET version_id = $2, revision = revision + 1 WHERE id = $1`, [id, version]);
      await move(v2)(c);
      await move(w.version)(c);
      lost(await race(c, (q) => x.submit(p, attempt, q), move(v2)), rule, /submitted/);
      await c.query(`UPDATE workbook_progress SET revision = revision + 1, resume = '{"part": "start"}' WHERE id = $1`, [id]); // reading on is fine
      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Invented' WHERE id = $1`, [attempt]);
      await move(v2)(c); // sent back: she may choose again
    } finally {
      await x.finish();
    }
  });
});

test("an exemption: a person and a reason, before opening or after closing, only where the activity is released", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-exempt");
    try {
      const rule = "workbook_progress_rules";
      const p = await x.person("a");
      const exempt = (w: Workbook, values: Record<string, unknown> = {}, who = p) =>
        x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: who.enrolment, activity_id: w.activity, exempt_at: daysFromNow(0), exempt_by_user_id: x.admin, exempt_reason: "Invented reason", ...values });
      const soon = await x.workbook("submit", { opensAt: later() });
      await assert.rejects(exempt(soon, { exempt_by_user_id: null }), refused(rule, /person and a reason/));
      for (const blank of ["  ", "\t\n"]) await assert.rejects(exempt(soon, { exempt_reason: blank }), refused(rule, /person and a reason/));
      const id = await exempt(soon);
      await exempt(await x.workbook("confirm", { stopped: true }));
      const a = await x.activity("confirm");
      await assert.rejects(exempt({ ...soon, activity: a }), refused(rule, /not released/));
      const gone = await x.person("b");
      await x.setStatus(gone, "withdrawn");
      await assert.rejects(exempt(soon, {}, gone), refused(rule, /enrolment/));
      const finished = await x.person("c");
      await x.setStatus(finished, "completed");
      await exempt(soon, {}, finished);

      // Lifted again, with nobody's name left on it, and it opens no other door.
      await assert.rejects(c.query(`UPDATE workbook_progress SET exempt_at = NULL, exempt_reason = NULL, revision = revision + 1 WHERE id = $1`, [id]), (e: PgError) => e.constraint === "workbook_progress_exempt_check");
      await c.query(`UPDATE workbook_progress SET exempt_at = NULL, exempt_by_user_id = NULL, exempt_reason = NULL, revision = revision + 1 WHERE id = $1`, [id]);
      await c.query(`UPDATE workbook_progress SET exempt_at = now(), exempt_by_user_id = $2, exempt_reason = 'Invented', revision = revision + 1 WHERE id = $1`, [id, x.admin]);
      await assert.rejects(c.query(`UPDATE workbook_progress SET started_at = now(), version_id = $2, exempt_reason = 'Other', revision = revision + 1 WHERE id = $1`, [id, soon.version]), refused(rule, /not open/));
      await assert.rejects(c.query(`UPDATE workbook_progress SET revision = revision + 1 WHERE id = $1`, [id]), refused(rule, /not open/), "a change of nothing is not an exemption");
      // The name goes only with the login.
      await assert.rejects(c.query(`UPDATE workbook_progress SET exempt_by_user_id = NULL WHERE id = $1`, [id]), refused(rule, /revision/));
    } finally {
      await x.finish();
    }
  });
});

test("private notes and saved copies: only the participant's own login, and never moved", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-private");
    try {
      const rule = "workbook_private_rules";
      const [p, q] = [await x.person("a"), await x.person("b")];
      const w = await x.workbook("submit");
      await assert.rejects(x.note(p, w, "Invented", { user_id: q.user }), refused(rule, /participant/));
      await assert.rejects(x.note(p, w, "Invented", { user_id: x.admin }), refused(rule, /participant/));
      await assert.rejects(x.savedCopy(p, w, {}, { user_id: x.admin }), refused(rule, /participant/));
      const unpublished = await x.version(w.activity, { publish: false });
      await assert.rejects(x.note(p, w, "Invented", { version_id: unpublished }), refused(rule, /published/));
      await assert.rejects(x.savedCopy(p, w, {}, { version_id: unpublished }), refused(rule, /published/));
      await assert.rejects(x.note(p, w, "Invented", { revision: 2 }), refused(rule, /revision/));

      // Sizes; the text of a refused row is in no part of the error.
      const tooLong = "x".repeat(20_001);
      await assert.rejects(x.note(p, w, tooLong), (e: PgError) => refused(rule, /long/)(e) && !JSON.stringify(e).includes("xxxx"));
      await x.note(p, w, "é".repeat(20_000), { block_id: "exactly" });
      await assert.rejects(x.savedCopy(p, w, { why: "x".repeat(1024 * 1024) }), (e: PgError) => refused(rule, /object/)(e) && !JSON.stringify(e).includes("xxxx"));
      await assert.rejects(x.savedCopy(p, w, []), refused(rule, /object/));

      const id = await x.note(p, w);
      const copy = await x.savedCopy(p, w);
      const note = (assignments: string, params: unknown[] = []) => c.query(`UPDATE workbook_notes SET revision = revision + 1, ${assignments} WHERE id = $1`, [id, ...params]);
      const copied = (assignments: string, params: unknown[] = []) => c.query(`UPDATE workbook_saved_copies SET ${assignments} WHERE id = $1`, [copy, ...params]);
      await note("body = 'Invented second'");
      const other = await x.workbook("submit");
      const v2 = unpublished;
      await x.publish(v2);
      const moves: Array<[string, unknown[]]> = [["user_id = $2", [q.user]], ["enrolment_id = $2", [q.enrolment]], ["activity_id = $2, version_id = $3", [other.activity, other.version]], ["version_id = $2", [v2]], ["block_id = $2", ["why"]], ["id = $2", [randomUUID()]]];
      for (const [change, params] of moves) {
        await assert.rejects(note(change, params), refused(rule, /keeps/), `note: ${change}`);
        await assert.rejects(copied(change, params), refused(rule, /keeps/), `copy: ${change}`);
      }
      await assert.rejects(copied("kind = 'note', block_id = 'why'"), refused(rule, /keeps/));
      await assert.rejects(c.query(`UPDATE workbook_notes SET body = 'Invented lost' WHERE id = $1`, [id]), refused(rule, /revision/));
      lost(await race(c, (z) => z.query(`UPDATE workbook_notes SET body = 'A', revision = 3 WHERE id = $1`, [id]), (z) => z.query(`UPDATE workbook_notes SET body = 'B', revision = 3 WHERE id = $1`, [id])), rule, /revision/);

      // Written while she is being withdrawn: it waits, and is refused.
      lost(await race(c, (z) => x.setStatus(p, "withdrawn", z), (z) => z.query(`UPDATE workbook_notes SET body = 'C', revision = 4 WHERE id = $1`, [id])), rule, /enrolment/);
      await x.setStatus(p, "active");

      // Two devices write the first note of one question.
      const third = await x.workbook("submit");
      const first = (z: Client) => z.query(`INSERT INTO workbook_notes (id, user_id, programme_id, enrolment_id, activity_id, version_id, block_id, body) VALUES ($1, $2, $3, $4, $5, $6, 'own-note', 'Invented')`, [randomUUID(), p.user, ASCEND, p.enrolment, third.activity, third.version]);
      assert.equal(((await race(c, first, first)) as PgError).constraint, "workbook_notes_current_uq");

      // A new note needs an open activity. An existing one is hers to change after it closed, and her saved copies are kept then too.
      await assert.rejects(x.note(p, await x.workbook("confirm", { opensAt: later() })), refused(rule, /not open/));
      await x.stop(w);
      await assert.rejects(x.note(p, w, "Invented", { block_id: "late" }), refused(rule, /not open/));
      await note("body = 'Invented after the stop'");
      await x.savedCopy(p, w);
      await x.stop(other);
      lost(await race(c, (z) => x.stop(third, z), (z) => z.query(`INSERT INTO workbook_notes (id, user_id, programme_id, enrolment_id, activity_id, version_id, block_id, body) VALUES ($1, $2, $3, $4, $5, $6, 'late', 'Invented')`, [randomUUID(), p.user, ASCEND, p.enrolment, third.activity, third.version])), rule, /not open/);

      // Finished the programme: her notes are still hers to write. Withdrawn: read and empty, nothing else.
      await x.setStatus(p, "completed");
      await note("body = 'Invented after completing'");
      await x.setStatus(p, "withdrawn");
      await assert.rejects(note("body = 'Invented'"), refused(rule, /enrolment/));
      await assert.rejects(copied(`payload = '{"why": "Invented"}'`), refused(rule, /enrolment/));
      await assert.rejects(x.savedCopy(p, w), refused(rule, /enrolment/));
      await assert.rejects(note("deleted_at = now()"), refused(rule, /keeps no text/));
      await note("body = '', deleted_at = now()");
      await copied("resolved_at = now()");
      await copied("payload = '{}'");
      assert.deepEqual((await c.query(`SELECT body, revision, deleted_at IS NOT NULL AS gone FROM workbook_notes WHERE id = $1`, [id])).rows[0], { body: "", revision: 6, gone: true });

      // A new login on the same profile does not take over what the old one wrote.
      const second = await x.f.user("member", "new-login");
      const again = await x.workbook("submit");
      const mine = await x.note(q, again);
      const whole = async () => (await c.query(`SELECT * FROM workbook_notes WHERE id = $1`, [mine])).rows[0];
      const before = await whole();
      const move = `UPDATE ascend_participants SET user_id = $2 WHERE id = $1`;
      await assert.rejects(c.query(move, [q.participant, second]), refused("ascend_login_fixed", /keeps it/));
      // A login replaced before that rule: it still inherits nothing.
      await beforeTheRule(c, move, [q.participant, second]);
      // The old login's note neither stands in the way of the new one's nor shows that it exists.
      const moved = { ...q, user: second };
      await x.note(moved, again, "Invented by the new login");
      await assert.rejects(x.note(moved, again, "Invented twice"), (e: PgError) => e.constraint === "workbook_notes_current_uq", "one current note per author and question");
      assert.deepEqual(await whole(), before, "the old login's note is as it was");
      await assert.rejects(c.query(`UPDATE workbook_notes SET body = 'Invented', revision = revision + 1 WHERE id = $1`, [mine]), refused(rule, /participant/));
      await c.query(`UPDATE workbook_notes SET body = '', deleted_at = now(), revision = revision + 1 WHERE id = $1`, [mine]);
    } finally {
      await x.finish();
    }
  });
});

test("no refused write repeats her words in the error", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-words");
    try {
      const secret = "INVENTED-SECRET words";
      const silent = async (why: string, write: Promise<unknown>, constraint?: string) => {
        const e = await write.then(() => assert.fail(`${why}: accepted`), (err: PgError) => err);
        assert.ok(!`${e.message} ${JSON.stringify(e)}`.includes("INVENTED-SECRET"), `${why}: ${e.code} ${e.constraint} ${e.message}`);
        if (constraint) assert.equal(e.constraint, constraint, `${why}: ${e.message}`);
      };
      const [p, q] = [await x.person("a"), await x.person("b")];
      const w = await x.workbook("approve");
      const payload = { why: secret };
      const rows = {
        workbook_notes: { id: await x.note(p, w, secret), add: (v: Record<string, unknown>) => x.note(q, w, secret, v) },
        workbook_saved_copies: { id: await x.savedCopy(p, w, payload), add: (v: Record<string, unknown>) => x.savedCopy(q, w, payload, v) },
        assignment_submissions: { id: await x.draft(p, w, payload), add: (v: Record<string, unknown>) => x.draft(q, w, payload, v) },
      };

      // Every column that must not be empty, new row and existing row, so a column added later is met here too.
      for (const [table, { id, add }] of Object.entries(rows)) {
        const { rows: columns } = await c.query(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO'`, [table]);
        assert.ok(columns.length > 8, table);
        for (const { name } of columns) {
          await silent(`${table}.${name} empty, new`, add({ [name]: null }));
          const step = table === "workbook_saved_copies" || name === "revision" ? "" : ", revision = revision + 1";
          await silent(`${table}.${name} empty, changed`, c.query(`UPDATE ${table} SET ${name} = NULL${step} WHERE id = $1`, [id]));
        }
      }
      // A row that points at nothing: the foreign keys name ids only.
      for (const { add } of [rows.workbook_notes, rows.workbook_saved_copies, rows.assignment_submissions]) await silent("no such enrolment", add({ enrolment_id: randomUUID() }));

      // The CHECKs, under their own names.
      const { add: addCopy } = rows.workbook_saved_copies;
      for (const values of [{ kind: "draft" }, { kind: "note" }, { kind: null }]) await silent(`copy ${JSON.stringify(values)}`, addCopy(values), "workbook_saved_copies_kind_check");
      for (const reason of ["conflict", null]) await silent(`copy, reason ${reason}`, addCopy({ reason }), "workbook_saved_copies_reason_check");
      await silent("copy of nothing", addCopy({ payload: null }), "workbook_private_rules");
      const { id: draft, add: addDraft } = rows.assignment_submissions;
      const attempt = (assignments: string) => c.query(`UPDATE assignment_submissions SET ${assignments} WHERE id = $1`, [draft]);
      await silent("draft with a submission date", addDraft({ submitted_at: daysFromNow(0) }), "assignment_submissions_submitted_check");
      await silent("decided at birth", addDraft({ decided_at: daysFromNow(0) }), "assignment_submissions_decided_check");
      await silent("attempt 51", addDraft({ attempt: 51 }));
      await silent("status sent", addDraft({ status: "sent" }));
      await silent("submitted without a date", attempt(`status = 'submitted', submit_key = '${randomUUID()}'`), "assignment_submissions_submitted_check");
      await x.submit(p, draft);
      await silent("decided without a date", attempt("status = 'approved'"), "assignment_submissions_decided_check");
      await silent("decided as sent", attempt("status = 'sent', decided_at = now()"), "assignment_submissions_status_check");
      for (const name of ["status", "updated_at", "created_at"]) await silent(`submitted, ${name} empty`, attempt(`${name} = NULL`));
      // An ordinary attempt's own text: the column this migration adds does not give it away either.
      const task = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Task ${x.t}` });
      await silent("ordinary attempt, revision empty", x.insert("assignment_submissions", { assignment_id: task, programme_id: ASCEND, enrolment_id: p.enrolment, body: secret, revision: null }), "workbook_submission_rules");
      // Keys that are taken.
      await silent("a note with a used id", rows.workbook_notes.add({ id: rows.workbook_notes.id }), "workbook_notes_pkey");
      await silent("a second current note", x.note(p, w, secret), "workbook_notes_current_uq");
    } finally {
      await x.finish();
    }
  });
});

test("an enrolment with workbook records is kept, and the refusal does not say which records", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-kept");
    try {
      const w = await x.workbook("confirm");
      const remove = (enrolment: string) => c.query(`DELETE FROM programme_enrolments WHERE id = $1`, [enrolment]);
      const said = new Set<string>();
      for (const [label, work] of [["read", x.start], ["wrote", x.note], ["kept", x.savedCopy]] as const) {
        const p = await x.person(label);
        await work(p, w);
        await assert.rejects(remove(p.enrolment), (e: PgError & { table?: string }) => {
          refused("workbook_enrolment_kept")(e);
          said.add(`${e.message} ${e.detail} ${e.table}`);
          return true;
        });
      }
      assert.equal(said.size, 1, [...said].join("\n"));
      await remove((await x.person("empty")).enrolment);
    } finally {
      await x.finish();
    }
  });
});

test("an enrolment with workbook records is not handed to another person", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wbg-person");
    try {
      const rule = "workbook_enrolment_person_fixed";
      const w = await x.workbook("confirm");
      const spare = await x.person("spare", { enrol: false });
      const hand = (enrolment: string, to: string, on: Client = c) => on.query(`UPDATE programme_enrolments SET ascend_participant_id = $2 WHERE id = $1`, [enrolment, to]);
      const [read, wrote, kept] = [await x.person("a"), await x.person("b"), await x.person("c")];
      await x.start(read, w);
      await x.note(wrote, w);
      await x.savedCopy(kept, w);
      for (const p of [read, wrote, kept]) await assert.rejects(hand(p.enrolment, spare.participant), refused(rule));
      const racing = await x.person("d");
      lost(await race(c, (q) => q.query(`INSERT INTO workbook_progress (programme_id, enrolment_id, activity_id, version_id, started_at) VALUES ($1, $2, $3, $4, now())`, [ASCEND, racing.enrolment, w.activity, w.version]), (q) => hand(racing.enrolment, spare.participant, q)), rule);
      const fresh = await x.person("e");
      await hand(fresh.enrolment, spare.participant); // no records: a wrong entry can be put right
    } finally {
      await x.finish();
    }
  });
});
