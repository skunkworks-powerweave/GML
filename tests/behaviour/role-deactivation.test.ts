// Deactivation and role changes take effect on the next request, for every
// role (spec 172, F1-04 / requirement IA-03).
//
// auth() trusts a locally verified token until it expires (up to an hour). It
// used to re-read the database only for the two admin roles and for a teacher's
// teachers row, so a mentor or observer whose account was deactivated -- or whose
// role was changed -- kept their old access for the rest of that hour, and a
// mentor whose mentors record was deactivated kept it indefinitely. auth() now
// reads the account (actorStatus) on every request.
//
// Executed: the real apps/web/src/auth.ts against ./_fake_gotrue.ts (whose
// access-token hook reads public.users as _post/004's does) and the test database.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resetRequest, closeAppDb } from "./_auth-harness.ts";
import { needsDatabase, DATABASE_URL, tag } from "./_harness.js";
import { fakeGoTrue, ensureAuthSessionsTable, type FakeGoTrue } from "./_fake_gotrue.ts";

const skip = needsDatabase();
const authModule = () => import("../../apps/web/src/auth.ts");

let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
const users: string[] = [];
const IP = `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

before(async () => {
  if (skip) return;
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  await ensureAuthSessionsTable(pg);
  fake = await fakeGoTrue({
    sessionTable: pg,
    hook: async (id) => {
      const { rows } = await pg.query("SELECT role, active, deleted_at, name FROM users WHERE id = $1", [id]);
      const p = rows[0];
      if (!p) return { error: { http_code: 403, message: "No LMS profile for this account." } };
      if (!p.active || p.deleted_at) return { error: { http_code: 403, message: "This account is not active." } };
      return { role: p.role, name: p.name };
    },
  });
  restoreEnv = fake.install();
});

after(async () => {
  if (skip) return;
  if (users.length) {
    await pg.query("DELETE FROM mentors WHERE user_id = ANY($1::uuid[])", [users]);
    await pg.query("DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[])", [users]);
    await pg.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [users]);
  }
  restoreEnv();
  await fake.close();
  await pg.end();
  await closeAppDb();
});

/** A signed-in account of `role`, optionally with a mentors row; the session lands in this test's cookie jar. */
async function signedIn(role: string, mentorRow: "active" | "inactive" | "none" = "none") {
  const id = randomUUID();
  const email = `${tag("deact")}@example.test`;
  const password = `pw-${randomUUID()}`;
  await pg.query("INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, $3, $4::role, true)", [id, email, `P ${role}`, role]);
  users.push(id);
  fake.addUser({ id, email, password });
  if (mentorRow !== "none") {
    await pg.query("INSERT INTO mentors (name, user_id, active) VALUES ($1, $2, $3)", [`Mentor ${email}`, id, mentorRow === "active"]);
  }
  resetRequest({ "x-real-ip": IP });
  const { signInWithPassword } = await authModule();
  const r = await signInWithPassword(email, password);
  return { id, email, password, error: r.error };
}

test("a deactivated mentor or observer loses a session already held, at once", { skip }, async () => {
  const { auth } = await authModule();
  for (const role of ["mentor", "observer"]) {
    const u = await signedIn(role);
    assert.equal(u.error, null);
    assert.equal((await auth())?.user.role, role);
    await pg.query("UPDATE users SET active = false WHERE id = $1", [u.id]);
    assert.equal(await auth(), null, `${role}: same cookies, same unexpired token, no longer a session`);
  }
});

test("a role change applies on the next request, not at the next token", { skip }, async () => {
  const { auth } = await authModule();
  const u = await signedIn("observer");
  assert.equal((await auth())?.user.role, "observer");
  await pg.query("UPDATE users SET role = 'teacher' WHERE id = $1", [u.id]);
  assert.equal((await auth())?.user.role, "teacher", "the token still says observer; the database wins");
});

test("a mentor whose mentors record is inactive is signed out and refused; reactivating lets them back", { skip }, async () => {
  const { auth, signInWithPassword } = await authModule();
  const u = await signedIn("mentor", "active");
  assert.equal(u.error, null);
  assert.equal((await auth())?.user.role, "mentor");

  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [u.id]);
  assert.equal(await auth(), null);
  resetRequest({ "x-real-ip": IP });
  assert.equal((await signInWithPassword(u.email, u.password)).error, "inactive");

  await pg.query("UPDATE mentors SET active = true WHERE user_id = $1", [u.id]);
  resetRequest({ "x-real-ip": IP });
  assert.equal((await signInWithPassword(u.email, u.password)).error, null);
  assert.equal((await auth())?.user.role, "mentor");
});

test("a mentor login with no mentors record is unaffected, and mentorIdFor ignores an inactive record", { skip }, async () => {
  const { auth } = await authModule();
  const plain = await signedIn("mentor");
  assert.equal(plain.error, null);
  assert.equal((await auth())?.user.role, "mentor");

  const { mentorIdFor } = await import("../../apps/web/src/lib/visibility.ts");
  const { db } = (await import("../../packages/db/src/client.ts")) as { db: Parameters<typeof mentorIdFor>[0] };
  const inactive = await signedIn("observer", "inactive"); // any login; the record is what is read
  assert.equal(await mentorIdFor(db, { id: inactive.id, role: "mentor" }), null);
  await pg.query("UPDATE mentors SET active = true WHERE user_id = $1", [inactive.id]);
  assert.ok(await mentorIdFor(db, { id: inactive.id, role: "mentor" }));
});
