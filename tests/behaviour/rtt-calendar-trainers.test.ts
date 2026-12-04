// The webinar calendar names the staffed trainers, not the session's notes
// (spec 172 TA-01; plan E.5).
//
// "Facilitator" used to print rtt_sessions.notes. It is now the people on a
// live trainer / assistant_trainer duty of the session, trainers first, by
// name only: an email is never shown, a login without a name is left out, a
// removed duty and the other duties (observer) are not listed. The notes stay
// visible as plain notes, no longer under the label.
//
// The REAL calendar page, rendered as a teacher, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { signIn, closeAppDb } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { rttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

test("the calendar's facilitator is the staffed trainers then assistants, by name; notes stay plain notes", { skip }, async () => {
  const w = await rttWorld("calstaff");
  const staffIds: string[] = [];
  const extraUsers: string[] = [];
  try {
    const subject = await w.subject();
    // Close together and soon, so both are among the five "upcoming" however busy the database is.
    const staffed = await w.session(subject, { sequence: 1, title: `Staffed ${w.T}`, scheduledAt: new Date(Date.now() + 5 * 60_000) });
    const bare = await w.session(subject, { sequence: 2, title: `Unstaffed ${w.T}`, scheduledAt: new Date(Date.now() + 6 * 60_000) });
    await w.c.query(`UPDATE rtt_sessions SET notes = $2 WHERE id = $1`, [staffed, `Bring laptops ${w.T}`]);
    await w.c.query(`UPDATE rtt_sessions SET notes = $2 WHERE id = $1`, [bare, `Notes only ${w.T}`]);

    const trainer = await w.user("Tenzin", "teacher");
    const assistant = await w.user("Dolma", "teacher");
    const removed = await w.user("Karma", "teacher");
    const watcher = await w.user("Pema", "teacher");
    const nameless: Array<{ id: string; email: string }> = [];
    for (const [i, name] of [null, "   "].entries()) {
      const email = `nameless${i}.${w.T}@example.test`;
      const { rows } = await w.c.query(
        `INSERT INTO users (id, email, name, role) VALUES (gen_random_uuid(), $1, $2, 'teacher'::role) RETURNING id`,
        [email, name],
      );
      extraUsers.push(rows[0].id);
      nameless.push({ id: rows[0].id, email });
    }

    /** A programme role and a duty on the staffed session; the assistant is assigned first, so insertion order is not what sorts them. */
    const duty = async (userId: string, role: string, responsibility: string, assignedDaysAgo: number, removed = false) => {
      const ps = await w.c.query(
        `INSERT INTO programme_staff (user_id, programme_id, staff_role, valid_from) VALUES ($1, $2, $3, current_date - 30) RETURNING id`,
        [userId, RTT, role],
      );
      staffIds.push(ps.rows[0].id);
      await w.c.query(
        `INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility, assigned_at, removed_at, removal_reason)
         VALUES ($1, $2, $3, $4, now() - make_interval(days => $5::int), $6, $7)`,
        [staffed, ps.rows[0].id, userId, responsibility, assignedDaysAgo, removed ? new Date() : null, removed ? "replaced" : null],
      );
    };
    await duty(assistant.id, "assistant_trainer", "assistant_trainer", 10);
    await duty(trainer.id, "trainer", "trainer", 1);
    await duty(removed.id, "trainer", "trainer", 5, true);
    await duty(watcher.id, "training_observer", "training_observer", 3);
    for (const n of nameless) await duty(n.id, "trainer", "trainer", 2);

    signIn(w.teacher);
    const { default: Calendar } = await import("../../apps/web/src/app/(authenticated)/rtt/online/synchronous/page.tsx");
    const html = decodeEntities((await render(withAppRouter(await Calendar()))).replace(/<!-- -->/g, ""));

    const names = [...html.matchAll(/Facilitator: <span[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);
    assert.ok(names.length > 0, "the staffed session shows its facilitator");
    for (const n of names) assert.equal(n, `${trainer.name}, ${assistant.name}`, "the trainer, then the assistant; no removed duty, observer or nameless login");
    assert.equal(count(html, "Facilitator:"), count(html, `Staffed ${w.T}`), "only the staffed session has the label");

    assert.ok(html.includes(`Bring laptops ${w.T}`), "its notes stay visible");
    assert.ok(html.includes(`Notes only ${w.T}`), "a session with no staff still shows its notes");
    assert.ok(!names.some((n) => n.includes("Bring laptops") || n.includes("Notes only")), "notes are not under the facilitator label");
    for (const gone of [removed.name, watcher.name]) assert.ok(!html.includes(gone), `${gone} is not listed`);
    for (const email of [trainer.email, assistant.email, removed.email, ...nameless.map((n) => n.email)]) {
      assert.ok(!html.includes(email), "an email is never shown");
    }
    assert.ok(!html.includes("example.test"), "no contact detail at all");
  } finally {
    signIn(null);
    await w.c.query(`DELETE FROM session_staff WHERE programme_staff_id = ANY($1)`, [staffIds]);
    await w.c.query(`DELETE FROM programme_staff WHERE id = ANY($1)`, [staffIds]);
    await w.c.query(`DELETE FROM users WHERE id = ANY($1)`, [extraUsers]);
    await w.cleanup();
  }
});
