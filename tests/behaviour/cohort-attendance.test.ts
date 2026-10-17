// Attendance at a cohort's session (spec 172, AS-07) -- ASCEND's webinars and
// in-person days -- through the real marking page and server action.
//
// The roster is the cohort's open enrolments (an ASCEND leader, or a teacher
// enrolled in ASCEND), plus anyone already marked; never another cohort's.
// Marks are keyed by enrolment, stamped with who took them. An admin or the
// trainer staffed on the session marks; nobody else; nothing on a cancelled
// session.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { signIn, outcome, form, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, openingTags, attr, decodeEntities } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const sessionPage = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

test("a cohort session's roster, marks keyed by enrolment, and who may take them", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cohort-att");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `ASC ${t}`, workflow: "tracking" });
      const c1 = await f.row("cohorts", { programme_id: programme, code: "C1", label: `Cohort one ${t}` });
      const c2 = await f.row("cohorts", { programme_id: programme, code: "C2", label: `Cohort two ${t}` });
      const leader = (name: string) => f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "institution", institution_name: `DIET ${name}` });
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `School ${t}`, code: `s${t.slice(-11)}` });
      const head = await f.row("teachers", { school_id: school, full_name: `Headmaster ${t}` });
      const dolmaLeader = await leader("Dolma");
      const dolma = await f.row("programme_enrolments", { programme_id: programme, cohort_id: c1, ascend_participant_id: dolmaLeader });
      const left = await f.row("programme_enrolments", { programme_id: programme, cohort_id: c1, ascend_participant_id: await leader("Left"), status: "withdrawn", ended_on: "2026-01-01" });
      const other = await f.row("programme_enrolments", { programme_id: programme, cohort_id: c2, ascend_participant_id: await leader("Other") });
      const headEnrol = await f.row("programme_enrolments", { programme_id: programme, cohort_id: c1, teacher_id: head });
      const session = await f.row("rtt_sessions", { programme_id: programme, cohort_id: c1, sequence: 1, title: `Webinar ${t}`, type: "webinar", scheduled_at: new Date(Date.now() - 86_400_000) });
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [session]);

      const admin: TestUser = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const open = async (who: TestUser) => {
        signIn(who);
        const { default: Page } = await sessionPage();
        return outcome(async () => render(withAppRouter(await Page({ params: Promise.resolve({ rttSessionId: session }), searchParams: Promise.resolve({}) }))));
      };
      const save = async (who: TestUser, marks: Record<string, string>, intent = "save") => {
        signIn(who);
        const { saveAttendanceAction } = await actions();
        const fields: Record<string, string> = { rttSessionId: session, intent };
        for (const [k, v] of Object.entries(marks)) fields[`status:${k}`] = v;
        return outcome(() => saveAttendanceAction(form(fields)));
      };
      const marks = async () =>
        new Map((await c.query(`SELECT enrolment_id, status, marked_by_user_id FROM rtt_attendance WHERE rtt_session_id = $1`, [session])).rows.map((r) => [r.enrolment_id, r]));

      // /attendance lists RTT sessions by subject; an admin reaches this one from the sessions table.
      const link = ADMIN_ENTITIES["rtt-sessions"]!.rowLinks!.find((l) => l.key === "attendance")!;
      assert.equal(link.href({ id: session, status: "scheduled" }), `/attendance/${session}`);
      assert.equal(link.show!({ id: session, status: "cancelled" }), false, "not on a cancelled session");

      const page = await open(admin);
      assert.equal(page.kind, "returned", JSON.stringify(page));
      assert.match(String((page as { value: unknown }).value), /href="\/admin\/data\/rtt-sessions"/, "and Back returns there");
      const html = String((page as { value: unknown }).value);
      const ids = openingTags(html, "li").map((tg) => attr(tg, "data-enrolment-id")).filter(Boolean);
      assert.deepEqual(new Set(ids), new Set([dolma, headEnrol]), "her cohort's open enrolments, no one else");
      assert.match(text(html), new RegExp(`ASC ${t} · Cohort one ${t}`));
      assert.match(text(html), new RegExp(`DIET Dolma`), "where she works");

      assert.deepEqual(await save(admin, { [dolma]: "present", [headEnrol]: "late" }), { kind: "redirect", location: `/attendance/${session}?saved=2` });
      const m = await marks();
      assert.equal(m.get(dolma)?.status, "present");
      assert.equal(m.get(headEnrol)?.marked_by_user_id, admin.id);
      assert.deepEqual(await save(admin, { [other]: "present" }), { kind: "redirect", location: `/attendance/${session}?error=not_on_roster` }, "another cohort's");
      assert.deepEqual(await save(admin, { [left]: "present" }), { kind: "redirect", location: `/attendance/${session}?error=not_on_roster` }, "a withdrawn enrolment");
      assert.deepEqual(await save(admin, { [dolma]: "present" }), { kind: "redirect", location: `/attendance/${session}?saved=0` }, "an unchanged mark is not rewritten");

      // The trainer staffed on it marks; an unstaffed member does not.
      const trainer: TestUser = { id: await f.user("member", "trainer"), role: "member" };
      const staff = await f.row("programme_staff", { user_id: trainer.id, programme_id: programme, staff_role: "trainer", cohort_id: c1, valid_from: "2026-01-01" });
      await f.row("session_staff", { rtt_session_id: session, programme_staff_id: staff, user_id: trainer.id, responsibility: "trainer" });
      assert.deepEqual(await save(trainer, { [dolma]: "excused" }), { kind: "redirect", location: `/attendance/${session}?saved=1` });
      assert.equal((await marks()).get(dolma)?.marked_by_user_id, trainer.id);
      // She never marks herself (plan E.9 B): a trainer enrolled in the cohort she trains is off her own roster.
      await c.query(`UPDATE ascend_participants SET user_id = $1 WHERE id = $2`, [trainer.id, dolmaLeader]);
      try {
        const own = await open(trainer);
        assert.equal(own.kind, "returned", JSON.stringify(own));
        const ownIds = openingTags(String((own as { value: unknown }).value), "li").map((tg) => attr(tg, "data-enrolment-id"));
        assert.ok(!ownIds.includes(dolma) && ownIds.includes(headEnrol), "her own row is not on her roster; the others are");
        assert.deepEqual(await save(trainer, { [dolma]: "present" }), { kind: "redirect", location: `/attendance/${session}?error=not_on_roster` });
        assert.deepEqual(await save(trainer, {}, "all_present"), { kind: "redirect", location: `/attendance/${session}?saved=1` }, "Mark all present marks the others");
        assert.equal((await marks()).get(dolma)?.status, "excused", "and leaves her own mark alone");
      } finally {
        await c.query(`UPDATE ascend_participants SET user_id = NULL WHERE id = $1`, [dolmaLeader]);
      }
      const stranger: TestUser = { id: await f.user("member", "stranger"), role: "member" };
      assert.deepEqual(await open(stranger), { kind: "notFound" });
      assert.deepEqual(await save(stranger, { [dolma]: "present" }), { kind: "notFound" });

      await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [session]);
      assert.deepEqual(await save(admin, { [headEnrol]: "present" }), { kind: "redirect", location: `/attendance/${session}?error=cancelled` });
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
