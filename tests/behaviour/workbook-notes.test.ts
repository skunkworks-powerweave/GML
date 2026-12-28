// Private notes and saved copies on the ASCEND workbook (spec 174; plan E6, F8),
// against the real database: the author only, conflicts that keep both, and
// nothing of her words in any log, audit row, notice or error. All text is
// invented.

import "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { answersOf, ASCEND, beforeTheRule, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const lib = () => import("../../apps/web/src/lib/workbook/notes.ts");
const draftLib = () => import("../../apps/web/src/lib/workbook/draft.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof lib>>["saveNote"]>[0];

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

const notesOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT id, body, revision, deleted_at IS NOT NULL AS deleted, user_id FROM workbook_notes WHERE enrolment_id = $1 ORDER BY created_at, id`, [p.enrolment])).rows;
const copiesOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT id, kind, reason, payload, resolved_at IS NOT NULL AS resolved FROM workbook_saved_copies WHERE enrolment_id = $1 ORDER BY created_at, id`, [p.enrolment])).rows;

/** A request to save a note on the one note box of `w`. */
const on = (w: Workbook, id: string, body: string, baseRevision: number) => ({ id, activityId: w.activity, versionId: w.version, blockId: "own-note", body, baseRevision });

test("a note: saved, changed, repeated; the first one starts the activity; long or unstorable text is refused whole", { skip }, async () => {
  await inWorld("wbn-basic", async (x, db, c) => {
    const { saveNote } = await lib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const id = randomUUID();
    const save = (body: string, base: number, over: Record<string, unknown> = {}) => saveNote(db, her.user, { ...on(w, id, body, base), ...over });
    const code = async (r: ReturnType<typeof save>) => ((await r) as { error?: string }).error;

    // Nothing to keep yet.
    assert.deepEqual(await save("", 0), { ok: true, id, revision: 0 });
    assert.deepEqual(await notesOf(c, her), []);
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_progress WHERE enrolment_id = $1`, [her.enrolment])).rows[0].n, 0);

    assert.deepEqual(await save("Invented first", 0), { ok: true, id, revision: 1 });
    assert.deepEqual(await save("Invented first", 0), { ok: true, id, revision: 1 }, "the same request again");
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_progress WHERE enrolment_id = $1 AND started_at IS NOT NULL`, [her.enrolment])).rows[0].n, 1);
    assert.deepEqual(await save("Invented second", 1), { ok: true, id, revision: 2 });
    assert.deepEqual(await save("Invented second", 1), { ok: true, id, revision: 2 }, "its answer was lost");

    assert.equal(await code(save("y".repeat(20001), 2)), "too_large");
    assert.equal(await code(save("a\u0000b", 2)), "invalid_answers");
    assert.equal(await code(save("\ud800", 2)), "invalid_answers");
    assert.equal(await code(save("x", -1)), "invalid_answers");
    assert.equal(await code(save("x", 2, { blockId: "why" })), "not_found", "a note keeps its question");
    assert.equal(await code(save("x", 0, { id: randomUUID(), blockId: "why" })), "invalid_answers", "not a note box");
    assert.equal(await code(save("x", 0, { id: randomUUID(), blockId: "nothing" })), "invalid_answers");
    assert.equal(await code(save("x", 1, { id: randomUUID() })), "not_found", "a note that is not there");
    assert.equal(await code(save("x", 0, { id: "nonsense" })), "not_found");
    assert.deepEqual((await notesOf(c, her)).map((n) => [n.body, n.revision]), [["Invented second", 2]]);
    assert.deepEqual(await copiesOf(c, her), []);

    // Twenty thousand characters, counted as characters.
    assert.deepEqual(await save("\u{1F600}".repeat(20000), 2), { ok: true, id, revision: 3 });
    assert.equal((await c.query(`SELECT char_length(body) AS n FROM workbook_notes WHERE id = $1`, [id])).rows[0].n, 20000);
    // An empty note that exists is an edit, not a delete.
    assert.deepEqual(await save("", 3), { ok: true, id, revision: 4 });
  });
});

test("changed in two places: the first stays, the other is kept; delete never throws away what she has not seen", { skip }, async () => {
  await inWorld("wbn-conflict", async (x, db, c) => {
    const { saveNote, deleteNote, myNotes, mySavedCopies, resolveSavedCopy, deleteSavedCopy } = await lib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const [phone, tablet] = [randomUUID(), randomUUID()];
    await saveNote(db, her.user, on(w, phone, "Phone one", 0));
    await saveNote(db, her.user, on(w, phone, "Phone two", 1));

    const stale = await saveNote(db, her.user, on(w, phone, "Tablet change", 1));
    assert.ok(stale.ok === false && stale.error === "revision_conflict");
    assert.deepEqual([stale.note!.id, stale.note!.body, stale.note!.revision], [phone, "Phone two", 2]);
    // A new note on a question that has one, from a device that did not know.
    const other = await saveNote(db, her.user, on(w, tablet, "Tablet own", 0));
    assert.deepEqual(other.ok === false && [other.error, other.note!.id], ["revision_conflict", phone]);
    await saveNote(db, her.user, on(w, tablet, "Tablet own", 0));
    await saveNote(db, her.user, on(w, phone, "Tablet change", 1));
    assert.deepEqual((await copiesOf(c, her)).map((r) => [r.kind, r.reason, r.payload]), [
      ["note", "note_conflict", { body: "Tablet change" }],
      ["note", "note_conflict", { body: "Tablet own" }],
    ]);
    // The same words from the other device are the same note.
    assert.deepEqual(await saveNote(db, her.user, on(w, tablet, "Phone two", 0)), { ok: true, id: phone, revision: 2 });

    const early = await deleteNote(db, her.user, { id: phone, baseRevision: 1 });
    assert.deepEqual(early.ok === false && [early.error, early.note!.body], ["revision_conflict", "Phone two"]);
    assert.deepEqual(await deleteNote(db, her.user, { id: phone, baseRevision: 2 }), { ok: true, id: phone, revision: 3 });
    assert.deepEqual(await deleteNote(db, her.user, { id: phone, baseRevision: 2 }), { ok: true, id: phone, revision: 3 });
    assert.deepEqual(await notesOf(c, her), [{ id: phone, body: "", revision: 3, deleted: true, user_id: her.user }]);
    assert.deepEqual(await myNotes(db, her.user), []);
    // Written on a device that had not heard of the delete.
    const revived = await saveNote(db, her.user, on(w, phone, "Offline words", 2));
    assert.deepEqual(revived, { ok: false, error: "revision_conflict", note: undefined });
    assert.equal((await copiesOf(c, her)).length, 3);
    // A new note after the delete is welcome.
    assert.equal((await saveNote(db, her.user, on(w, tablet, "Fresh", 0))).ok, true);

    const listed = await mySavedCopies(db, her.user, { activityId: w.activity });
    assert.equal(listed.length, 3);
    assert.deepEqual([listed[0]!.kind, listed[0]!.blockId, listed[0]!.activityTitle.en], ["note", "own-note", "Invented activity"]);
    assert.equal(listed[0]!.labels["own-note"]!.en, "For yourself");
    const [one, two] = listed;
    assert.deepEqual(await resolveSavedCopy(db, her.user, one!.id), { ok: true });
    assert.deepEqual(await resolveSavedCopy(db, her.user, one!.id), { ok: true });
    assert.deepEqual(await deleteSavedCopy(db, her.user, two!.id), { ok: true });
    assert.deepEqual(await deleteSavedCopy(db, her.user, randomUUID()), { ok: false, error: "not_found" });
    const rows = new Map((await copiesOf(c, her)).map((r) => [r.id, r]));
    assert.deepEqual([rows.get(one!.id)!.resolved, rows.get(one!.id)!.payload], [true, one!.payload], "kept, out of the list");
    assert.deepEqual([rows.get(two!.id)!.resolved, rows.get(two!.id)!.payload], [true, {}], "emptied");
    assert.equal((await mySavedCopies(db, her.user)).length, 1);
  });
});

/** Resolves once the server says `client` is waiting for a lock. */
async function waiting(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; ; ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Two savers on connections of their own queue behind `hold`, in the order given. */
async function queued<A>(c: Client, hold: (blocker: Client) => Promise<unknown>, first: (db: Db) => Promise<A>, second: (db: Db) => Promise<A>) {
  const [blocker, a, b] = [await connect(), await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await hold(blocker);
    const one = first(drizzle(a) as unknown as Db);
    one.catch(() => undefined);
    await waiting(c, a);
    const two = second(drizzle(b) as unknown as Db);
    two.catch(() => undefined);
    await waiting(c, b);
    await blocker.query("COMMIT");
    return [await one, await two] as const;
  } finally {
    await Promise.all([blocker.end(), a.end(), b.end()]);
  }
}

test("two connections on one note, or two first notes on one question, in both orders: one current, the other kept", { skip }, async () => {
  await inWorld("wbn-race", async (x, _db, c) => {
    const { saveNote } = await lib();
    const w = await x.workbook("submit");
    for (const swap of [false, true]) {
      const [a, b] = swap ? ["Tablet", "Phone"] : ["Phone", "Tablet"];

      const her = await x.person(`edit-${swap}`);
      await x.start(her, w);
      const id = await x.note(her, w, "Before");
      const [e1, e2] = await queued(
        c,
        (q) => q.query(`SELECT 1 FROM workbook_notes WHERE id = $1 FOR UPDATE`, [id]),
        (db) => saveNote(db, her.user, on(w, id, a, 1)),
        (db) => saveNote(db, her.user, on(w, id, b, 1)),
      );
      assert.deepEqual(e1, { ok: true, id, revision: 2 });
      assert.equal(e2.ok === false && e2.error, "revision_conflict", JSON.stringify(e2));
      assert.deepEqual((await notesOf(c, her)).map((n) => n.body), [a]);
      assert.deepEqual((await copiesOf(c, her)).map((r) => r.payload), [{ body: b }]);

      // Two first notes. She has started, so they queue on her progress.
      const fresh = await x.person(`new-${swap}`);
      await x.start(fresh, w);
      const [n1, n2] = await queued(
        c,
        (q) => q.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [fresh.enrolment]),
        (db) => saveNote(db, fresh.user, on(w, randomUUID(), a, 0)),
        (db) => saveNote(db, fresh.user, on(w, randomUUID(), b, 0)),
      );
      assert.equal(n1.ok, true);
      assert.equal(n2.ok === false && n2.error, "revision_conflict", JSON.stringify(n2));
      assert.deepEqual((await notesOf(c, fresh)).map((n) => n.body), [a]);
      assert.deepEqual((await copiesOf(c, fresh)).map((r) => r.payload), [{ body: b }]);

      // Nothing to queue on (completed: no progress is started): the unique index settles it.
      const done = await x.person(`done-${swap}`);
      await x.setStatus(done, "completed");
      const results = await queued(
        c,
        (q) => q.query(`UPDATE workbook_releases SET updated_at = updated_at WHERE id = $1`, [w.release]),
        (db) => saveNote(db, done.user, on(w, randomUUID(), a, 0)),
        (db) => saveNote(db, done.user, on(w, randomUUID(), b, 0)),
      );
      assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
      const [current, ...more] = await notesOf(c, done);
      assert.equal(more.length, 0);
      assert.deepEqual((await copiesOf(c, done)).map((r) => r.payload), [{ body: current.body === a ? b : a }]);
    }
  });
});

test("only she: a replaced login inherits nothing; earlier cohorts stay listed; stopped and withdrawn", { skip }, async () => {
  await inWorld("wbn-own", async (x, db, c) => {
    const { saveNote, deleteNote, myNotes, mySavedCopies, resolveSavedCopy, deleteSavedCopy } = await lib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const noteId = randomUUID();
    await saveNote(db, her.user, on(w, noteId, "From the first cohort", 0));
    await x.setStatus(her, "completed");
    const cohort2 = await x.newCohort("next");
    const enrolment2 = await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort2, ascend_participant_id: her.participant });
    await x.release(w.activity, w.version, "submit", { cohort: cohort2 });
    const newId = randomUUID();
    assert.equal((await saveNote(db, her.user, on(w, newId, "From the second", 0))).ok, true);
    assert.deepEqual(
      (await myNotes(db, her.user)).map((n) => [n.body, n.earlier, n.enrolmentId, n.label!.en, n.activityTitle.en]),
      [
        ["From the second", false, enrolment2, "For yourself", "Invented activity"],
        ["From the first cohort", true, her.enrolment, "For yourself", "Invented activity"],
      ],
    );
    assert.ok((await myNotes(db, her.user))[1]!.cohortLabel.includes("main"));
    assert.equal((await myNotes(db, her.user, { enrolmentId: her.enrolment })).length, 1);
    assert.equal((await myNotes(db, her.user, { activityId: "x" })).length, 0);
    // Editing an old note stays with the old enrolment.
    assert.equal((await saveNote(db, her.user, on(w, noteId, "Edited later", 1))).ok, true);
    assert.equal((await c.query(`SELECT enrolment_id FROM workbook_notes WHERE id = $1`, [noteId])).rows[0].enrolment_id, her.enrolment);

    // Stopped: her notes stay editable, a new one is only kept aside.
    const s = await x.workbook("submit");
    const stoppedId = randomUUID();
    const b = await x.person("b");
    await saveNote(db, b.user, on(s, stoppedId, "Before the stop", 0));
    const c2 = await x.person("c2");
    await x.start(c2, s);
    await x.stop(s);
    assert.equal((await saveNote(db, b.user, on(s, stoppedId, "After the stop", 1))).ok, true);
    assert.equal(((await saveNote(db, c2.user, on(s, randomUUID(), "Kept aside", 0))) as { error: string }).error, "closed");
    assert.deepEqual((await copiesOf(c, c2)).map((r) => r.payload), [{ body: "Kept aside" }]);

    // Withdrawn: reads and removes, writes nothing.
    const gone = await x.person("gone");
    const goneNote = randomUUID();
    await saveNote(db, gone.user, on(w, goneNote, "Mine still", 0));
    const goneCopy = await x.savedCopy(gone, w, { why: "Old" });
    await x.setStatus(gone, "withdrawn");
    assert.deepEqual((await myNotes(db, gone.user)).map((n) => n.body), ["Mine still"]);
    assert.equal(((await saveNote(db, gone.user, on(w, goneNote, "Changed", 1))) as { error: string }).error, "enrolment_closed");
    assert.equal(((await saveNote(db, gone.user, on(w, randomUUID(), "New", 0))) as { error: string }).error, "enrolment_closed");
    assert.deepEqual(await resolveSavedCopy(db, gone.user, goneCopy), { ok: true });
    assert.deepEqual(await deleteSavedCopy(db, gone.user, goneCopy), { ok: true });
    assert.deepEqual(await deleteNote(db, gone.user, { id: goneNote, baseRevision: 1 }), { ok: true, id: goneNote, revision: 2 });

    // An administrator gives the participant another login.
    const next = await x.f.user("member", "next-login");
    const move = `UPDATE ascend_participants SET user_id = $2 WHERE id = $1`;
    await assert.rejects(c.query(move, [her.participant, next]), (e: { constraint?: string }) => e.constraint === "ascend_login_fixed");
    // A login replaced before that rule: it still inherits nothing.
    await beforeTheRule(c, move, [her.participant, next]);
    for (const user of [next, her.user]) {
      assert.deepEqual(await myNotes(db, user), [], user === next ? "the new login" : "the old login");
      assert.deepEqual(await mySavedCopies(db, user), []);
      assert.equal(((await saveNote(db, user, on(w, noteId, "Taken", 2))) as { error: string }).error, "not_found");
      assert.equal(((await deleteNote(db, user, { id: noteId, baseRevision: 2 })) as { error: string }).error, "not_found");
    }
    // The old hidden note does not block the new login's own.
    assert.equal((await saveNote(db, next, on(w, randomUUID(), "A new start", 0))).ok, true);
    assert.deepEqual((await myNotes(db, next)).map((n) => n.body), ["A new start"]);
    assert.equal((await c.query(`SELECT body FROM workbook_notes WHERE id = $1`, [noteId])).rows[0].body, "Edited later");
  });
});

/** Runs `body`, returning everything written to the console meanwhile. */
async function listening(body: () => Promise<unknown>): Promise<string> {
  const heard: string[] = [];
  const restore: (() => void)[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write;
    stream.write = ((chunk: unknown, ...rest: unknown[]) => {
      heard.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
      return (write as (...a: unknown[]) => boolean).call(stream, chunk, ...rest);
    }) as typeof stream.write;
    restore.push(() => void (stream.write = write));
  }
  for (const name of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[name];
    console[name] = (...args: unknown[]) => {
      heard.push(args.map((a) => inspect(a, { depth: 8 })).join(" "));
      original(...args);
    };
    restore.push(() => void (console[name] = original));
  }
  try {
    await body();
  } finally {
    restore.forEach((r) => r());
  }
  return heard.join("\n");
}

test("her words reach no audit row, notice or console line: a note, a saved copy, an unsent draft", { skip }, async () => {
  await inWorld("wbn-marker", async (x, db, c) => {
    const { saveNote, deleteNote, myNotes, mySavedCopies } = await lib();
    const { saveAnswers, openActivity } = await draftLib();
    const w = await x.workbook("approve");
    const her = await x.person("her");
    const word = `private${randomUUID().replaceAll("-", "")}`;
    const id = randomUUID();

    const heard = await listening(async () => {
      await openActivity(db, her.user, w.activity, { versionId: w.version });
      await saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: answersOf(`${word} draft`) });
      await saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: `${word} copy` } });
      await saveNote(db, her.user, on(w, id, `${word} note`, 0));
      await saveNote(db, her.user, on(w, id, `${word} stale`, 0));
      await saveNote(db, her.user, on(w, randomUUID(), `${word} other`, 0));
      await saveNote(db, her.user, on(w, id, `${word} ${"z".repeat(20000)}`, 1));
      await myNotes(db, her.user);
      await mySavedCopies(db, her.user);
      await deleteNote(db, her.user, { id, baseRevision: 1 });
    });

    const where = async (table: string) => (await c.query(`SELECT count(*)::int AS n FROM ${table} t WHERE to_jsonb(t)::text LIKE $1`, [`%${word}%`])).rows[0].n;
    assert.ok((await where("assignment_submissions")) > 0 && (await where("workbook_saved_copies")) > 0, "the words were saved where they belong");
    assert.equal(await where("audit_log"), 0);
    assert.equal(await where("notifications"), 0);
    assert.ok(!heard.includes(word), "console");
  });
});

test("a database failure carries her words; what leaves the library does not", { skip }, async () => {
  await inWorld("wbn-fault", async (x, db, c) => {
    const { saveNote } = await lib();
    const { saveAnswers } = await draftLib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const word = `secret${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const noteId = randomUUID();
    await saveNote(db, her.user, on(w, noteId, "Before", 0));
    await saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: "Before" } });

    // Rules no version of the product has, for this enrolment's rows only, so that the database refuses with her row in `detail`.
    const rules = [
      ["workbook_notes", "body"],
      ["workbook_saved_copies", "payload::text"],
      ["assignment_submissions", "answers::text"],
    ] as const;
    const name = (table: string) => `zz_test_${table}_${word}`.slice(0, 63);
    try {
      for (const [table, column] of rules) {
        await c.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name(table)} CHECK (enrolment_id <> '${her.enrolment}' OR ${column} NOT LIKE '%${word}%') NOT VALID`);
      }
      // The database itself does repeat them.
      await assert.rejects(c.query(`UPDATE workbook_notes SET body = $2, revision = revision + 1 WHERE id = $1`, [noteId, `${word} raw`]), (err: { detail?: string }) => Boolean(err.detail?.includes(word)));

      const writes: [string, () => Promise<unknown>][] = [
        ["workbook_notes", () => saveNote(db, her.user, on(w, noteId, `${word} note`, 1))],
        ["workbook_saved_copies", () => saveNote(db, her.user, on(w, noteId, `${word} stale`, 9))],
        ["assignment_submissions", () => saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: { why: "Before" }, answers: { why: `${word} answer` } })],
      ];
      for (const [table, write] of writes) {
        let out: unknown;
        const heard = await listening(async () => {
          out = await write().catch((err: unknown) => err);
        });
        const fault = out as Error & { code?: string; constraint?: string };
        assert.ok(fault instanceof Error, `${table}: ${inspect(out)}`);
        assert.deepEqual([fault.code, fault.constraint], ["23514", name(table).toLowerCase()], table);
        const all = [fault.message, fault.stack, inspect(fault, { depth: 8, showHidden: true }), JSON.stringify(fault), heard].join("\n").replaceAll(name(table).toLowerCase(), "");
        assert.ok(!all.includes(word), `${table}: ${all}`);
      }
    } finally {
      for (const [table] of rules) await c.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${name(table)}`);
    }
    assert.deepEqual((await notesOf(c, her)).map((n) => n.body), ["Before"]);
  });
});

test("2: a new note names the version she was looking at; an old note does not need to", { skip }, async () => {
  await inWorld("wbn-version", async (x, db, c) => {
    const { saveNote, deleteNote } = await lib();
    const w = await x.workbook("submit");
    const [her, early] = [await x.person("her"), await x.person("early")];
    const oldId = randomUUID();
    await saveNote(db, early.user, on(w, oldId, "Before the change", 0));
    const v2 = await x.version(w.activity, { definition: definition([], "Invented second") });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);

    const id = randomUUID();
    assert.deepEqual(await saveNote(db, her.user, on(w, id, "Written beside version 1", 0)), { ok: false, error: "version_unknown" });
    assert.deepEqual(await saveNote(db, her.user, on(w, id, "Written beside version 1", 0)), { ok: false, error: "version_unknown" });
    assert.deepEqual(await notesOf(c, her), []);
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_progress WHERE enrolment_id = $1`, [her.enrolment])).rows[0].n, 0, "nothing pins a version");
    const { rows } = await c.query(`SELECT kind, reason, block_id, payload, version_id FROM workbook_saved_copies WHERE enrolment_id = $1`, [her.enrolment]);
    assert.deepEqual(rows, [{ kind: "note", reason: "version_move", block_id: "own-note", payload: { body: "Written beside version 1" }, version_id: w.version }]);
    for (const versionId of [randomUUID(), undefined, "nonsense"]) {
      assert.deepEqual(await saveNote(db, her.user, { ...on(w, id, "Nowhere", 0), versionId } as never), { ok: false, error: "version_unknown" });
    }
    assert.equal((await copiesOf(c, her)).length, 1);
    assert.equal((await saveNote(db, her.user, { ...on(w, id, "Now", 0), versionId: v2 })).ok, true);

    const { versionId: _unused, ...plain } = on(w, oldId, "Edited", 1);
    assert.deepEqual(await saveNote(db, early.user, plain as never), { ok: true, id: oldId, revision: 2 });
    assert.equal((await deleteNote(db, early.user, { id: oldId, baseRevision: 2 })).ok, true);
  });
});

test("3: a change to the release does not wait for notes that came after it", { skip }, async () => {
  await inWorld("wbn-turn", async (x, _db, c) => {
    const { saveNote } = await lib();
    const { releaseTurn } = await draftLib();
    const w = await x.workbook("submit");
    const [first, later] = [await x.person("first"), await x.person("later")];
    await x.start(first, w);
    const [blocker, a, s, b] = [await connect(), await connect(), await connect(), await connect()];
    try {
      await blocker.query("BEGIN");
      await blocker.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [first.enrolment]);
      const one = saveNote(drizzle(a) as unknown as Db, first.user, on(w, randomUUID(), "Before the change", 0));
      one.catch(() => undefined);
      await waiting(c, a);
      const change = (async () => {
        await s.query("BEGIN");
        await releaseTurn(drizzle(s) as never, w.release, "alone");
        await x.stop(w, s);
        await s.query("COMMIT");
      })();
      change.catch(() => undefined);
      await waiting(c, s);
      const two = saveNote(drizzle(b) as unknown as Db, later.user, on(w, randomUUID(), "After the change", 0));
      two.catch(() => undefined);
      await waiting(c, b);
      await blocker.query("COMMIT");
      assert.equal((await one).ok, true);
      await change;
      const result = await two;
      assert.equal(result.ok === false && result.error, "closed", JSON.stringify(result));
      assert.deepEqual((await copiesOf(c, later)).map((r) => r.payload), [{ body: "After the change" }]);
    } finally {
      await Promise.all([blocker.end(), a.end(), s.end(), b.end()]);
    }
  });
});

test("6: a saved copy and private text are the author's, on her own enrolment", { skip }, async () => {
  await inWorld("wbn-author", async (x, db, c) => {
    const { mySavedCopies, resolveSavedCopy, deleteSavedCopy } = await lib();
    const { workbookAccess } = await import("../../apps/web/src/lib/workbook/access.ts");
    const w = await x.workbook("submit");
    const noteOnly = await x.workbook("submit");
    const her = await x.person("her");
    const copy = await x.savedCopy(her, w, { why: "First login's words" });
    await x.note(her, noteOnly, "First login's note");
    assert.equal((await mySavedCopies(db, her.user)).length, 1);

    const next = await x.f.user("member", "next-login");
    const move = `UPDATE ascend_participants SET user_id = $2 WHERE id = $1`;
    await assert.rejects(c.query(move, [her.participant, next]), (e: { constraint?: string }) => e.constraint === "ascend_login_fixed");
    await beforeTheRule(c, move, [her.participant, next]);
    for (const [label, user] of [["the new login", next], ["the old login", her.user]] as const) {
      assert.deepEqual(await mySavedCopies(db, user), [], label);
      assert.deepEqual(await resolveSavedCopy(db, user, copy), { ok: false, error: "not_found" }, label);
      assert.deepEqual(await deleteSavedCopy(db, user, copy), { ok: false, error: "not_found" }, label);
    }
    assert.deepEqual((await copiesOf(c, her)).map((r) => [r.payload, r.resolved]), [[{ why: "First login's words" }, false]]);
    // The enrolment is withdrawn: the earlier login's private text is not "her own work" for the new one.
    await x.setStatus(her, "withdrawn");
    assert.equal(await workbookAccess(db, next, noteOnly.activity), null);
    assert.equal(await workbookAccess(db, next, w.activity), null);
  });
});

test("6 and 7: a note save that waited looks again; ended is kept, withdrawn is not", { skip }, async () => {
  await inWorld("wbn-ended", async (x, db, c) => {
    const { saveNote } = await lib();
    const w = await x.workbook("submit");
    for (const status of ["completed", "not_completed", "withdrawn"] as const) {
      for (const [existing, during] of [[true, false], [true, true], [false, false], [false, true]] as const) {
        const label = `${status}, existing ${existing}, while waiting ${during}`;
        const her = await x.person(`${status}-${existing}-${during}`);
        await x.start(her, w);
        const id = existing ? await x.note(her, w, "Before") : randomUUID();
        const save = (database: Db) => saveNote(database, her.user, on(w, id, "Typed as it ended", existing ? 1 : 0));
        let result;
        if (!during) {
          await x.setStatus(her, status);
          result = await save(db);
        } else {
          const [blocker, a] = [await connect(), await connect()];
          try {
            await blocker.query("BEGIN");
            await x.setStatus(her, status, blocker);
            const saving = save(drizzle(a) as unknown as Db);
            saving.catch(() => undefined);
            await waiting(c, a);
            await blocker.query("COMMIT");
            result = await saving;
          } finally {
            await Promise.all([blocker.end(), a.end()]);
          }
        }
        const stored = (await notesOf(c, her)).map((n) => n.body);
        const copies = (await copiesOf(c, her)).map((r) => r.payload);
        if (status === "completed") {
          // Her private notes stay hers to write (E5).
          assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
          assert.deepEqual([stored, copies], [["Typed as it ended"], []], label);
        } else {
          assert.equal(result.ok === false && result.error, "enrolment_closed", `${label}: ${JSON.stringify(result)}`);
          assert.deepEqual([stored, copies], [existing ? ["Before"] : [], status === "withdrawn" ? [] : [{ body: "Typed as it ended" }]], label);
        }
      }
    }
  });
});

test("8: a copy's id says nothing; one while it is open; a new one after she has dealt with it", { skip }, async () => {
  await inWorld("wbn-copies", async (x, db, c) => {
    const { saveNote, resolveSavedCopy, deleteSavedCopy, mySavedCopies } = await lib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const id = randomUUID();
    await saveNote(db, her.user, on(w, id, "Server one", 0));
    const lose = (base: number) => saveNote(db, her.user, on(w, id, "The same words", base));
    const open = async () => (await mySavedCopies(db, her.user)).map((s) => s.id);
    await lose(9);
    await saveNote(db, her.user, on(w, id, "Server two", 1));
    await lose(1);
    const [first, ...more] = await open();
    assert.equal(more.length, 0, "lost twice to two different texts, kept once");
    await resolveSavedCopy(db, her.user, first!);
    await lose(1);
    const [second] = await open();
    assert.ok(second && second !== first, "after she resolved it, a new one");
    await deleteSavedCopy(db, her.user, second!);
    await lose(1);
    const [third] = await open();
    assert.ok(third && third !== second, "after she deleted it, a new one");
    assert.equal((await copiesOf(c, her)).length, 3);

    // The same request twice at once, held until both are under way.
    const other = await x.person("other");
    await x.start(other, w);
    await x.stop(w);
    const send = (database: Db) => saveNote(database, other.user, on(w, randomUUID(), "Sent twice", 0));
    await queued(c, (q) => q.query(`LOCK TABLE workbook_saved_copies IN EXCLUSIVE MODE`), send, send);
    assert.deepEqual((await copiesOf(c, other)).map((r) => r.payload), [{ body: "Sent twice" }]);
  });
});

test("9: a move to another cohort while a note save waits: the new release is the one locked", { skip }, async () => {
  await inWorld("wbn-moved", async (x, _db, c) => {
    const { saveNote } = await lib();
    const { releaseTurn } = await draftLib();
    const w = await x.workbook("submit");
    const cohort2 = await x.newCohort("moved");
    const second = await x.release(w.activity, w.version, "submit", { cohort: cohort2 });
    const her = await x.person("her");
    const [first, newer, a] = [await connect(), await connect(), await connect()];
    try {
      await first.query("BEGIN");
      await releaseTurn(drizzle(first) as never, w.release, "alone");
      await first.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [her.enrolment, cohort2]);
      await newer.query("BEGIN");
      await releaseTurn(drizzle(newer) as never, second.release, "alone");
      const saving = saveNote(drizzle(a) as unknown as Db, her.user, on(w, randomUUID(), "Across the move", 0));
      saving.catch(() => undefined);
      await waiting(c, a);
      await first.query("COMMIT");
      await waiting(c, a);
      await newer.query("COMMIT");
      assert.equal((await saving).ok, true);
    } finally {
      await Promise.all([first.end(), newer.end(), a.end()]);
    }
  });
});

test("12: a note's ids in capitals are the same ids", { skip }, async () => {
  await inWorld("wbn-capitals", async (x, db) => {
    const { saveNote } = await lib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const id = randomUUID();
    const shout = (body: string, base: number) => ({ ...on(w, id.toUpperCase(), body, base), activityId: w.activity.toUpperCase(), versionId: w.version.toUpperCase(), enrolmentId: her.enrolment.toUpperCase() });
    assert.deepEqual(await saveNote(db, her.user, shout("One", 0)), { ok: true, id, revision: 1 });
    assert.deepEqual(await saveNote(db, her.user, shout("Two", 1)), { ok: true, id, revision: 2 });
  });
});

test("17: a programming fault says where, and nothing of what she wrote", { skip }, async () => {
  const { safely } = await import("../../apps/web/src/lib/workbook/errors.ts");
  const word = `private${randomUUID().replaceAll("-", "")}`;
  const fault = async (make: () => Error) =>
    safely(async () => {
      throw make();
    }).then(
      () => assert.fail("it throws"),
      (e: Error) => e,
    );
  const shown = (e: Error) => [e.message, e.stack, inspect(e, { depth: 8, showHidden: true }), JSON.stringify(e)].join("\n");

  // Her words, with a line that looks like a stack frame.
  const typed = await fault(() => new TypeError(`cannot read ${word}\n    at ${word} (her words)\n${word}`));
  assert.ok(!shown(typed).includes(word), shown(typed));
  assert.match(typed.stack!, /\n\s+at .*workbook-notes\.test/, "the place is there");
  assert.match(typed.stack!, /^WorkbookFault: workbook write failed \(TypeError\)\n/);

  // The message changed after the stack was taken: there is no telling where it ends.
  const changed = await fault(() => {
    const e = new Error(`${word}\n    at ${word}`);
    assert.ok(e.stack!.includes(word)); // formatted on first read, with the message as it was then
    e.message = "something else";
    return e;
  });
  assert.ok(!shown(changed).includes(word), shown(changed));
  assert.equal(changed.stack, "WorkbookFault: workbook write failed (Error)");

  // Cleared, it would be "found" at the very start and every line would pass.
  const cleared = await fault(() => {
    const e = new Error(`${word}\n    at ${word}`);
    assert.ok(e.stack!.includes(word));
    e.message = "";
    return e;
  });
  assert.ok(!shown(cleared).includes(word), shown(cleared));

  const none = await fault(() => Object.assign(new Error(word), { stack: undefined }));
  assert.ok(!shown(none).includes(word));
});
