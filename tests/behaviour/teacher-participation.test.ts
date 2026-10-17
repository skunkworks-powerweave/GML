// A teacher's participation card (spec 172, AR-03): on her profile, the
// programmes she is enrolled in, the programme roles her login holds and her
// certifications -- for an indigenous trainer, all three at once.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";

test("her profile shows her enrolment, her indigenous-trainer role and her certification", { skip }, async () => {
  const { default: Profile } = await import("../../apps/web/src/app/(authenticated)/repo/teacher/[id]/page.tsx");
  await withClient(async (c) => {
    const t = tag("participation");
    const f = fixture(c, t);
    try {
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
      const user = await f.user("teacher", "dolkar");
      const teacher = await f.row("teachers", { school_id: school, full_name: `Dolkar ${t}`, user_id: user });
      await f.row("programme_enrolments", { programme_id: RTT, cohort_id: RTT_ALL, teacher_id: teacher });
      const cert = await f.row("certifications", { user_id: user, teacher_id: teacher, kind: "indigenous_trainer", certified_on: "2025-04-01" });
      await f.row("programme_staff", { user_id: user, programme_id: RTT, staff_role: "indigenous_trainer", certification_id: cert, valid_from: "2025-05-01" });

      signIn({ id: await f.user("programme_admin", "pa"), role: "programme_admin" });
      request.cookies = { "gml-device": "desktop" };
      const html = text(await render(withAppRouter(await Profile({ params: Promise.resolve({ id: teacher }) }))));
      assert.match(html, /Programmes/);
      assert.match(html, /Indigenous trainer · Refresher Teacher Training/);
      assert.match(html, /2025-05-01–present/);
      assert.match(html, /Certified indigenous trainer 2025-04-01/);
      assert.match(html, /Refresher Teacher Training · All RTT participants Active/, "her RTT enrolment");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
