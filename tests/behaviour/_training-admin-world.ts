// The rows the training-delivery and ASCEND admin tests share (spec 172 R4, R5):
// a place, a few logins, a tracking programme with two cohorts, and helpers
// that make teachers with logins, sessions on a date and certifications. Every
// row is made through the fixture, so `cleanup` removes it again.

import type { Fixture } from "./_admin-fixture.js";

export const RTT = "00000000-0000-0000-0000-000000000101";
export const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const DAY = 86_400_000;

/** The IST date n days from now, as the database's triggers compute it. */
export const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * DAY));
/** A timestamp n days from now, for a session's time. */
export const at = (n: number) => new Date(Date.now() + n * DAY).toISOString();

export async function trainingWorld(f: Fixture, t: string) {
  const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  const admin = await f.user("programme_admin", "padmin");
  const sadmin = await f.user("super_admin", "sadmin");
  const teacherUser = await f.user("teacher", "tuser");
  const member = await f.user("member", "member");
  /** A teacher record with her own login. */
  const teacherOf = async (name: string) => {
    const user = await f.user("teacher", name);
    const teacher = await f.row("teachers", { school_id: school, full_name: `${name} ${t}`, user_id: user });
    return { user, teacher, name: `${name} ${t}` };
  };
  const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `Tracking ${t}`, workflow: "tracking" });
  const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const otherCohort = await f.row("cohorts", { programme_id: programme, code: "C2", label: `C2 ${t}` });
  let seq = 0;
  /** A session of the tracking programme, `n` days from now. */
  const session = (n: number, cohortId = cohort) =>
    f.row("rtt_sessions", { programme_id: programme, cohort_id: cohortId, sequence: ++seq, title: `S${seq} ${t}`, scheduled_at: at(n) });
  const certify = (p: { user: string; teacher: string }, extra: Record<string, unknown> = {}) =>
    f.row("certifications", { user_id: p.user, teacher_id: p.teacher, kind: "indigenous_trainer", certified_on: day(-400), ...extra });
  const staff = (userId: string, role: string, extra: Record<string, unknown> = {}) =>
    f.row("programme_staff", { user_id: userId, programme_id: programme, staff_role: role, ...extra });
  const duty = (sessionId: string, staffId: string, userId: string, responsibility: string) =>
    f.row("session_staff", { rtt_session_id: sessionId, programme_staff_id: staffId, user_id: userId, responsibility });
  return { district, zone, school, admin, sadmin, teacherUser, member, teacherOf, programme, cohort, otherCohort, session, certify, staff, duty };
}

export type TrainingWorld = Awaited<ReturnType<typeof trainingWorld>>;
