// MEL export hardening (findings F2, F3, F6).
//
//   F2  a filter value the export does not recognise is a 400, never "no filter"
//       (it used to hand back every participant's row for ?cohort=garbage);
//   F3  the file leaves only if its audit row was written (503 otherwise);
//   F6  every role but programme_admin and super_admin, and anonymous, is
//       refused, on every filter and set, before anything is read.
//
// The dashboard PAGE keeps ignoring an unrecognised value: that is pinned in
// mel-dashboard.test.ts (melFilter).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient } from "./_harness.js";
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { melWorld } from "./_mel-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const route = () => import("../../apps/web/src/app/api/admin/programmes/mel/export/route.ts");
const dash = () => import("../../apps/web/src/lib/mel/dashboard.ts");
const UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("melFilterStrict: a present value that is not recognised is refused by name; blank and valid are accepted", async () => {
  const { melFilterStrict } = await dash();
  assert.deepEqual(melFilterStrict({}), { ok: true, filter: { cohortId: null, districtId: null, zoneId: null, consent: null, baseline: null, endline: null } });
  assert.deepEqual(melFilterStrict({ cohort: "", consent: "" }).ok, true, "a blank value (the page's own form posts one) is no filter");
  assert.deepEqual(melFilterStrict({ cohort: UUID, consent: "verified", baseline: "submitted", endline: "not_started" }).ok, true);
  for (const [k, v] of [["cohort", "garbage"], ["district", "1"], ["zone", "x".repeat(40)], ["consent", "everything"], ["baseline", "done"], ["endline", "VERIFIED"]] as const) {
    assert.deepEqual(melFilterStrict({ [k]: v }), { ok: false, param: k }, `${k}=${v}`);
  }
  assert.deepEqual(melFilterStrict({ cohort: [UUID, UUID] }), { ok: false, param: "cohort" }, "a repeated parameter is ambiguous");
  // The first bad one is named even beside good ones.
  assert.deepEqual(melFilterStrict({ cohort: UUID, consent: "nope" }), { ok: false, param: "consent" });
});

test("the export refuses an unrecognised filter with 400 and serves nothing, writing no audit row", { skip }, async () => {
  const mod = await route();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-eg1");
    try {
      const a = await x.person("alpha");
      await x.consent(a, "verified");
      await x.respond(a, "baseline", 3);
      const admin = await x.f.user("programme_admin", "pa");
      signIn({ id: admin, role: "programme_admin" });
      const get = (qs: string) => mod.GET(new Request(`http://x/api/admin/programmes/mel/export${qs}`));
      const audits = async () => Number((await c.query(`SELECT count(*) FROM audit_log WHERE action = 'mel.export' AND user_id = $1`, [admin])).rows[0].count);

      for (const qs of ["?cohort=garbage", "?district=1", "?zone=%00", "?consent=everything", "?baseline=done", "?endline=VERIFIED", `?cohort=${x.cohort}&consent=nope`, `?cohort=${x.cohort}&cohort=${x.cohort}`, "?set=tracking&cohort=garbage", "?Cohort=" + UUID, "?cohort_id=" + UUID, "?consent=verified&extra=1"]) {
        const res = await get(qs);
        assert.equal(res.status, 400, qs);
        const body = await res.json();
        assert.equal(body.error, "invalid_filter", qs);
        assert.ok(!JSON.stringify(body).includes("Person"), "no data in the refusal");
      }
      assert.equal(await audits(), 0, "a refused request is not an export");

      // The valid forms still work: a good filter, a blank one, none, and an unknown set (the responses, as before).
      assert.equal((await get(`?cohort=${x.cohort}`)).status, 200);
      assert.equal((await get(`?cohort=&consent=`)).status, 200);
      assert.equal((await get(``)).status, 200);
      assert.equal((await get(`?set=nonsense`)).status, 200);
      assert.equal(await audits(), 4);
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});

test("the file is served only if its audit row was written", { skip }, async () => {
  const mod = await route();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-eg2");
    try {
      const a = await x.person("alpha");
      await x.consent(a, "verified");
      await x.respond(a, "baseline", 3);
      const admin = await x.f.user("programme_admin", "pa");
      signIn({ id: admin, role: "programme_admin" });
      const get = (qs: string) => mod.GET(new Request(`http://x/api/admin/programmes/mel/export${qs}`));

      // The audit write fails (an injected fault on this administrator's rows only): no file, 503, no names in the answer.
      const res = await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'mel.export' AND NEW.user_id = '${admin}'`, () => get(`?cohort=${x.cohort}`));
      assert.equal(res.status, 503);
      assert.match(res.headers.get("content-type") ?? "", /json/);
      const text = await res.text();
      assert.ok(!text.includes("Person") && !text.includes("participant_name"), "nothing of the file came out");
      assert.equal(JSON.parse(text).error, "audit_unavailable");
      assert.equal(Number((await c.query(`SELECT count(*) FROM audit_log WHERE action = 'mel.export' AND user_id = $1`, [admin])).rows[0].count), 0);

      // With the fault gone it is served and audited.
      assert.equal((await get(`?cohort=${x.cohort}`)).status, 200);
      assert.equal(Number((await c.query(`SELECT count(*) FROM audit_log WHERE action = 'mel.export' AND user_id = $1`, [admin])).rows[0].count), 1);
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});

test("every role but the two administrators, and anonymous, is refused on every set and filter, before any read", { skip }, async () => {
  const mod = await route();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-eg3");
    try {
      const a = await x.person("alpha");
      await x.consent(a, "verified");
      await x.respond(a, "baseline", 3);
      const get = (qs: string) => mod.GET(new Request(`http://x/api/admin/programmes/mel/export${qs}`));
      const queries = ["", "?set=tracking", `?set=responses&cohort=${x.cohort}`, "?cohort=garbage"]; // even a bad filter is 403, not 400: the role is checked first
      for (const role of ["member", "teacher", "observer", "mentor"]) {
        signIn({ id: await x.f.user(role, `r-${role}`), role });
        for (const qs of queries) assert.equal((await get(qs)).status, 403, `${role} ${qs}`);
      }
      signIn(null);
      for (const qs of queries) assert.equal((await get(qs)).status, 401, `anonymous ${qs}`);
      // The two that may.
      for (const role of ["programme_admin", "super_admin"]) {
        signIn({ id: await x.f.user(role, `ok-${role}`), role });
        assert.equal((await get(`?cohort=${x.cohort}`)).status, 200, role);
      }
      // Nothing was audited for a refused call.
      assert.equal(Number((await c.query(`SELECT count(*) FROM audit_log WHERE action = 'mel.export' AND user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`r-%.${x.t}@example.test`])).rows[0].count), 0);
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});
