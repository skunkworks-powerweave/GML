// The UAT-only Help features: feedback reports and user-guide downloads.
// Off without their folders; one tester never reads another's; no address,
// form content or id is kept.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { fixture } from "./_admin-fixture.js";

stubSupabaseServer();
const skip = needsDatabase();
const dir = mkdtempSync(join(tmpdir(), "uat-fb-"));
after(async () => {
  delete process.env.UAT_FEEDBACK_DIR;
  delete process.env.UAT_GUIDES_DIR;
  rmSync(dir, { recursive: true, force: true });
  if (!skip) await closeAppDb();
});

const actions = () => import("../../apps/web/src/lib/tour/actions.ts");
const csv = () => import("../../apps/web/src/app/api/admin/uat-feedback/route.ts");
const guide = () => import("../../apps/web/src/app/api/guide/route.ts");
const get = async (doc: string) => (await guide()).GET(new Request(`http://x/api/guide?doc=${doc}`));
const report = { kind: "confusing" as const, comment: "=HYPERLINK(1) where is Next?", testId: "1.07", pathname: "/rtt/subject/8d9e2f6a-1111-4222-8333-abcdefabcdef", device: "phone" as const };

test("feedback: off without its folder; a tester can send, only a super admin can read", { skip }, async () => {
  await withClient(async (c) => {
    const f = fixture(c, tag("uatfb"));
    try {
      const teacher = await f.user("teacher");
      const boss = await f.user("super_admin");
      const { sendUatFeedback, helpConfig } = await actions();

      delete process.env.UAT_FEEDBACK_DIR;
      signIn({ id: teacher, role: "teacher", email: "one@testers.uat.test" });
      assert.deepEqual(await sendUatFeedback(report), { ok: false });
      assert.equal((await helpConfig())!.feedback, false);
      signIn({ id: boss, role: "super_admin" });
      assert.equal((await (await csv()).GET()).status, 404);

      process.env.UAT_FEEDBACK_DIR = dir;
      signIn(null);
      assert.deepEqual(await sendUatFeedback(report), { ok: false });
      assert.equal((await (await csv()).GET()).status, 401);

      signIn({ id: teacher, role: "teacher", email: "one@testers.uat.test" });
      assert.deepEqual(await sendUatFeedback(report), { ok: true });
      assert.deepEqual(await sendUatFeedback({ ...report, testId: "<script>" }), { ok: false });
      assert.equal((await (await csv()).GET()).status, 403, "a tester never reads the reports");

      signIn({ id: boss, role: "super_admin" });
      const res = await (await csv()).GET();
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes("one@testers.uat.test") && text.includes("1.07"));
      assert.ok(text.includes("/rtt/subject/[id]"), "the screen is the route");
      assert.ok(!text.includes("8d9e2f6a"), "no record id is kept");
      assert.ok(text.includes("'=HYPERLINK"), "a formula is escaped");
    } finally {
      await f.cleanup();
    }
  });
});

test("guides: fixed names only, the role's own for 'mine', nothing without a sign-in", { skip }, async () => {
  await withClient(async (c) => {
    const f = fixture(c, tag("uatguide"));
    try {
      const teacher = await f.user("teacher");
      const { helpConfig, pageTour } = await actions();
      writeFileSync(join(dir, "GML_Quick_Start_Guide.pdf"), "%PDF-quick");
      writeFileSync(join(dir, "GML_Guide_Teacher.pdf"), "%PDF-teacher");
      writeFileSync(join(dir, "GML_Guide_Super_Admin.pdf"), "%PDF-boss");
      writeFileSync(join(dir, "secret.txt"), "no");

      signIn({ id: teacher, role: "teacher" });
      delete process.env.UAT_GUIDES_DIR;
      assert.equal((await get("quick")).status, 404);
      process.env.UAT_GUIDES_DIR = dir;
      assert.deepEqual((await helpConfig())!.guides, ["quick", "mine"]);
      assert.equal(await (await get("mine")).text(), "%PDF-teacher", "her own role's guide, never another's");
      for (const doc of ["secret.txt", "../secret.txt", "GML_Guide_Super_Admin.pdf", "complete", ""]) {
        assert.equal((await get(doc)).status, 404, doc);
      }
      // The trainer's guide is offered to whoever reviews a cohort, whatever the role.
      writeFileSync(join(dir, "GML_Who_Does_What.pdf"), "%PDF-who");
      writeFileSync(join(dir, "GML_Guide_ASCEND_Trainer.pdf"), "%PDF-trainer");
      assert.deepEqual((await helpConfig())!.guides, ["who", "quick", "mine"]);
      const ascend = "00000000-0000-0000-0000-000000000102";
      const cohort = await f.row("cohorts", { programme_id: ascend, code: `G${Date.now() % 1e7}`, label: "Invented cohort" });
      await f.row("programme_staff", { user_id: teacher, programme_id: ascend, cohort_id: cohort, staff_role: "trainer", reviews_submissions: true });
      assert.deepEqual((await helpConfig())!.guides, ["who", "quick", "mine", "trainer"]);
      assert.equal(await (await get("trainer")).text(), "%PDF-trainer");
      // A trainer who signs in as a plain member takes no part in ASCEND; a teacher who takes part has both guides.
      writeFileSync(join(dir, "GML_Guide_ASCEND_Participant.pdf"), "%PDF-participant");
      const { guideList } = await import("../../apps/web/src/lib/uat/guides.ts");
      assert.deepEqual(guideList("member", { trainer: true, participant: false }), ["who", "quick", "trainer"]);
      assert.deepEqual(guideList("member", { trainer: false, participant: true }), ["who", "quick", "mine"]);
      assert.deepEqual(guideList("teacher", { trainer: false, participant: true }), ["who", "quick", "mine", "ascend"]);
      signIn(null);
      assert.equal((await get("quick")).status, 401);
      assert.equal(await pageTour("/dashboard"), null, "no tour text for a visitor");

      // A tour is only given to a role that may open its screen.
      signIn({ id: teacher, role: "teacher" });
      assert.ok((await pageTour("/dashboard"))!.steps.length >= 1);
      assert.equal(await pageTour("/admin/gates"), null);
    } finally {
      await f.cleanup();
    }
  });
});
