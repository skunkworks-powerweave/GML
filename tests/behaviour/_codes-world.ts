// People of ASCEND with a login at the sign-in service, for the tests of usernames and one-time codes (spec 175): the MEL
// world's participants, ./_fake_gotrue.ts for the service, and the stand-in for its table of logins. All invented.

import { appProvider, closeAppDb, freshIp, resetRequest, webRequire } from "./_app-api.ts";
import { randomUUID } from "node:crypto";
import { authUsersTable } from "./_fake_gotrue.ts";
import { ASCEND, melWorld } from "./_mel-world.js";

const lib = () => import("../../apps/web/src/lib/ascend/sign-in-codes.ts");
export const newPassword = () => `Own-${randomUUID()}`;

export async function codesWorld(label: string) {
  const p = await appProvider();
  const m = await melWorld(p.pg, label);
  const dropAuthUsers = await authUsersTable();
  const logins: string[] = [];
  let n = 0;
  /** Everything that must be readable nowhere afterwards. */
  const secrets = new Set<string>();

  /** The login of a users row at the service: confirmed, never used, with a password that nobody knows. */
  const atService = async (userId: string) => {
    const u = await p.account(userId, { must_change_password: true });
    logins.push(userId);
    await p.pg.query("INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, now())", [userId, u.email]);
    return u;
  };
  const person = async (name: string, opts: Parameters<typeof m.person>[1] = {}) => {
    const x = await m.person(`${name}${++n}`, opts);
    return { ...x, login: await atService(x.user) };
  };
  const administrator = async (role: "programme_admin" | "super_admin", name: string = role) => ({ id: await m.f.user(role, name), role });
  const programmeAdmin = await administrator("programme_admin");
  const superAdmin = await administrator("super_admin");

  // What makes a login more than a participant's.
  let school: string | undefined;
  const teacher = async (user: string) => {
    school ??= await m.f.row("schools", { zone_id: (await m.place()).zone1, name: `School ${m.t}`, code: m.t.slice(-12) });
    return m.f.row("teachers", { school_id: school, full_name: `Teacher ${m.t}`, user_id: user });
  };
  const mentor = (user: string) => m.f.row("mentors", { name: `Mentor ${m.t}`, user_id: user });
  /** On duty, without an end or until so many days from today. */
  const trainer = async (user: string, until: number | null = null) => {
    const id = await m.f.row("programme_staff", { user_id: user, programme_id: ASCEND, staff_role: "trainer" });
    if (until !== null) await p.pg.query("UPDATE programme_staff SET valid_from = valid_from - 9, valid_to = valid_from + $2::int WHERE id = $1", [id, until]);
    return id;
  };

  /** A code for this participant, or the reason why there is none. */
  const issue = async (x: { participant: string }, by: { id: string; role: "programme_admin" | "super_admin" } = programmeAdmin, purpose: "first" | "renewal" = "first") => {
    resetRequest({ "x-real-ip": freshIp() });
    const r = await (await lib()).issueCode(by, x.participant, purpose);
    if (r.ok) for (const s of [r.issued.code, r.issued.code.replace("-", ""), r.issued.username]) secrets.add(s);
    return r.ok ? r.issued : r.error;
  };
  /** The same, when it must work. */
  const code = async (...args: Parameters<typeof issue>) => {
    const r = await issue(...args);
    if (typeof r === "string") throw new Error(`no code: ${r}`);
    return r;
  };
  /** Use one: "ok", or what the person is told. */
  const use = async (c: { username: string; code: string }, password = newPassword(), ip = freshIp()) => {
    resetRequest({ "x-real-ip": ip });
    secrets.add(password);
    const r = await (await lib()).redeemCode({ ...c, password });
    return r.ok ? "ok" : r.error;
  };
  const cancel = async (x: { participant: string }, by = programmeAdmin as { id: string; role: "programme_admin" | "super_admin" }) => {
    resetRequest({ "x-real-ip": freshIp() });
    return (await lib()).cancelCode(by, x.participant);
  };
  const codesOf = async (x: { participant: string }) =>
    (await p.pg.query("SELECT * FROM ascend_sign_in_codes WHERE participant_id = $1 ORDER BY issued_at", [x.participant])).rows as Record<string, any>[];
  /** Whether the service lets this password in. */
  const opens = async (email: string, password: string) => (await p.fake.deviceSignIn(email, password)).status === 200;
  const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;

  const finish = async () => {
    p.fake.setFault(null);
    await m.finish();
    await p.pg.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [logins]);
    await dropAuthUsers();
    await p.close();
    await closeAppDb();
  };
  return { ...m, p, db, secrets, atService, person, teacher, mentor, trainer, administrator, programmeAdmin, superAdmin, issue, code, use, cancel, codesOf, opens, finish };
}
export type CodesWorld = Awaited<ReturnType<typeof codesWorld>>;
