// A kept login against the real proxy (spec 172, BQ-20).
//
// A teacher (mentor) whose own record is inactive but who holds a live programme
// role or an active ASCEND profile stays signed in as "member" (auth.ts), yet her
// access token still says teacher (mentor). Many legacy pages (/repo/resources,
// /repo/subjects, ...) leave the role check to proxy.ts alone, so the proxy must
// answer with the same effective role. Executed: the real proxy.ts and auth.ts
// against ./_fake_gotrue.ts (whose token hook reads public.users) and the test
// database; the prefixes are read from the POLICIES table, as the role matrix does.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { webRequire, closeAppDb } from "./_auth-harness.ts";
import { needsDatabase, DATABASE_URL, tag } from "./_harness.js";
import { fakeGoTrue, type FakeGoTrue } from "./_fake_gotrue.ts";

const skip = needsDatabase();
const t = tag("bq20px");

const source = readFileSync(new URL("../../apps/web/src/proxy.ts", import.meta.url), "utf8");
const prefixes = (rest: string) => [...source.matchAll(new RegExp(`\\{ prefix: "([^"]+)", ${rest}`, "g"))].map((m) => m[1]);
// The legacy prefixes are the ones a teacher or mentor token passes; the others (/admin, /progress) are never hers.
const LEGACY_ONLY = prefixes("roles: LEGACY");
const ADMIN_ONLY = prefixes("roles: [[]");
const ANY_LOGIN = prefixes("loggedIn: true");

// The pages the review found relying on the proxy alone, besides the prefixes themselves.
const PATHS = (prefix: string) =>
  prefix === "/repo" ? ["/repo", "/repo/resources", `/repo/resource/${randomUUID()}`, "/repo/subjects", `/repo/subject/${randomUUID()}`] : [prefix, `${prefix}/some/page`];

let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
const undo: Array<[string, unknown[]]> = [];
let programme: string;
let cohort: string;
let school: string;

async function row(table: string, values: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(values);
  const { rows } = await pg.query(
    `INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    keys.map((k) => values[k]),
  );
  undo.push([`DELETE FROM ${table} WHERE id = $1`, [rows[0].id]]);
  return rows[0].id as string;
}

before(async () => {
  if (skip) return;
  // Compile the proxy before any sign-in. A first import blocks the event loop
  // for seconds, and the proxy's first JWKS fetch then failed now and again
  // ("fetch failed"), most likely on the keep-alive socket the sign-in left,
  // which the fake's server (Node's 5 s default) had closed meanwhile.
  await import("../../apps/web/src/proxy.ts");
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  fake = await fakeGoTrue({
    hook: async (id) => {
      const { rows } = await pg.query("SELECT role, active, deleted_at FROM users WHERE id = $1", [id]);
      const p = rows[0];
      return p && p.active && !p.deleted_at ? { role: p.role } : { error: { http_code: 403, message: "No active LMS profile." } };
    },
  });
  restoreEnv = fake.install();
  const district = await row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await row("zones", { district_id: district, name: `Z ${t}` });
  school = await row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  programme = await row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
  cohort = await row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
});

after(async () => {
  if (skip) return;
  for (const [sql, params] of undo.reverse()) await pg.query(sql, params).catch((e: unknown) => console.warn(`[cleanup] ${sql}: ${String(e)}`));
  restoreEnv();
  await fake.close();
  await pg.end();
  await closeAppDb();
});

type Person = { id: string; record: string; cookie: string };

/** A login of `role` with its record, signed in while the record is active (so the token says `role`). */
async function person(role: "teacher" | "mentor"): Promise<Person> {
  const email = `${role}.${randomUUID().slice(0, 8)}.${t}@example.test`;
  const id = await row("users", { id: randomUUID(), email, name: `P ${role}`, role });
  const record =
    role === "teacher"
      ? await row("teachers", { school_id: school, full_name: `Teacher ${email}`, user_id: id })
      : await row("mentors", { name: `Mentor ${email}`, user_id: id });
  const password = `pw-${randomUUID()}`;
  fake.addUser({ id, email, password });
  const { createServerClient } = webRequire("@supabase/ssr") as typeof import("@supabase/ssr");
  const jar = new Map<string, string>();
  const sb = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  assert.equal((await sb.auth.signInWithPassword({ email, password })).error, null, "signed in while the record was active");
  return { id, record, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
}

const setActive = (role: "teacher" | "mentor", record: string, active: boolean) =>
  pg.query(`UPDATE ${role === "teacher" ? "teachers" : "mentors"} SET active = $2 WHERE id = $1`, [record, active]);

/** What the real proxy does with GET `path` for `who`: "pass", "forbidden" (403 rewrite), or what else. */
async function run(path: string, who: Person): Promise<string> {
  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const res = await proxy(new NextRequest(`http://0.0.0.0:3000${path}`, { headers: { cookie: who.cookie } }));
  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite) return res.status === 403 && new URL(rewrite).pathname === "/forbidden" ? "forbidden" : `rewrite ${res.status} ${rewrite}`;
  if (res.headers.get("location")) return `redirect ${res.status} ${res.headers.get("location")}`;
  return res.status === 200 && res.headers.get("x-middleware-next") === "1" ? "pass" : `other ${res.status}`;
}

/** Every legacy path answers `legacy`, every admin path "forbidden", every any-login path "pass". */
async function assertAnswers(who: Person, legacy: "pass" | "forbidden", why: string) {
  const wrong: Array<{ path: string; actual: string }> = [];
  const check = async (path: string, expected: string) => {
    const actual = await run(path, who);
    if (actual !== expected) wrong.push({ path, actual });
  };
  for (const prefix of LEGACY_ONLY) for (const path of PATHS(prefix)) await check(path, legacy);
  for (const prefix of ADMIN_ONLY) await check(prefix, "forbidden");
  for (const prefix of ANY_LOGIN) await check(prefix, "pass");
  assert.deepEqual(wrong, [], why);
}

test("the prefixes are read from POLICIES", () => {
  assert.ok(LEGACY_ONLY.includes("/repo") && LEGACY_ONLY.includes("/teaching"), LEGACY_ONLY.join());
  assert.deepEqual(ADMIN_ONLY, ["/admin", "/progress"]);
  assert.ok(ANY_LOGIN.includes("/training") && ANY_LOGIN.includes("/dashboard"), ANY_LOGIN.join());
  assert.equal(LEGACY_ONLY.length + ADMIN_ONLY.length + ANY_LOGIN.length, (source.match(/^ {2}\{ prefix: /gm) ?? []).length, "a POLICIES row has a shape this test does not read");
});

for (const role of ["teacher", "mentor"] as const) {
  const grants: Array<[string, (p: Person) => Promise<void>]> = [
    ["a live programme role", async (p) => void (await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "training_observer" }))],
    [
      "an active ASCEND profile whose enrolment is completed",
      async (p) => {
        const participant = await row("ascend_participants", { full_name: `Participant ${t}`, institution_kind: "na", user_id: p.id });
        const enrolment = await row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: participant });
        await pg.query("UPDATE programme_enrolments SET status = 'completed', ended_on = current_date WHERE id = $1", [enrolment]);
      },
    ],
  ];
  for (const [what, grant] of grants) {
    test(`a ${role} whose record is inactive but who holds ${what}: the proxy refuses the role-gated prefixes, and only those`, { skip }, async () => {
      const p = await person(role);
      await assertAnswers(p, "pass", `control: an active ${role} (her token says ${role})`);
      await grant(p);
      await setActive(role, p.record, false);
      await assertAnswers(p, "forbidden", "kept as a member: the role in the token must not decide");
      await setActive(role, p.record, true);
      await assertAnswers(p, "pass", "reactivated: back at once");
    });
  }
}

test("a teacher re-roled to member while her token still says teacher: the proxy answers with the role in the database", { skip }, async () => {
  const p = await person("teacher");
  await assertAnswers(p, "pass", "control: an active teacher");
  await pg.query("UPDATE users SET role = 'member' WHERE id = $1", [p.id]);
  await assertAnswers(p, "forbidden", "re-roled: the role in the token must not decide");
});
