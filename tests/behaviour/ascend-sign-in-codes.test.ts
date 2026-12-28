// The username and the one-time code of an ASCEND participant (spec 175), executed: lib/ascend/* on the test database,
// with the sign-in service replaced at its HTTP edge (./_fake_gotrue.ts). Who may give a code, who may use it, and what is
// said when the service does not answer. All people are invented.

import { consoleOf, freshIp, phone, resetRequest } from "./_app-api.ts";
import { form, outcome } from "./_auth-harness.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { connect, needsDatabase } from "./_harness.js";
import { codesWorld, newPassword, type CodesWorld } from "./_codes-world.ts";
import { ASCEND } from "./_mel-world.js";

const skip = needsDatabase();
let w: CodesWorld;
let started: Date;
before(async () => {
  if (skip) return;
  w = await codesWorld("codes");
  started = (await w.p.pg.query("SELECT now()")).rows[0].now;
});
after(async () => {
  if (!skip) await w?.finish();
});

const usernames = () => import("../../apps/web/src/lib/ascend/username.ts");
type Person = Awaited<ReturnType<CodesWorld["person"]>>;
/** Any request that sets a password with the service role. */
const setsPassword = (r: { method: string; path: string }) => r.method === "PUT" && r.path.startsWith("/admin/users/");
/** A sign-in with the old password that ends just after the service changed it: setting a password does not end this one. */
const signInUnderWay = (x: Person) => w.p.pg.query("INSERT INTO auth.sessions (id, user_id) VALUES ($1, $2)", [randomUUID(), x.user]);
const sessionRows = async (x: Person) => (await w.p.pg.query("SELECT 1 FROM auth.sessions WHERE user_id = $1", [x.user])).rows.length;
const mark = (id: string, sql: string) => w.p.pg.query(`UPDATE ascend_sign_in_codes SET ${sql} WHERE id = $1`, [id]);

async function signIn(name: string, password: string, ip = freshIp()) {
  resetRequest({ "x-real-ip": ip });
  const { loginAction } = await import("../../apps/web/src/app/login/actions.ts");
  const r = await outcome(() => loginAction({}, form({ email: name, password, from: "" })));
  return r.kind === "redirect" ? "in" : (r as { value: { error?: string } }).value.error;
}

// ── The username ──────────────────────────────────────────────────────────────

test("a username is given once, is somebody's own, and needs a login", { skip }, async () => {
  const { giveUsername, WORDS } = await usernames();
  assert.ok(new Set(WORDS).size === WORDS.length && WORDS.length >= 200, "about 200 words, each once");
  for (const word of WORDS) assert.match(word, /^[a-z]{3,10}$/);

  const [a, b] = [await w.person("a"), await w.person("b")];
  const give = (id: string, pick?: () => string) => w.db.transaction((tx) => giveUsername(tx, id, pick));
  const mine = await give(a.participant);
  assert.match(mine!, /^[a-z]{3,10}-[1-9]\d\d$/);
  assert.equal(await give(a.participant), mine, "it never changes");
  let tries = 0;
  const other = await give(b.participant, () => (tries++ < 2 ? mine! : `${WORDS[randomInt(WORDS.length)]}-${randomInt(100, 1000)}`));
  assert.ok(tries >= 3 && other !== mine, "somebody has it: another one, in the same transaction");
  const nobody = await w.f.row("ascend_participants", { full_name: `No login ${w.t}`, institution_kind: "na" });
  assert.equal(await give(nobody), null);
});

test("signing in: the username in any spelling, or the e-mail address as before; one counter for both", { skip }, async () => {
  const x = await w.person("both");
  const { username } = await w.code(x);
  const [word, digits] = username.split("-") as [string, string];
  for (const typed of [username, ` ${word.toUpperCase()} ${digits} `, `${word[0]!.toUpperCase()}${word.slice(1)}${digits}`, x.login.email, x.login.email.toUpperCase()]) {
    assert.equal(await signIn(typed, x.login.password), "in", typed);
  }

  const ip = freshIp();
  for (let i = 0; i < 5; i++) {
    assert.equal(await signIn(username, "wrong", ip), "invalid_username");
    assert.equal(await signIn(x.login.email, "wrong", ip), "invalid_credentials", "by e-mail address it is the sentence of before");
  }
  assert.equal(await signIn(username, x.login.password, ip), "rate_limited", "ten wrong tries, whichever name was typed");
  assert.equal(await signIn(x.login.email, x.login.password, ip), "rate_limited");
  assert.equal(await signIn(username, x.login.password), "in", "a stranger elsewhere does not keep her out");
});

test("an unknown username, a wrong password and a switched-off login get one answer, after about the same time", { skip }, async () => {
  const [x, off, only] = [await w.person("here"), await w.person("off"), await w.person("only-here")];
  const names = { here: (await w.code(x)).username, off: (await w.code(off)).username, only: (await w.code(only)).username };
  await w.p.pg.query("UPDATE users SET active = false WHERE id = ANY($1::uuid[])", [[off.user, only.user]]);
  off.login.bannedUntil = "2126-01-01T00:00:00Z"; // switched off at the service too, as the Users page does it
  const took: number[] = [];
  for (const [name, password] of [["zebra-000", "wrong"], ["not a name", "wrong"], [names.here, "wrong"], [names.off, off.login.password], [names.only, only.login.password]] as const) {
    const at = Date.now();
    assert.equal(await signIn(name, password), "invalid_username", name);
    took.push(Date.now() - at);
  }
  assert.ok(Math.min(...took) >= 950, `none is answered sooner: ${took}`);
  w.p.fake.setFault((r) => (r.path === "/token" ? { status: 429, code: "over_request_rate_limit" } : null));
  const busy = [await signIn("zebra-000", "wrong"), await signIn(names.here, "wrong")];
  w.p.fake.setFault(null);
  assert.deepEqual(busy, ["busy", "busy"], "a busy service does not say it either");
  const ip = freshIp();
  for (let i = 0; i < 10; i++) resetRequest({ "x-real-ip": ip }), await countOne("zebra-000", ip);
  assert.equal(await signIn("Zebra 000", "wrong", ip), "rate_limited", "and an unknown one is counted like a real one");
});
/** One counted try without the wait: straight at the function behind the sign-in page. */
async function countOne(typed: string, ip: string) {
  resetRequest({ "x-real-ip": ip });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(await (await usernames()).addressOf(w.db, typed), "wrong")).error, "invalid_credentials");
}

test("the phone app takes the e-mail address only", { skip }, async () => {
  const x = await w.person("phone");
  const { username } = await w.code(x);
  x.login.appMetadata = {};
  assert.deepEqual([(await phone.signIn(username, x.login.password)).status, (await phone.signIn(x.login.email, x.login.password)).status], [401, 200]);
});

// ── The code ──────────────────────────────────────────────────────────────────

test("a code opens the login once, with a password that only its owner knows", { skip }, async () => {
  const x = await w.person("good");
  const old = x.login.password;
  const c = await w.code(x);
  assert.match(c.code, /^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
  assert.ok(Math.abs(c.expiresAt.getTime() - Date.now() - 72 * 3_600_000) < 60_000, "72 hours");
  const [row] = await w.codesOf(x);
  assert.ok(!JSON.stringify(row).includes(c.code.replace("-", "")) && !JSON.stringify(row).includes(c.code), "stored as a fingerprint");

  const password = newPassword();
  assert.equal(await w.use({ username: ` ${c.username.toUpperCase()}`, code: c.code.toLowerCase().replace("-", " ") }, password), "ok", "capitals, spaces and the hyphen do not matter");
  assert.deepEqual([await w.opens(x.login.email, old), await w.opens(x.login.email, password)], [false, true]);
  assert.equal(x.login.appMetadata.must_change_password, undefined, "nobody else knows it, so it need not be changed");
  assert.ok((await w.codesOf(x))[0]!.used_at);
  assert.equal(await w.use(c), "refused", "a second time");
  assert.equal(await w.opens(x.login.email, password), true);
});

test("wrong, old, replaced, cancelled, unknown, another person's, switched off: one answer, and the password stays", { skip }, async () => {
  const wrong: Record<string, (x: Person) => Promise<{ username: string; code: string }>> = {
    "a wrong code": async (x) => ({ ...(await w.code(x)), code: "AAAAA-AAAAA" }),
    "no code at all": async (x) => ({ ...(await w.code(x)), code: "" }),
    "an old code": async (x) => {
      const c = await w.code(x);
      await w.p.pg.query("SET session_replication_role = replica");
      await w.p.pg.query("UPDATE ascend_sign_in_codes SET issued_at = now() - interval '73 hours', expires_at = now() - interval '1 hour' WHERE participant_id = $1", [x.participant]);
      await w.p.pg.query("RESET session_replication_role");
      return c;
    },
    "a replaced code": async (x) => {
      const c = await w.code(x);
      await w.code(x);
      return c;
    },
    "a cancelled code": async (x) => {
      const c = await w.code(x);
      assert.equal(await w.cancel(x), "cancelled");
      return c;
    },
    "an unknown username": async (x) => ({ ...(await w.code(x)), username: "zebra-000" }),
    "the code of somebody else": async (x) => ({ username: (await w.code(x)).username, code: (await w.code(await w.person("else"))).code }),
    "a login that was switched off": async (x) => {
      const c = await w.code(x);
      await w.p.pg.query("UPDATE users SET active = false WHERE id = $1", [x.user]);
      return c;
    },
    "a participant who has left": async (x) => {
      const c = await w.code(x);
      await w.p.pg.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1", [x.enrolment]);
      return c;
    },
  };
  for (const [label, make] of Object.entries(wrong)) {
    const x = await w.person("w");
    const old = x.login.password;
    const c = await make(x);
    const calls = w.p.fake.seen.length;
    assert.equal(await w.use(c), "refused", label);
    assert.deepEqual([w.p.fake.seen.length, x.login.password], [calls, old], `${label}: the service is not asked`);
  }
});

test("a hundred wrong tries by a stranger harm nobody", { skip }, async () => {
  const x = await w.person("target");
  const c = await w.code(x);
  const ip = freshIp();
  const said: string[] = [];
  for (let i = 0; i < 100; i++) said.push(await w.use({ username: c.username, code: `WRONG${i}` }, "wrong-Password-1", ip));
  assert.deepEqual([said.slice(0, 10), said.slice(10)], [Array(10).fill("refused"), Array(90).fill("rate_limited")]);
  assert.equal(await w.use(c, newPassword(), ip), "rate_limited", "not even with the right code from there");
  assert.equal(await signIn(x.login.email, x.login.password, ip), "in", "wrong codes use up no password tries of the hall");
  assert.equal(await w.use(c), "ok", "and her code still works");
});

test("two at the same second: one wins, and the password is the winner's", { skip }, async () => {
  const x = await w.person("twice");
  const c = await w.code(x);
  const passwords = [newPassword(), newPassword()];
  const said = await Promise.all(passwords.map((password) => w.use(c, password)));
  assert.deepEqual([...said].sort(), ["ok", "refused"]);
  assert.equal(await w.opens(x.login.email, passwords[said.indexOf("ok")]!), true);
  assert.equal(await w.opens(x.login.email, passwords[said.indexOf("refused")]!), false);
});

test("the service says no: nothing has changed, and the code works again", { skip }, async () => {
  for (const [status, code, said] of [[422, "weak_password", "weak_password"], [429, "over_request_rate_limit", "unavailable"]] as const) {
    const x = await w.person("no");
    const c = await w.code(x);
    w.p.fake.setFault((r) => (setsPassword(r) ? { status, code } : null));
    assert.equal(await w.use(c), said);
    w.p.fake.setFault(null);
    assert.equal(await w.opens(x.login.email, x.login.password), true);
    assert.equal((await w.codesOf(x))[0]!.reserved_at, null);
    assert.equal(await w.use(c), "ok", String(status));
  }
});

test("no clear answer, before or after the service did it: we say that we do not know, and the first activation is over", { skip }, async () => {
  const { SERVICE } = await import("../../apps/web/src/lib/ascend/sign-in-codes.ts");
  const ways = [
    ["500 before", { status: 500 }], ["500 after", { status: 500, acted: true }], ["504 after", { status: 504, acted: true }],
    ["broken before", { status: 0 }], ["broken after", { status: 0, acted: true }], ["no answer in time", null],
  ] as const;
  for (const [label, fault] of ways) {
    const x = await w.person("lost");
    const c = await w.code(x);
    const wait = SERVICE.waitMs;
    if (!fault) SERVICE.waitMs = 300;
    w.p.fake.setFault(async (r) => (!setsPassword(r) ? null : (fault ?? (await new Promise((go) => setTimeout(go, 1_000)), null))));
    const password = newPassword();
    const said = await w.use(c, password);
    w.p.fake.setFault(null);
    SERVICE.waitMs = wait;
    assert.equal(said, "uncertain", label);
    const [row] = await w.codesOf(x);
    assert.ok(row!.uncertain_at && !row!.used_at, label);
    if (fault) assert.equal(await w.opens(x.login.email, password), "acted" in fault, `${label}: her new password is tried first`);
    assert.equal(await w.use(c), "refused", `${label}: the code has ended`);
    assert.equal(await w.issue(x, w.programmeAdmin), "used", `${label}: she may have a password now, so only Super Admin opens it again`);
  }
});

test("a request that died: two minutes nobody can touch the code, then it counts as uncertain", { skip }, async () => {
  const x = await w.person("died");
  const c = await w.code(x);
  const [row] = await w.codesOf(x);
  await mark(row!.id, "reserved_at = now() - interval '100 seconds', reservation_id = gen_random_uuid()");
  assert.deepEqual([await w.issue(x), await w.cancel(x), await w.use(c)], ["in_use", "in_use", "refused"]);
  await w.p.pg.query("SET session_replication_role = replica");
  await mark(row!.id, "reserved_at = now() - interval '121 seconds'");
  await w.p.pg.query("RESET session_replication_role");
  const { may, why, code } = (await (await import("../../apps/web/src/lib/ascend/sign-in-codes.ts")).signInCodeOf(x.participant))!;
  assert.deepEqual([may, why, code!.state], ["renewal", "used", "uncertain"], "her page says so before anybody presses a button");
  assert.equal(await w.issue(x), "used", "nobody knows whether a password was chosen");
  assert.equal(await w.use(c), "refused");
  assert.ok((await w.codesOf(x))[0]!.uncertain_at);
});

test("the login, the link, the role or the enrolment changes while the service works: no way in", { skip }, async () => {
  const changes: Record<string, (x: Person) => Promise<unknown>> = {
    "switched off": (x) => w.p.pg.query("UPDATE users SET active = false WHERE id = $1", [x.user]),
    "the participant switched off": (x) => w.p.pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [x.participant]),
    "another role": (x) => w.p.pg.query("UPDATE users SET role = 'programme_admin' WHERE id = $1", [x.user]),
    "a teacher's record": (x) => w.teacher(x.user),
    "left": (x) => w.p.pg.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1", [x.enrolment]),
    "relinked past the database's rule": async (x) => {
      const spare = await w.f.user("member", `spare${randomInt(1e6)}`);
      await assert.rejects(w.p.pg.query("UPDATE ascend_participants SET user_id = $2 WHERE id = $1", [x.participant, spare]), { constraint: "ascend_login_fixed" });
      await w.p.pg.query("SET session_replication_role = replica");
      await w.p.pg.query("UPDATE ascend_participants SET user_id = $2 WHERE id = $1", [x.participant, spare]);
      await w.p.pg.query("RESET session_replication_role");
    },
  };
  for (const [label, change] of Object.entries(changes)) {
    const x = await w.person("flight");
    const c = await w.code(x);
    let failed: unknown;
    w.p.fake.setFault(async (r) => {
      if (!setsPassword(r)) return null;
      await change(x).catch((e) => (failed = e));
      await signInUnderWay(x);
      return null;
    });
    const said = await w.use(c);
    w.p.fake.setFault(null);
    assert.equal(failed, undefined, label);
    assert.equal(said, "changed", label);
    assert.deepEqual(await w.p.fake.sessionsOf(x.user), [], `${label}: no session is left`);
    assert.equal(await sessionRows(x), 0, `${label}: nor one that began meanwhile`);
    assert.ok((await w.codesOf(x))[0]!.used_at, label);
  }
});

test("switched off and on again, or any such change taken back: the old code is refused, and a new one works", { skip }, async () => {
  const ways: Record<string, (x: Person) => [there: string, back: string, id: string]> = {
    "switched off": (x) => ["UPDATE users SET active = false WHERE id = $1", "UPDATE users SET active = true WHERE id = $1", x.user],
    "deleted": (x) => ["UPDATE users SET deleted_at = now() WHERE id = $1", "UPDATE users SET deleted_at = NULL WHERE id = $1", x.user],
    "another role": (x) => ["UPDATE users SET role = 'mentor' WHERE id = $1", "UPDATE users SET role = 'member' WHERE id = $1", x.user],
    "the participant switched off": (x) => ["UPDATE ascend_participants SET active = false WHERE id = $1", "UPDATE ascend_participants SET active = true WHERE id = $1", x.participant],
    "left": (x) => [
      "UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1",
      "UPDATE programme_enrolments SET status = 'active', ended_on = NULL WHERE id = $1",
      x.enrolment,
    ],
  };
  for (const [label, way] of Object.entries(ways)) {
    const x = await w.person("back");
    const c = await w.code(x);
    const [there, back, id] = way(x);
    for (const sql of [there, back]) await w.p.pg.query(sql, [id]);
    assert.equal(await w.use(c), "refused", label);
    assert.equal(await w.use(await w.code(x)), "ok", label);
  }
});

test("whoever gave it loses the right while the service refuses the password: the code is not given back", { skip }, async () => {
  for (const [purpose, change] of [["first", "role = 'member'"], ["first", "active = false"], ["renewal", "role = 'programme_admin'"]] as const) {
    const by = await w.administrator("super_admin", `former${randomInt(1e6)}`);
    const x = await w.person("weak");
    const c = await w.code(x, by, purpose);
    w.p.fake.setFault(async (r) => {
      if (!setsPassword(r)) return null;
      await w.p.pg.query(`UPDATE users SET ${change} WHERE id = $1`, [by.id]);
      return { status: 422, code: "weak_password" };
    });
    assert.equal(await w.use(c).finally(() => w.p.fake.setFault(null)), "refused", `${purpose}: ${change}: the code does not work any more, and that is said`);
    assert.ok((await w.codesOf(x))[0]!.cancelled_at, `${purpose}: ${change}`);
    assert.equal(await w.use(c), "refused", `${purpose}: ${change}`);
  }
});

test("the right is taken away in the same moment as the code is given back: the code ends", { skip }, async () => {
  const by = await w.administrator("super_admin", "same-moment");
  const x = await w.person("same-moment");
  await w.code(x, by);
  const { id } = (await w.codesOf(x))[0]!;
  await mark(id, "reserved_at = now(), reservation_id = gen_random_uuid()");
  const other = await connect();
  try {
    await other.query("BEGIN");
    await other.query("UPDATE users SET role = 'member' WHERE id = $1", [by.id]);
    const given = mark(id, "reserved_at = NULL, reservation_id = NULL");
    await new Promise((r) => setTimeout(r, 300)); // it waits for the other one here
    await other.query("COMMIT");
    await given;
  } finally {
    await other.end();
  }
  assert.ok((await w.codesOf(x))[0]!.cancelled_at);
});

test("switched off while the service refuses the password: the code is not given back", { skip }, async () => {
  const x = await w.person("late");
  const c = await w.code(x);
  w.p.fake.setFault(async (r) => {
    if (!setsPassword(r)) return null;
    await w.p.pg.query("UPDATE users SET active = false WHERE id = $1", [x.user]);
    return { status: 422, code: "weak_password" };
  });
  const said = await w.use(c);
  w.p.fake.setFault(null);
  assert.equal(said, "refused");
  await w.p.pg.query("UPDATE users SET active = true WHERE id = $1", [x.user]);
  assert.equal(await w.use(c), "refused");
  assert.ok((await w.codesOf(x))[0]!.cancelled_at);
});

// ── Who may give one ──────────────────────────────────────────────────────────

test("only the simplest login gets a code, whoever asks", { skip }, async () => {
  const cases: Record<string, [string, (x: Person) => Promise<unknown>]> = {
    "a teacher's role": ["not_simple", (x) => w.p.pg.query("UPDATE users SET role = 'teacher' WHERE id = $1", [x.user])],
    "a mentor": ["not_simple", (x) => w.p.pg.query("UPDATE users SET role = 'mentor' WHERE id = $1", [x.user])],
    "an observer": ["not_simple", (x) => w.p.pg.query("UPDATE users SET role = 'observer' WHERE id = $1", [x.user])],
    "a programme administrator": ["not_simple", (x) => w.p.pg.query("UPDATE users SET role = 'programme_admin' WHERE id = $1", [x.user])],
    "Super Admin": ["not_simple", (x) => w.p.pg.query("UPDATE users SET role = 'super_admin' WHERE id = $1", [x.user])],
    "a teacher's record": ["not_simple", (x) => w.teacher(x.user)],
    "a mentor's record": ["not_simple", (x) => w.mentor(x.user)],
    "a trainer of a programme": ["not_simple", (x) => w.trainer(x.user)],
    "a trainer until today": ["not_simple", (x) => w.trainer(x.user, 0)],
    "switched off": ["inactive", (x) => w.p.pg.query("UPDATE users SET active = false WHERE id = $1", [x.user])],
    "deleted": ["inactive", (x) => w.p.pg.query("UPDATE users SET deleted_at = now() WHERE id = $1", [x.user])],
    "the participant switched off": ["inactive", (x) => w.p.pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [x.participant])],
    "an address nobody confirmed": ["unconfirmed", (x) => w.p.pg.query("UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1", [x.user])],
    "no login at the service": ["unconfirmed", (x) => w.p.pg.query("DELETE FROM auth.users WHERE id = $1", [x.user])],
    "no login linked": ["no_login", (x) => w.p.pg.query("UPDATE ascend_participants SET user_id = NULL WHERE id = $1", [x.participant])],
  };
  for (const [label, [why, change]] of Object.entries(cases)) {
    const x = await w.person("who");
    await change(x);
    for (const by of [w.programmeAdmin, w.superAdmin]) assert.equal(await w.issue(x, by), why, label);
    assert.equal(await w.issue(x, w.superAdmin, "renewal"), why, `${label}: no renewal either`);
    assert.deepEqual(await w.codesOf(x), [], label);
  }
  // Somebody whose duty has ended is an ordinary participant again.
  const x = await w.person("was");
  await w.trainer(x.user, -1);
  await w.code(x);
});

test("a first code: both administrators, as long as nobody has used the login; never a renewal by a Programme Admin", { skip }, async () => {
  const x = await w.person("first");
  await w.code(x, w.programmeAdmin);
  await w.code(x, w.superAdmin);
  await w.code(x, w.programmeAdmin);
  assert.equal(await w.issue(x, w.programmeAdmin, "renewal"), "forbidden");
  for (const role of ["observer", "mentor", "teacher", "member"]) assert.equal(await w.issue(x, { id: x.user, role } as never), "forbidden", role);
  const codes = await w.codesOf(x);
  assert.deepEqual(codes.map((c) => !!c.cancelled_at), [true, true, false], "a new code ends the living one");

  const used: Record<string, (x: Person) => Promise<Person>> = {
    "signed in before": async (x) => (await w.p.pg.query("UPDATE auth.users SET last_sign_in_at = now() WHERE id = $1", [x.user]), x),
    "a password chosen, never signed in": async (x) => (assert.equal(await w.use(await w.code(x)), "ok"), x),
    "her used login linked to another participant": async (x) => {
      assert.equal(await w.use(await w.code(x)), "ok");
      await w.p.pg.query("UPDATE ascend_participants SET user_id = NULL WHERE id = $1", [x.participant]);
      const y = await w.person("next");
      await w.p.pg.query("UPDATE ascend_participants SET user_id = $2 WHERE id = $1", [y.participant, x.user]);
      return { ...y, user: x.user, login: x.login };
    },
    "another login linked to a participant who had used a code": async (x) => {
      assert.equal(await w.use(await w.code(x)), "ok");
      const other = await w.f.user("member", `fresh${randomInt(1e6)}`);
      await w.atService(other);
      await w.p.pg.query("UPDATE ascend_participants SET user_id = $2 WHERE id = $1", [x.participant, other]);
      return x;
    },
  };
  for (const [label, prepare] of Object.entries(used)) {
    const p = await prepare(await w.person("used"));
    for (const by of [w.programmeAdmin, w.superAdmin]) assert.equal(await w.issue(p, by), "used", label);
  }
});

test("whoever gave a code and may no longer give it: the code ends, and nobody without that right can give one", { skip }, async () => {
  const { pg } = w.p;
  const losses: Record<string, string> = {
    "another role": "UPDATE users SET role = 'member' WHERE id = $1",
    "switched off": "UPDATE users SET active = false WHERE id = $1",
    "marked as deleted": "UPDATE users SET deleted_at = now() WHERE id = $1",
  };
  for (const [label, sql] of Object.entries(losses)) {
    const by = await w.administrator("super_admin", `former${randomInt(1e6)}`);
    const [first, again, other] = [await w.person("theirs"), await w.person("theirs"), await w.person("theirs")];
    const codes = [await w.code(first, by), await w.code(again, by, "renewal")];
    const kept = await w.code(other);
    await pg.query(sql, [by.id]);
    for (const c of codes) assert.equal(await w.use(c), "refused", label);
    assert.equal(await w.use(kept), "ok", `${label}: another administrator's code stays`);
  }
  // From Super Admin to Programme Admin: a first code is still theirs to give, a renewal is not.
  const by = await w.administrator("super_admin", `lower${randomInt(1e6)}`);
  const [first, again] = [await w.person("theirs"), await w.person("theirs")];
  const [stays, ends] = [await w.code(first, by), await w.code(again, by, "renewal")];
  await pg.query("UPDATE users SET role = 'programme_admin' WHERE id = $1", [by.id]);
  assert.deepEqual([await w.use(ends), await w.use(stays)], ["refused", "ok"]);

  // The right was taken away between the page and the database: the database asks again.
  const x = await w.person("late");
  await w.code(x);
  await pg.query("UPDATE ascend_sign_in_codes SET cancelled_at = now() WHERE participant_id = $1", [x.participant]);
  for (const [issuer, purpose] of [[by.id, "renewal"], [x.user, "first"]])
    await assert.rejects(
      pg.query("INSERT INTO ascend_sign_in_codes (participant_id, user_id, purpose, code_hash, issued_by_user_id, expires_at) VALUES ($1, $2, $3, 'x', $4, now() + interval '1 hour')", [x.participant, x.user, purpose, issuer]),
      { constraint: "ascend_sign_in_code_rules" },
    );
});

test("in no cohort any more: the open code ends; in another one still: it stays", { skip }, async () => {
  const { pg } = w.p;
  const ends: Record<string, string> = {
    "not completed": "UPDATE programme_enrolments SET status = 'not_completed', ended_on = current_date WHERE id = $1",
    "enrolment deleted": "DELETE FROM programme_enrolments WHERE id = $1",
  };
  for (const [label, sql] of Object.entries(ends)) {
    const x = await w.person("out");
    const c = await w.code(x);
    await pg.query(sql, [x.enrolment]);
    assert.equal(await w.use(c), "refused", label);
    assert.equal(await w.issue(x), "left", `${label}: no first code`);
    assert.equal(await w.use(await w.code(x, w.superAdmin, "renewal")), "ok", `${label}: Super Admin renews it`);
    // A renewal is allowed for somebody who has left, so here only the database's rule ends the one from before.
    const y = await w.person("out-renewal");
    const renewal = await w.code(y, w.superAdmin, "renewal");
    await pg.query(sql, [y.enrolment]);
    assert.equal(await w.use(renewal), "refused", `${label}: a renewal from before`);
  }
  // The enrolment goes to another participant.
  const moved = await w.person("moved");
  const other = await w.person("taker");
  const old = await w.code(moved, w.superAdmin);
  await pg.query("DELETE FROM programme_enrolments WHERE id = $1", [other.enrolment]);
  await pg.query("UPDATE programme_enrolments SET ascend_participant_id = $2 WHERE id = $1", [moved.enrolment, other.participant]);
  assert.ok((await w.codesOf(moved))[0]!.cancelled_at, "moved");
  assert.equal(await w.use(old), "refused", "moved");

  const x = await w.person("two");
  const cohort = await w.f.row("cohorts", { programme_id: ASCEND, code: `s${w.t.slice(-6)}`, label: `Second ${w.t}` });
  const second = await w.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: x.participant, status: "withdrawn", ended_on: "2026-02-01" });
  const c = await w.code(x);
  await pg.query("DELETE FROM programme_enrolments WHERE id = $1", [second]);
  assert.equal(await w.use(c), "ok");
});

test("a renewal ends a sign-in that was under way when the password changed", { skip }, async () => {
  const x = await w.person("under-way");
  w.p.fake.setFault(async (r) => (setsPassword(r) && (await signInUnderWay(x)), null));
  await w.code(x, w.superAdmin, "renewal").finally(() => w.p.fake.setFault(null));
  assert.equal(await sessionRows(x), 0);
});

test("a renewal whose sessions could not be ended gives no code", { skip }, async () => {
  const { pg, fake } = w.p;
  const x = await w.person("not-ended");
  const name = `keep_${w.t.replace(/\W/g, "_")}`;
  fake.setFault(async (r) => {
    if (!setsPassword(r)) return null;
    await signInUnderWay(x);
    await pg.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'invented fault'; END $$`);
    await pg.query(`CREATE TRIGGER ${name} BEFORE DELETE ON auth.sessions FOR EACH ROW WHEN (OLD.user_id = '${x.user}') EXECUTE FUNCTION ${name}()`);
    return null;
  });
  try {
    assert.equal(await w.issue(x, w.superAdmin, "renewal"), "unfinished");
    assert.deepEqual(await w.codesOf(x), []);
  } finally {
    fake.setFault(null);
    await pg.query(`DROP FUNCTION IF EXISTS ${name}() CASCADE`);
  }
});

test("a renewal is not used once its owner is in again by another way", { skip }, async () => {
  const x = await w.person("other-way-in");
  const c = await w.code(x, w.superAdmin, "renewal");
  await w.p.pg.query("UPDATE auth.users SET last_sign_in_at = now() + interval '1 second' WHERE id = $1", [x.user]);
  assert.equal(await w.use(c), "refused");
});

test("a code of the first kind is not used once the login was used in another way", { skip }, async () => {
  const x = await w.person("other-way");
  const c = await w.code(x);
  await w.p.pg.query("UPDATE auth.users SET last_sign_in_at = now() WHERE id = $1", [x.user]);
  assert.equal(await w.use(c), "refused");
  assert.equal(await w.opens(x.login.email, x.login.password), true);
});

test("cancelling: who issued it or Super Admin, and nothing else ends", { skip }, async () => {
  const x = await w.person("cancel");
  assert.equal(await w.cancel(x), "none");
  await w.code(x, w.superAdmin);
  assert.equal(await w.cancel(x, w.programmeAdmin), "forbidden");
  assert.equal(await w.cancel(x, w.superAdmin), "cancelled");
  await w.code(x, w.programmeAdmin);
  assert.equal(await w.cancel(x, await w.administrator("programme_admin", "colleague")), "forbidden");
  assert.equal(await w.cancel(x, w.programmeAdmin), "cancelled");
  assert.equal(await w.cancel(x, w.programmeAdmin), "none");
});

test("the service's own records cannot be read: nobody gets a code, and nobody can use one", { skip }, async () => {
  const x = await w.person("dark");
  const c = await w.code(x);
  await w.p.pg.query("ALTER TABLE auth.users RENAME TO users_away");
  let said: unknown[] = [];
  try {
    await consoleOf(async () => void (said = [await w.issue(x), await w.use(c)]));
  } finally {
    await w.p.pg.query("ALTER TABLE auth.users_away RENAME TO users");
  }
  assert.deepEqual(said, ["unavailable", "unavailable"]);
  assert.equal(await w.use(c), "ok", "the code is as it was");
});

test("no code, username or password in a log line or an audit row; who issued, cancelled and used it is there", { skip }, async () => {
  const x = await w.person("trail");
  const log = await consoleOf(async () => {
    const c = await w.code(x);
    assert.equal(await w.use({ ...c, code: "WRONG" }), "refused");
    assert.equal(await signIn(c.username, "wrong"), "invalid_username");
    assert.equal(await w.cancel(x), "cancelled");
    w.p.fake.setFault((r) => (setsPassword(r) ? { status: 500 } : null));
    assert.equal(await w.use(await w.code(x, w.superAdmin)), "uncertain");
    w.p.fake.setFault(null);
  });
  const { rows } = await w.p.pg.query("SELECT action, user_id, metadata FROM audit_log WHERE entity_id = $1 AND action LIKE 'ascend_sign_in_code.%' ORDER BY created_at", [x.participant]);
  const [one, two] = await w.codesOf(x);
  assert.deepEqual(rows.map((r) => [r.action, r.user_id, r.metadata.codeId, r.metadata.purpose]), [
    ["ascend_sign_in_code.issued", w.programmeAdmin.id, one!.id, "first"],
    ["ascend_sign_in_code.cancelled", w.programmeAdmin.id, one!.id, "first"],
    ["ascend_sign_in_code.issued", w.superAdmin.id, two!.id, "first"],
    ["ascend_sign_in_code.used", x.user, two!.id, "first"],
  ]);
  assert.equal(rows[3].metadata.certain, false);
  // Everything that this file has issued, typed or chosen so far.
  const all = (await w.p.pg.query("SELECT coalesce(string_agg(a::text, ' '), '') AS text FROM audit_log a WHERE a.created_at >= $1", [started])).rows[0].text as string;
  assert.ok(w.secrets.size > 100);
  for (const secret of w.secrets) assert.ok(!log.includes(secret) && !all.includes(secret), "a secret was written down");
});
