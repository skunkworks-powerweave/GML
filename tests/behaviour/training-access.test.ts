// Programme duties decide training access, read per request (spec 172, RT-14; ADR-07).
//
// The capability map's duty/role table must equal the database's
// (public.duty_fits_role, _post/019), and a role, duty or certification that
// ends stops granting on the very next read -- no token, no cache across
// requests. A certification that simply runs out (valid_until passes, nothing
// is written) ends access too, and no duty can be taken beyond it.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import "./_ui.js"; // the @/ alias and server-only stub
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { closeAppDb } from "./_server-actions.js";

const skip = needsDatabase();
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
after(closeAppDb);
const lib = () => import("../../apps/web/src/lib/training/access.ts");
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const DAY = 86_400_000;
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * DAY));

test("the duty/role table equals the database's, and every duty has capabilities", { skip }, async () => {
  const { DUTY_FITS_ROLE, DUTY_CAPABILITIES } = await lib();
  const schema = webRequire("@gml/db/schema") as typeof import("@gml/db/schema");
  assert.deepEqual(Object.keys(DUTY_FITS_ROLE).sort(), [...schema.SESSION_RESPONSIBILITIES].sort());
  assert.deepEqual(Object.keys(DUTY_CAPABILITIES).sort(), [...schema.SESSION_RESPONSIBILITIES].sort());
  // AP-D: GML administrators record attendance; no duty writes anything but an observation.
  const writes = new Set(Object.values(DUTY_CAPABILITIES).flat().filter((c) => !c.endsWith(".view") && !c.endsWith(".read")));
  assert.deepEqual([...writes], ["observation.write"]);
  assert.deepEqual(
    Object.entries(DUTY_CAPABILITIES).filter(([, can]) => can.includes("attendance.view")).map(([duty]) => duty).sort(),
    ["assistant_trainer", "trainer"],
    "a trainer and an assistant read their session's sheet; an observer and support do not",
  );
  assert.deepEqual(
    Object.entries(DUTY_CAPABILITIES).filter(([, can]) => can.includes("material.read")).map(([duty]) => duty),
    ["trainer"],
    "RT-21: only a trainer duty reads its session's material",
  );
  await withClient(async (c) => {
    for (const duty of schema.SESSION_RESPONSIBILITIES) {
      for (const role of schema.STAFF_ROLES_IN_PROGRAMME) {
        const { rows } = await c.query("SELECT public.duty_fits_role($1, $2) AS ok", [duty, role]);
        assert.equal(rows[0].ok, (DUTY_FITS_ROLE[duty] as readonly string[]).includes(role), `${duty} <- ${role}`);
      }
    }
  });
});

test("a duty grants only its capabilities on its own session, and stops on the next read once ended", { skip }, async () => {
  const { trainingContext, dutyFor } = await lib();
  await withClient(async (c) => {
    const t = tag("access");
    const f = fixture(c, t);
    try {
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
      const session = (n: number) =>
        f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: n, title: `S${n} ${t}`, scheduled_at: new Date(Date.now() + n * DAY) });
      const [s1, s2] = [await session(1), await session(2)];
      const trainerUser = await f.user("member", "trainer");
      const trainer = await f.row("programme_staff", { user_id: trainerUser, programme_id: programme, staff_role: "trainer" });
      const duty = await f.row("session_staff", { rtt_session_id: s1, programme_staff_id: trainer, user_id: trainerUser, responsibility: "trainer" });
      const observerUser = await f.user("member", "observer");
      const observer = await f.row("programme_staff", { user_id: observerUser, programme_id: programme, staff_role: "training_observer" });
      await f.row("session_staff", { rtt_session_id: s1, programme_staff_id: observer, user_id: observerUser, responsibility: "training_observer" });

      const db = appDb();
      const ctx = await trainingContext(db, trainerUser);
      assert.deepEqual(ctx.staffIds, [trainer]);
      assert.equal(ctx.rtt, false, "a role in another programme is not an RTT role");
      assert.ok(dutyFor(ctx, "attendance.view", s1), "the trainer views her own session's attendance");
      assert.equal(dutyFor(ctx, "attendance.view", s2), null, "not a session she is not staffed on");
      assert.equal(dutyFor(ctx, "observation.write", s1), null, "a trainer does not write observations");
      assert.ok(dutyFor(ctx, "material.read", s1), "the trainer reads her own session's material");
      assert.equal(dutyFor(ctx, "material.read", s2), null, "not another session's");
      const obs = await trainingContext(db, observerUser);
      assert.ok(dutyFor(obs, "observation.write", s1));
      assert.equal(dutyFor(obs, "attendance.view", s1), null, "an observer does not see the attendance sheet");
      assert.equal(dutyFor(obs, "material.read", s1), null, "nor the material");

      await c.query("UPDATE session_staff SET removed_at = now(), removed_by_user_id = NULL, removal_reason = 't' WHERE id = $1", [duty]);
      assert.equal(dutyFor(await trainingContext(db, trainerUser), "attendance.view", s1), null, "a removed duty grants nothing");
      await c.query("UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1", [observer]);
      assert.deepEqual(await trainingContext(db, observerUser), { staffIds: [], rtt: false, duties: [] }, "a revoked role grants nothing");

      // An indigenous trainer's access rests on her certification, live today.
      const teacherUser = await f.user("teacher", "dolkar");
      const teacher = await f.row("teachers", { school_id: school, full_name: `Dolkar ${t}`, user_id: teacherUser });
      const cert = await f.row("certifications", { user_id: teacherUser, teacher_id: teacher, kind: "indigenous_trainer", certified_on: day(-100) });
      const indigenous = await f.row("programme_staff", { user_id: teacherUser, programme_id: programme, staff_role: "indigenous_trainer", certification_id: cert });
      await f.row("session_staff", { rtt_session_id: s2, programme_staff_id: indigenous, user_id: teacherUser, responsibility: "trainer" });
      assert.ok(dutyFor(await trainingContext(db, teacherUser), "attendance.view", s2));
      await c.query("UPDATE certifications SET revoked_at = now(), revoke_reason = 't' WHERE id = $1", [cert]);
      assert.deepEqual(await trainingContext(db, teacherUser), { staffIds: [], rtt: false, duties: [] }, "a revoked certification ends her training access");
    } finally {
      await f.cleanup();
    }
  });
});

test("trainingContext says whether a live role is RTT's: a trainer or volunteer, not an ended role or another programme's", { skip }, async () => {
  const { trainingContext } = await lib();
  const RTT = "00000000-0000-0000-0000-000000000101";
  await withClient(async (c) => {
    const t = tag("accessrtt");
    const f = fixture(c, t);
    try {
      const other = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
      const role = async (name: string, programme: string, extra: Record<string, unknown> = {}) => {
        const user = await f.user("member", name);
        await f.row("programme_staff", { user_id: user, programme_id: programme, staff_role: "trainer", ...extra });
        return (await trainingContext(appDb(), user)).rtt;
      };
      assert.equal(await role("rttstaff", RTT), true, "an RTT trainer");
      assert.equal(await role("rttvol", RTT, { staff_role: "support", engagement: "volunteer" }), true, "an RTT volunteer");
      assert.equal(await role("other", other), false, "another programme's trainer");
      assert.equal(await role("ended", RTT, { valid_from: day(-30), valid_to: day(-1) }), false, "an RTT role that has ended");
    } finally {
      await f.cleanup();
    }
  });
});

test("a certification that runs out ends an indigenous trainer's access with nothing written, and no duty is taken past it", { skip }, async () => {
  const { trainingContext, dutyFor } = await lib();
  await withClient(async (c) => {
    const t = tag("expiry");
    const f = fixture(c, t);
    try {
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
      const session = (n: number, at: number) =>
        f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: n, title: `S${n} ${t}`, scheduled_at: new Date(Date.now() + at * DAY) });
      const [held, later] = [await session(1, -5), await session(2, 3)];
      // Two indigenous trainers, each staffed on the held session; one certification ends today, the other ended yesterday.
      const trainerUntil = async (label: string, validUntil: string) => {
        const user = await f.user("teacher", label);
        const teacher = await f.row("teachers", { school_id: school, full_name: `${label} ${t}`, user_id: user });
        const cert = await f.row("certifications", { user_id: user, teacher_id: teacher, kind: "indigenous_trainer", certified_on: day(-100), valid_until: validUntil });
        const role = await f.row("programme_staff", { user_id: user, programme_id: programme, staff_role: "indigenous_trainer", certification_id: cert, valid_from: day(-30) });
        await f.row("session_staff", { rtt_session_id: held, programme_staff_id: role, user_id: user, responsibility: "trainer" });
        return { user, role };
      };
      const live = await trainerUntil("lhamo", day(0));
      const expired = await trainerUntil("dolkar", day(-1));

      const db = appDb();
      const ctx = await trainingContext(db, live.user);
      assert.deepEqual(ctx.staffIds, [live.role], "a certification live today keeps her role");
      assert.ok(dutyFor(ctx, "material.read", held), "and her duty");
      assert.deepEqual(await trainingContext(db, expired.user), { staffIds: [], rtt: false, duties: [] }, "ended yesterday, with no update: no role and no duty");
      const { rows } = await c.query("SELECT revoked_at, valid_to FROM programme_staff WHERE id = $1", [expired.role]);
      assert.deepEqual(rows, [{ revoked_at: null, valid_to: null }], "nothing was written to end it");

      await assert.rejects(
        c.query("INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility) VALUES ($1, $2, $3, 'trainer')", [later, live.role, live.user]),
        (err: { constraint?: string }) => err.constraint === "session_staff_consistent",
        "a session after the certification's last day cannot be staffed by her",
      );
    } finally {
      await f.cleanup();
    }
  });
});
