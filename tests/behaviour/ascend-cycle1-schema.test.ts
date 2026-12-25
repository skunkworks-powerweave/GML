// ASCEND cycle 1 in the database (migration 0058, _post/033; spec 175), written to directly: usernames, one-time codes,
// the fixed login and staff reviews. All people and texts are invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { needsDatabase, withClient } from "./_harness.js";
import { ASCEND, daysFromNow, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

const skip = needsDatabase();
type World = Awaited<ReturnType<typeof workbookWorld>>;
const violates = (constraint: string) => (e: { constraint?: string }) => e.constraint === constraint;

// remove-0058.sql is run by hand on a disposable copy, never by a test: it alters tables other test files are using.
test("remove-0058.sql names every table, column, function, trigger and ledger row that 0058 and _post/033 added", () => {
  const read = (path: string) => readFileSync(resolve(fileURLToPath(import.meta.url), "../../..", path), "utf8");
  const remove = read("specs/175-ascend-cycle1/contracts/remove-0058.sql");
  const migration = read("packages/db/src/migrations/0058_ascend_cycle1.sql");
  const guards = read("packages/db/src/migrations/_post/033_ascend_cycle1_guards.sql");
  const journal = JSON.parse(read("packages/db/src/migrations/meta/_journal.json")) as { entries: Array<{ when: number; tag: string }> };
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]).sort();

  const tables = names(migration, /^CREATE TABLE "(\w+)"/gm);
  assert.deepEqual(tables, ["ascend_sign_in_codes", "workbook_reviews"]);
  assert.deepEqual(names(remove, /^DROP TABLE public\.(\w+);/gm), tables);
  assert.deepEqual(names(remove, /DROP COLUMN (\w+)/g), names(migration, /ADD COLUMN "(\w+)"/g));
  const functions = names(guards, /^CREATE OR REPLACE FUNCTION public\.(\w+)\(\)/gm);
  assert.deepEqual(names(remove, /^DROP FUNCTION IF EXISTS public\.(\w+)\(\);/gm), functions);
  assert.deepEqual(names(guards, /^REVOKE EXECUTE ON FUNCTION public\.(\w+)\(\) FROM PUBLIC;/gm), functions);
  const onExisting = [...guards.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].filter((m) => !tables.includes(m[2]!)).map((m) => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual([...remove.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].map((m) => `${m[1]} ${m[2]}`).sort(), onExisting);
  // Only additions: an older version of the application keeps running.
  assert.doesNotMatch(migration, /\bDROP\b|ALTER COLUMN|SET NOT NULL|\bDELETE FROM\b|UPDATE "/);
  assert.deepEqual([...new Set(remove.match(/\b\d{13}\b/g))], [String(journal.entries.find((e) => e.tag === "0058_ascend_cycle1")!.when)]);
});

const world = (label: string, run: (x: World) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await run(x);
    } finally {
      await x.finish();
    }
  });

const username = () => `river${String.fromCharCode(97 + randomInt(26), 97 + randomInt(26), 97 + randomInt(26))}-${randomInt(100, 1000)}`;
const name = (x: World, p: Person, value: string | null = username()) => x.c.query(`UPDATE ascend_participants SET access_id = $2 WHERE id = $1`, [p.participant, value]);
/** From a Programme Admin, who may give a first code and no renewal. */
const code = (x: World, p: Person, values: Record<string, unknown> = {}) =>
  x.insert("ascend_sign_in_codes", { participant_id: p.participant, user_id: p.user, purpose: "first", code_hash: "invented-hash", issued_by_user_id: x.admin, expires_at: daysFromNow(3), ...values });
const set = (x: World, id: string, sql: string) => x.c.query(`UPDATE ascend_sign_in_codes SET ${sql} WHERE id = $1`, [id]);

test("a username has one form, is unique, never changes, and its participant is kept", { skip }, () =>
  world("c1-name", async (x) => {
    const [a, b] = [await x.person("a"), await x.person("b")];
    for (const bad of ["River-482", "river482", "river-48", "ri-482", "river 482", ""]) await assert.rejects(name(x, a, bad), violates("ascend_participants_access_id_check"));
    const mine = username();
    await name(x, a, mine);
    await assert.rejects(name(x, b, mine), violates("ascend_participants_access_id_uq"));
    await assert.rejects(name(x, a), violates("ascend_access_id_kept"));
    await assert.rejects(name(x, a, null), violates("ascend_access_id_kept"));
    await assert.rejects(x.c.query(`DELETE FROM ascend_participants WHERE id = $1`, [a.participant]), violates("ascend_access_id_kept"));
    // Everything else of the profile still changes.
    await x.c.query(`UPDATE ascend_participants SET phone = '000', access_id = access_id WHERE id = $1`, [a.participant]);
  }));

test("a code is for the participant's own login, one at a time, and ends once", { skip }, () =>
  world("c1-code", async (x) => {
    const [a, b] = [await x.person("a"), await x.person("b")];
    await assert.rejects(code(x, a), violates("ascend_sign_in_code_rules"), "no username yet");
    await name(x, a);
    await assert.rejects(code(x, a, { user_id: b.user }), violates("ascend_sign_in_code_rules"), "somebody else's login");
    await assert.rejects(code(x, a, { issued_by_user_id: null }), violates("ascend_sign_in_code_rules"));
    await assert.rejects(code(x, a, { reserved_at: daysFromNow(0), reservation_id: randomUUID(), used_at: daysFromNow(0) }), violates("ascend_sign_in_code_rules"));
    const superAdmin = await x.f.user("super_admin", "gives");
    await assert.rejects(code(x, a, { purpose: "other", issued_by_user_id: superAdmin }), violates("ascend_sign_in_codes_purpose_check"));

    const one = await code(x, a);
    await assert.rejects(code(x, a), violates("ascend_sign_in_codes_living_uq"));
    await assert.rejects(set(x, one, "used_at = now()"), violates("ascend_sign_in_codes_end_check"), "used without being held");
    await assert.rejects(set(x, one, "expires_at = now() + interval '9 days'"), violates("ascend_sign_in_code_rules"));
    await assert.rejects(set(x, one, `user_id = '${b.user}'`), violates("ascend_sign_in_code_rules"));
    await set(x, one, "reserved_at = now(), reservation_id = gen_random_uuid()");
    await assert.rejects(set(x, one, "reservation_id = gen_random_uuid()"), violates("ascend_sign_in_code_rules"), "a second request");
    await assert.rejects(set(x, one, "cancelled_at = now()"), violates("ascend_sign_in_codes_end_check"), "cancelled while held");
    await set(x, one, "reserved_at = NULL, reservation_id = NULL"); // the service said no: free again
    await set(x, one, "reserved_at = now(), reservation_id = gen_random_uuid()");
    await set(x, one, "used_at = now()");
    for (const again of ["used_at = NULL", "used_at = NULL, uncertain_at = now()", "reserved_at = NULL, reservation_id = NULL, used_at = NULL"]) await assert.rejects(set(x, one, again), violates("ascend_sign_in_code_rules"));
    const remove = (id: string) => x.c.query(`DELETE FROM ascend_sign_in_codes WHERE id = $1`, [id]);
    await assert.rejects(remove(one), violates("ascend_sign_in_code_rules"), "the proof that the first activation is over");

    await assert.rejects(code(x, a, { purpose: "renewal" }), violates("ascend_sign_in_code_rules"), "not a Programme Admin's to give");
    await assert.rejects(code(x, a, { issued_by_user_id: b.user }), violates("ascend_sign_in_code_rules"), "nor a member's");
    const two = await code(x, a, { purpose: "renewal", issued_by_user_id: superAdmin });
    await assert.rejects(remove(two), violates("ascend_sign_in_code_rules"), "still living");
    await set(x, two, `cancelled_at = now(), cancelled_by_user_id = '${x.admin}'`);
    await remove(two);
    const old = await code(x, a, { purpose: "renewal", issued_by_user_id: superAdmin, issued_at: daysFromNow(-9), expires_at: daysFromNow(-6) });
    await set(x, old, "reserved_at = issued_at, reservation_id = gen_random_uuid()");
    await assert.rejects(remove(old), violates("ascend_sign_in_code_rules"), "run out, but its request died and may have set a password");
    await set(x, old, "reserved_at = NULL, reservation_id = NULL");
    await remove(old);

    // The row of whoever gave it is deleted: they may still know the code.
    const gone = await x.f.user("super_admin", "gone");
    const theirs = await code(x, a, { purpose: "renewal", issued_by_user_id: gone });
    await x.c.query(`DELETE FROM users WHERE id = $1`, [gone]);
    const { rows } = await x.c.query(`SELECT issued_by_user_id, cancelled_at IS NOT NULL AS ended FROM ascend_sign_in_codes WHERE id = $1`, [theirs]);
    assert.deepEqual(rows, [{ issued_by_user_id: null, ended: true }]);
  }));

test("the login can be exchanged before any work, which ends the old code, and never afterwards", { skip }, () =>
  world("c1-login", async (x) => {
    const confirm = await x.workbook("confirm");
    const submit = await x.workbook("submit");
    let n = 0;
    const spare = () => x.f.user("member", `spare${++n}`);
    const relink = async (p: Person, user: string | null) => x.c.query(`UPDATE ascend_participants SET user_id = $2 WHERE id = $1`, [p.participant, user]);

    const fresh = await x.person("fresh");
    await name(x, fresh);
    const living = await code(x, fresh);
    await relink(fresh, await spare());
    assert.ok((await x.c.query(`SELECT cancelled_at FROM ascend_sign_in_codes WHERE id = $1`, [living])).rows[0].cancelled_at);

    const held = await x.person("held");
    await name(x, held);
    const taken = await code(x, held);
    await set(x, taken, "reserved_at = now() - interval '100 seconds', reservation_id = gen_random_uuid()");
    await assert.rejects(relink(held, await spare()), violates("ascend_login_fixed"), "a code in use");
    // The request that took it has died. Nobody knows whether it set a password, so the code is uncertain, never "cancelled".
    await set(x, taken, "reserved_at = now() - interval '121 seconds'");
    await relink(held, await spare());
    const { uncertain_at, cancelled_at } = (await x.c.query(`SELECT uncertain_at, cancelled_at FROM ascend_sign_in_codes WHERE id = $1`, [taken])).rows[0];
    assert.ok(uncertain_at && !cancelled_at);

    const work: Record<string, (p: Person) => Promise<unknown>> = {
      started: (p) => x.start(p, confirm),
      note: (p) => x.note(p, confirm),
      copy: (p) => x.savedCopy(p, confirm),
      draft: (p) => x.draft(p, submit),
      baseline: (p) => x.respond(p, "baseline", 3, false),
      photo: async (p) => {
        const file = await x.f.row("files", { bucket: "documents", object_key: `test/${x.t}/photo.webp`, mime_type: "image/webp", kind: "attachment", status: "stored" });
        await x.c.query(`UPDATE ascend_participants SET photo_file_id = $2 WHERE id = $1`, [p.participant, file]);
      },
    };
    for (const [label, leave] of Object.entries(work)) {
      const p = await x.person(label);
      await leave(p);
      await assert.rejects(relink(p, await spare()), violates("ascend_login_fixed"), `${label}: exchanged`);
      await assert.rejects(relink(p, null), violates("ascend_login_fixed"), `${label}: removed`);
      await x.setStatus(p, "withdrawn");
      await assert.rejects(relink(p, null), violates("ascend_login_fixed"), `${label}: after a withdrawal`);
    }
    // An exemption alone is the staff's record, not the participant's work.
    const exempt = await x.person("exempt");
    await x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: exempt.enrolment, activity_id: confirm.activity, exempt_at: daysFromNow(0), exempt_by_user_id: x.admin, exempt_reason: "Invented" });
    await relink(exempt, null);
  }));

test("an open code ends with a change of the login or the participation; one in use goes on, and nobody else's ends", { skip }, () =>
  world("c1-ends", async (x) => {
    const login = (sql: string) => (p: Person) => x.c.query(`UPDATE users SET ${sql} WHERE id = $1`, [p.user]);
    const participant = (sql: string) => (p: Person) => x.c.query(`UPDATE ascend_participants SET ${sql} WHERE id = $1`, [p.participant]);
    const ways: Record<string, (p: Person) => Promise<unknown>> = {
      "another role": login("role = 'observer'"),
      "switched off": login("active = false"),
      "deleted": login("deleted_at = now()"),
      "the participant switched off": participant("active = false"),
      "left": (p) => x.setStatus(p, "withdrawn"),
    };
    const other = await x.person("other");
    await name(x, other);
    const untouched = await code(x, other);
    let n = 0;
    for (const [label, change] of Object.entries(ways)) {
      for (const held of [false, true]) {
        const p = await x.person(`ends${++n}`);
        await name(x, p);
        const id = await code(x, p);
        if (held) await set(x, id, "reserved_at = now(), reservation_id = gen_random_uuid()");
        await change(p);
        const { rows } = await x.c.query(`SELECT cancelled_at IS NOT NULL AS ended, cancelled_by_user_id AS by FROM ascend_sign_in_codes WHERE id = $1`, [id]);
        assert.deepEqual(rows, [{ ended: !held, by: null }], `${label}, ${held ? "in use" : "open"}`);
      }
    }
    // What leaves the way in as it is ends nothing.
    await login("role = role, active = active, deleted_at = deleted_at, name = 'Another name', last_seen_at = now()")(other);
    await participant("active = active, phone = '000'")(other);
    await x.setStatus(other, "paused");
    assert.equal((await x.c.query(`SELECT cancelled_at FROM ascend_sign_in_codes WHERE id = $1`, [untouched])).rows[0].cancelled_at, null);
  }));

test("a code that is being issued while its login is switched off ends too", { skip }, () =>
  world("c1-race", async (x) => {
    const p = await x.person("race");
    await name(x, p);
    await withClient(async (issuing) => {
      await issuing.query("BEGIN");
      await issuing.query(`SELECT 1 FROM ascend_participants WHERE id = $1 FOR NO KEY UPDATE`, [p.participant]);
      const { rows } = await issuing.query(
        `INSERT INTO ascend_sign_in_codes (participant_id, user_id, purpose, code_hash, issued_by_user_id, expires_at) VALUES ($1, $2, 'first', 'invented-hash', $3, now() + interval '3 days') RETURNING id`,
        [p.participant, p.user, x.admin],
      );
      const off = x.c.query(`UPDATE users SET active = false WHERE id = $1`, [p.user]);
      await new Promise((go) => setTimeout(go, 200));
      await issuing.query("COMMIT");
      await off;
      assert.ok((await x.c.query(`SELECT cancelled_at FROM ascend_sign_in_codes WHERE id = $1`, [rows[0].id])).rows[0].cancelled_at);
    });
  }));

test("a review is about work that was handed in, an acknowledgement about a completion, once and for good", { skip }, () =>
  world("c1-review", async (x) => {
    const [submit, other, confirm] = [await x.workbook("submit"), await x.workbook("submit"), await x.workbook("confirm")];
    const [p, q] = [await x.person("p"), await x.person("q")];
    const review = (who: Person, w: Workbook, values: Record<string, unknown>) =>
      x.insert("workbook_reviews", { programme_id: ASCEND, enrolment_id: who.enrolment, activity_id: w.activity, kind: "reviewed", reviewer_user_id: x.admin, ...values });
    const draft = await x.draft(p, submit);
    await assert.rejects(review(p, submit, { submission_id: draft }), violates("workbook_review_rules"), "a draft");
    await x.submit(p, draft);
    const before = (await x.c.query(`SELECT * FROM assignment_submissions WHERE id = $1`, [draft])).rows[0];
    await assert.rejects(review(q, submit, { submission_id: draft }), violates("workbook_review_rules"), "another participant");
    await assert.rejects(review(p, other, { submission_id: draft }), violates("workbook_review_rules"), "another activity");
    await assert.rejects(review(p, submit, { submission_id: draft, reviewer_user_id: p.user }), violates("workbook_review_rules"), "her own work");
    await assert.rejects(review(p, submit, { submission_id: draft, reviewer_user_id: null }), violates("workbook_review_rules"));
    await assert.rejects(review(p, submit, { submission_id: draft, comment: " " }), violates("workbook_reviews_comment_check"));
    await assert.rejects(review(p, submit, {}), violates("workbook_reviews_kind_check"));
    const done = await review(p, submit, { submission_id: draft, comment: "Invented words" });
    await assert.rejects(review(p, submit, { submission_id: draft }), violates("workbook_reviews_submission_uq"), "the first one counts");
    await assert.rejects(x.c.query(`UPDATE workbook_reviews SET comment = 'other' WHERE id = $1`, [done]), violates("workbook_review_rules"));
    await assert.rejects(x.c.query(`DELETE FROM workbook_reviews WHERE id = $1`, [done]), violates("workbook_review_rules"));
    assert.deepEqual((await x.c.query(`SELECT * FROM assignment_submissions WHERE id = $1`, [draft])).rows[0], before, "the submission itself is untouched");

    const seen = { kind: "acknowledged" };
    await assert.rejects(review(p, confirm, seen), violates("workbook_review_rules"), "not started");
    const row = await x.start(p, confirm);
    await assert.rejects(review(p, confirm, seen), violates("workbook_review_rules"), "started only");
    await x.c.query(`UPDATE workbook_progress SET done_at = now(), revision = revision + 1 WHERE id = $1`, [row]);
    await assert.rejects(review(p, confirm, { ...seen, comment: "Invented" }), violates("workbook_reviews_kind_check"), "no words about private text");
    await review(p, confirm, seen);
    await assert.rejects(review(p, confirm, seen), violates("workbook_reviews_acknowledged_uq"));
  }));
