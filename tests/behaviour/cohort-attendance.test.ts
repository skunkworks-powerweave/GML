// Attendance at a cohort's session (spec 172, AS-07) -- ASCEND's webinars and
// in-person days -- through the real marking page and server action.
//
// The roster is the cohort's open enrolments (an ASCEND leader, or a teacher
// enrolled in ASCEND), plus anyone already marked; never another cohort's.
// Marks are keyed by enrolment, stamped with who took them. Only an admin
// marks (spec 172, AP-D); the trainer and the assistant staffed on the session
// read the sheet; nothing on a cancelled session. A webinar's sheet also takes
// the minutes each one attended (FLOW-7).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { signIn, outcome, form, closeAppDb, type Outcome, type TestUser } from "./_server-actions.js";
import { render, renderSync, mount, h, withAppRouter, openingTags, attr, decodeEntities, elements, request, webRequire } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const sessionPage = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
/** A refused save's reason, as the action returns it with the post (./sheet-form.tsx), or how it ended instead. */
const why = (o: Outcome) => (o.kind === "returned" ? (o.value as { message: string }).message : JSON.stringify(o));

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
        return outcome(() => saveAttendanceAction(undefined, form(fields)));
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
      // A cohort's people are its participants, in every language (UAT WT-05); an RTT sheet keeps "Teachers".
      for (const [locale, heading] of [["en", "Participants (2)"], ["hi", "प्रतिभागी (2)"], ["bo", "ཞུགས་མི། (2)"]] as const) {
        request.locale = locale;
        const headings = elements(String(((await open(admin)) as { value: unknown }).value), "h2").map((e) => text(e.inner).trim());
        assert.ok(headings.includes(heading), `${locale}: ${headings.join(" | ")}`);
      }
      request.locale = "en";

      assert.deepEqual(await save(admin, { [dolma]: "present", [headEnrol]: "late" }), { kind: "redirect", location: `/attendance/${session}?saved=2` });
      const m = await marks();
      assert.equal(m.get(dolma)?.status, "present");
      assert.equal(m.get(headEnrol)?.marked_by_user_id, admin.id);
      assert.equal(why(await save(admin, { [other]: "present" })), "One of those teachers is not on this session's roster. Nothing was saved.", "another cohort's");
      assert.equal(why(await save(admin, { [left]: "present" })), "One of those teachers is not on this session's roster. Nothing was saved.", "a withdrawn enrolment");
      assert.deepEqual(await save(admin, { [dolma]: "present" }), { kind: "redirect", location: `/attendance/${session}?saved=0` }, "an unchanged mark is not rewritten");

      // AP-D: the trainer and the assistant staffed on it read the sheet; neither saves.
      const reader = async (label: string, role: string) => {
        const who: TestUser = { id: await f.user("member", label), role: "member" };
        const staff = await f.row("programme_staff", { user_id: who.id, programme_id: programme, staff_role: role, cohort_id: c1, valid_from: "2026-01-01" });
        await f.row("session_staff", { rtt_session_id: session, programme_staff_id: staff, user_id: who.id, responsibility: role });
        return who;
      };
      const trainer = await reader("trainer", "trainer");
      const assistant = await reader("assistant", "assistant_trainer");
      const consentChip = /No consent form|Consent (received|verified|rejected)/;
      for (const who of [trainer, assistant]) {
        const r = await open(who);
        assert.equal(r.kind, "returned", JSON.stringify(r));
        const sheet = String((r as { value: unknown }).value);
        assert.deepEqual(new Set(openingTags(sheet, "li").map((tg) => attr(tg, "data-enrolment-id")).filter(Boolean)), new Set([dolma, headEnrol]));
        assert.equal(openingTags(sheet, "form").length, 0, "no form");
        assert.deepEqual(openingTags(sheet, "input"), [], "no radios, no minutes inputs");
        assert.match(text(sheet), /This is a read-only view\./);
        assert.match(text(sheet), /Present Marked by/, "the admin's marks are shown");
        assert.deepEqual(await save(who, { [dolma]: "excused" }), { kind: "redirect", location: "/forbidden" }, "a crafted save is refused");
        assert.deepEqual(await save(who, {}, "all_present"), { kind: "redirect", location: "/forbidden" });
      }
      const sheetOf = async (who: TestUser) => String(((await open(who)) as { value: unknown }).value);
      assert.match(text(await sheetOf(trainer)), consentChip, "the trainer sees each one's consent");
      assert.doesNotMatch(text(await sheetOf(assistant)), consentChip, "the assistant's sheet has no consent chip");
      assert.equal((await marks()).get(dolma)?.status, "present", "nothing they posted was written");
      assert.equal((await marks()).get(dolma)?.marked_by_user_id, admin.id);
      // She never sees her own row (plan E.9 B): a trainer enrolled in the cohort she trains is off her own sheet.
      await c.query(`UPDATE ascend_participants SET user_id = $1 WHERE id = $2`, [trainer.id, dolmaLeader]);
      try {
        const ownIds = openingTags(await sheetOf(trainer), "li").map((tg) => attr(tg, "data-enrolment-id"));
        assert.ok(!ownIds.includes(dolma) && ownIds.includes(headEnrol), "her own row is not on her sheet; the others are");
      } finally {
        await c.query(`UPDATE ascend_participants SET user_id = NULL WHERE id = $1`, [dolmaLeader]);
      }
      const stranger: TestUser = { id: await f.user("member", "stranger"), role: "member" };
      assert.deepEqual(await open(stranger), { kind: "notFound" });
      assert.deepEqual(await save(stranger, { [dolma]: "present" }), { kind: "redirect", location: "/forbidden" });

      await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [session]);
      assert.equal(why(await save(admin, { [headEnrol]: "present" })), "This session was cancelled. Nothing was saved.");
    } finally {
      signIn(null);
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a webinar's sheet records the minutes each one attended, saved with the mark; an in-person day shows its label and takes none", { skip }, async () => {
  const { participantProgress } = await import("../../apps/web/src/lib/programmes/progress.ts");
  const webDb = (webRequire("@gml/db") as typeof import("@gml/db")).db;
  await withClient(async (c) => {
    const t = tag("cohort-min");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `ASC ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `Cohort ${t}` });
      const leader = (name: string) => f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na" });
      const [pA, pB, pC, pD] = [await leader("Anu"), await leader("Bhuti"), await leader("Chodon"), await leader("Dawa")];
      const enrol = (p: string) => f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: p });
      const [a, b, cc, d] = [await enrol(pA), await enrol(pB), await enrol(pC), await enrol(pD)];
      const past = new Date(Date.now() - 86_400_000);
      const webinar = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `Webinar ${t}`, type: "webinar", duration_min: 90, scheduled_at: past });
      const untimed = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 2, title: `Untimed ${t}`, type: "webinar", scheduled_at: past });
      const inPerson = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 3, title: `Day ${t}`, type: "in_person", duration_min: 300, scheduled_at: past });
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = ANY($1)`, [[webinar, untimed, inPerson]]);
      const admin: TestUser = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };

      const open = async (session: string) => {
        signIn(admin);
        const { default: Page } = await sessionPage();
        const r = await outcome(async () => render(withAppRouter(await Page({ params: Promise.resolve({ rttSessionId: session }), searchParams: Promise.resolve({}) }))));
        assert.equal(r.kind, "returned", JSON.stringify(r));
        return String((r as { value: unknown }).value);
      };
      const save = async (session: string, marks: Record<string, string>, minutes: Record<string, string> = {}, intent = "save") => {
        signIn(admin);
        const { saveAttendanceAction } = await actions();
        const fields: Record<string, string> = { rttSessionId: session, intent };
        for (const [k, v] of Object.entries(marks)) fields[`status:${k}`] = v;
        for (const [k, v] of Object.entries(minutes)) fields[`minutes:${k}`] = v;
        return outcome(() => saveAttendanceAction(undefined, form(fields)));
      };
      const saved = (n: number, session = webinar) => ({ kind: "redirect", location: `/attendance/${session}?saved=${n}` });
      const invalid = "That form could not be read. Nothing was saved.";
      const notAttended = (names: string) =>
        `Minutes count only for someone marked Present or Late. Clear the minutes of ${names}, or change their mark. Nothing was saved.`;
      const rows = async (session = webinar) =>
        new Map((await c.query(`SELECT enrolment_id, status, minutes_attended, marked_at FROM rtt_attendance WHERE rtt_session_id = $1`, [session])).rows.map((r) => [r.enrolment_id, r]));
      const input = (html: string, enrolment: string) => openingTags(html, "input").find((tg) => attr(tg, "name") === `minutes:${enrolment}`);

      // The webinar's sheet has a minutes box for each row, capped at the session's length; the other types have none.
      const sheet = await open(webinar);
      for (const e of [a, b, cc]) {
        const box = input(sheet, e)!;
        assert.ok(box, "a box for each row");
        assert.equal(attr(box, "max"), "90");
        assert.equal(attr(box, "min"), "0");
        assert.equal(attr(box, "type"), "number");
      }
      assert.equal(attr(input(await open(untimed), a)!, "max"), "600", "a session with no length: 600");
      const day = await open(inPerson);
      assert.equal(openingTags(day, "input").filter((tg) => attr(tg, "name")?.startsWith("minutes:")).length, 0, "an in-person day takes none");
      // ...and says what kind of day it is, in words, in every language.
      assert.ok(!day.includes("in_person"), "not the raw code");
      for (const locale of ["en", "hi", "bo"] as const) {
        request.locale = locale;
        const words = (loadMessages(locale).rtt as unknown as { sessionType: Record<string, string> }).sessionType.in_person;
        assert.ok(words && text(await open(inPerson)).includes(`· ${words}`), `${locale}: ${words}`);
        if (locale !== "en") assert.notEqual(words, (loadMessages("en").rtt as unknown as { sessionType: Record<string, string> }).sessionType.in_person);
      }
      request.locale = "en";

      // The minutes box says they count only with Present or Late, in every language; an in-person day has no box and no hint.
      for (const locale of ["en", "hi", "bo"] as const) {
        request.locale = locale;
        const hint = (loadMessages(locale).rtt as unknown as { marking: { minutes: string; minutesHint: string } }).marking;
        assert.ok(text(await open(webinar)).includes(`${hint.minutes} ${hint.minutesHint}`), `${locale}: the hint sits beside the label`);
        assert.ok(!text(await open(inPerson)).includes(hint.minutesHint), `${locale}: none on an in-person day`);
      }
      request.locale = "en";
      assert.ok(text(sheet).includes("Minutes attended (counts only with Present or Late)"));

      // Saved with the mark: whole minutes, empty is none, and only a present or late mark takes them.
      assert.deepEqual(await save(webinar, { [a]: "present", [b]: "late", [cc]: "absent" }, { [a]: "75", [b]: "", [cc]: "" }), saved(3));
      let m = await rows();
      assert.deepEqual([a, b, cc].map((e) => [m.get(e)?.status, m.get(e)?.minutes_attended]), [["present", 75], ["late", null], ["absent", null]]);
      assert.equal(attr(input(await open(webinar), a)!, "value"), "75", "shown again as saved");
      const stamped = m.get(a)!.marked_at as Date;

      // Unchanged is not rewritten; a change to the minutes alone is, and is stamped.
      assert.deepEqual(await save(webinar, { [a]: "present", [b]: "late", [cc]: "absent" }, { [a]: "75", [b]: "", [cc]: "" }), saved(0));
      assert.equal((await rows()).get(a)!.marked_at.getTime(), stamped.getTime());
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(await save(webinar, { [a]: "present", [b]: "late", [cc]: "absent" }, { [a]: "80", [b]: "45", [cc]: "" }), saved(2));
      m = await rows();
      assert.deepEqual([a, b].map((e) => m.get(e)?.minutes_attended), [80, 45]);
      assert.ok(m.get(a)!.marked_at > stamped);
      // Its audit row says which minutes changed, from what to what.
      const [last] = (await c.query(`SELECT metadata FROM audit_log WHERE action = 'rtt.attendance.marked' AND entity_id = $1 ORDER BY created_at DESC LIMIT 1`, [webinar])).rows;
      const byEnrolment = (list: Array<{ enrolmentId: string }>) => [...list].sort((x, y) => x.enrolmentId.localeCompare(y.enrolmentId));
      assert.deepEqual(
        byEnrolment(last.metadata.changes),
        byEnrolment([
          { enrolmentId: a, from: "present", to: "present", minutesFrom: 75, minutesTo: 80 },
          { enrolmentId: b, from: "late", to: "late", minutesFrom: null, minutesTo: 45 },
        ]),
      );

      // AP-D: the trainer staffed on the webinar reads the minutes; there is no box to change them.
      const trainer: TestUser = { id: await f.user("member", "trainer"), role: "member" };
      const staff = await f.row("programme_staff", { user_id: trainer.id, programme_id: programme, staff_role: "trainer", cohort_id: cohort, valid_from: "2026-01-01" });
      await f.row("session_staff", { rtt_session_id: webinar, programme_staff_id: staff, user_id: trainer.id, responsibility: "trainer" });
      signIn(trainer);
      const { default: Page } = await sessionPage();
      const read = await render(withAppRouter(await Page({ params: Promise.resolve({ rttSessionId: webinar }), searchParams: Promise.resolve({}) })));
      assert.equal(openingTags(read, "input").length, 0, "no minutes box, no radios");
      assert.match(text(read), /Present 80 min/);
      assert.match(text(read), /Late 45 min/);
      assert.ok(!text(read).includes("Minutes attended"), "one ICU message, no label glued on with a colon");

      // Minutes typed for a row that ends up without a present or late mark are refused, not silently dropped: nothing is saved.
      // The refusal has its own sentence, not "that form could not be read", naming whose row it is, in every language.
      for (const locale of ["en", "hi", "bo"] as const) {
        request.locale = locale;
        const { error } = (loadMessages(locale).rtt as unknown as { marking: { error: Record<string, string> } }).marking;
        assert.ok(error.minutes_not_attended && error.minutes_not_attended !== error.invalid, `${locale}: a sentence of its own`);
        const said = why(await save(webinar, { [a]: "present", [cc]: "absent" }, { [a]: "80", [cc]: "30" }));
        assert.equal(said, error.minutes_not_attended!.replace("{names}", `Chodon ${t}`), `${locale}: the refusal says it`);
      }
      request.locale = "en";
      const snapshot = async () => JSON.stringify([...(await rows())].map(([id, r]) => [id, r.status, r.minutes_attended]).sort());
      const kept = await snapshot();
      for (const [label, marks, minutes, who] of [
        ["a row with no status", { [a]: "present" }, { [a]: "80", [d]: "30" }, `Dawa ${t}`],
        ["an absent row", { [a]: "present", [cc]: "absent" }, { [a]: "80", [cc]: "30" }, `Chodon ${t}`],
        ["an excused row", { [a]: "present", [cc]: "excused" }, { [a]: "80", [cc]: "30" }, `Chodon ${t}`],
      ] as const) {
        assert.equal(why(await save(webinar, marks, minutes)), notAttended(who), label);
        assert.equal(await snapshot(), kept, `${label}: nothing was written`);
      }
      // UAT TR-D3/WT-06: the refusal hands back every mark and minutes box as posted, for the sheet to show again,
      // and names each one whose row is wrong.
      const typed = { [`status:${a}`]: "late", [`minutes:${a}`]: "54", [`status:${b}`]: "late", [`minutes:${b}`]: "45", [`status:${cc}`]: "absent", [`minutes:${cc}`]: "30", [`minutes:${d}`]: "20" };
      signIn(admin);
      assert.deepEqual(await outcome(async () => (await actions()).saveAttendanceAction(undefined, form({ rttSessionId: webinar, intent: "save", ...typed }))), {
        kind: "returned",
        value: { message: `Minutes count only for someone marked Present or Late. Clear the minutes of Chodon ${t} and Dawa ${t}, or change their mark. Nothing was saved.`, fields: typed },
      });
      assert.equal(await snapshot(), kept, "nothing was written");
      // Empty minutes on those rows are the sheet's ordinary post, and are accepted.
      assert.deepEqual(await save(webinar, { [a]: "present", [b]: "late", [cc]: "absent" }, { [a]: "80", [b]: "45", [cc]: "", [d]: "" }), saved(0));

      // Past the session's length, not a whole number, or not a number: refused, and nothing changes.
      for (const bad of ["91", "1.5", "-5", "abc", "99999", "9999"]) {
        assert.equal(why(await save(webinar, { [a]: "present" }, { [a]: bad })), invalid, bad);
      }
      assert.equal(why(await save(webinar, { [a]: "present" }, { not_an_enrolment: "5" })), invalid);
      assert.equal((await rows()).get(a)!.minutes_attended, 80);
      assert.deepEqual(await save(webinar, { [a]: "present" }, { [a]: "90" }), saved(1), "the session's length itself is fine");
      assert.deepEqual(await save(webinar, { [a]: "present" }, { [a]: "0" }), saved(1), "and so is nothing at all");
      assert.equal((await rows()).get(a)!.minutes_attended, 0);
      assert.deepEqual(await save(untimed, { [a]: "present" }, { [a]: "600" }), saved(1, untimed));
      assert.equal(why(await save(untimed, { [a]: "present" }, { [a]: "601" })), invalid);

      // An absent mark carries none: the minutes that were saved go with it (the box is emptied), and typing some there is refused.
      assert.equal(why(await save(webinar, { [a]: "absent" }, { [a]: "60" })), notAttended(`Anu ${t}`));
      assert.equal((await rows()).get(a)!.minutes_attended, 0, "refused: still as saved");
      assert.deepEqual(await save(webinar, { [a]: "absent" }, { [a]: "" }), saved(1));
      assert.equal((await rows()).get(a)!.minutes_attended, null);
      // Mark all present takes the minutes typed for someone it marks (the sheet posts every row's).
      assert.deepEqual(await save(webinar, { [a]: "absent", [b]: "late", [cc]: "absent" }, { [a]: "", [b]: "45", [cc]: "", [d]: "70" }, "all_present"), saved(1), "only the unmarked one is written");
      m = await rows();
      assert.deepEqual([b, d].map((e) => [m.get(e)?.status, m.get(e)?.minutes_attended]), [["late", 45], ["present", 70]]);
      assert.deepEqual(await save(webinar, { [a]: "present" }, { [a]: "50" }), saved(1));

      // An in-person day takes no minutes, whatever a crafted post says.
      assert.deepEqual(await save(inPerson, { [a]: "present" }, { [a]: "120" }), saved(1, inPerson));
      assert.equal((await rows(inPerson)).get(a)!.minutes_attended, null);

      // What was recorded reaches her progress, which is what /programmes and the cohort CSV read.
      const progress = await participantProgress(webDb, pA);
      assert.equal(progress[0]!.minutesAttended, 50 + 600, "present and late marks only, summed over the held sessions");
    } finally {
      signIn(null);
      request.locale = "en";
      await f.cleanup();
    }
  });
});

// SEC-7: plan E.8, no self-review, for a cohort's sheet too: an admin who is also in the cohort.
test("SEC-7: an admin enrolled in the cohort never marks her own row; another admin does", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cohort-self");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `ASC ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `Cohort ${t}` });
      const pa: TestUser = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const pb: TestUser = { id: await f.user("programme_admin", "pb"), role: "programme_admin" };
      const enrolOf = async (name: string, userId: string | null) =>
        f.row("programme_enrolments", {
          programme_id: programme,
          cohort_id: cohort,
          ascend_participant_id: await f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na", user_id: userId }),
        });
      const mine = await enrolOf("Pema", pa.id);
      const hers = await enrolOf("Dolma", null);
      const session = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `Day ${t}`, scheduled_at: new Date(Date.now() - 86_400_000) });
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [session]);
      const rosterOf = async (who: TestUser) => {
        signIn(who);
        const { default: Page } = await sessionPage();
        const r = await outcome(async () => render(withAppRouter(await Page({ params: Promise.resolve({ rttSessionId: session }), searchParams: Promise.resolve({}) }))));
        assert.equal(r.kind, "returned", JSON.stringify(r));
        return new Set(openingTags(String((r as { value: unknown }).value), "li").map((tg) => attr(tg, "data-enrolment-id")).filter(Boolean));
      };
      const save = async (who: TestUser, marks: Record<string, string>, intent = "save") => {
        signIn(who);
        const { saveAttendanceAction } = await actions();
        const fields: Record<string, string> = { rttSessionId: session, intent };
        for (const [k, v] of Object.entries(marks)) fields[`status:${k}`] = v;
        return outcome(() => saveAttendanceAction(undefined, form(fields)));
      };
      const marked = async () => new Map((await c.query(`SELECT enrolment_id, status FROM rtt_attendance WHERE rtt_session_id = $1`, [session])).rows.map((r) => [r.enrolment_id as string, r.status as string]));

      assert.deepEqual(await rosterOf(pa), new Set([hers]), "her own row is off her roster");
      assert.deepEqual(await rosterOf(pb), new Set([mine, hers]), "another admin sees both");
      assert.equal(why(await save(pa, { [mine]: "present" })), "One of those teachers is not on this session's roster. Nothing was saved.");
      assert.deepEqual(await save(pa, {}, "all_present"), { kind: "redirect", location: `/attendance/${session}?saved=1` }, "Mark all present marks the others");
      assert.deepEqual([...(await marked())], [[hers, "present"]], "and not her");
      assert.deepEqual(await save(pb, { [mine]: "late" }), { kind: "redirect", location: `/attendance/${session}?saved=1` });
      assert.equal((await marked()).get(mine), "late");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// UAT TR-D3/WT-06: after a refusal the sheet is as she typed it, not as last saved, with the reason above it.
test("a refused save shows each mark and minutes box as posted, and why", async () => {
  const { SheetForm, SheetInput } = await import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/sheet-form.tsx");
  const inputs = [
    h(SheetInput, { key: 1, type: "radio", name: "status:e1", value: "present", defaultChecked: true }),
    h(SheetInput, { key: 2, type: "radio", name: "status:e1", value: "late", defaultChecked: false }),
    h(SheetInput, { key: 3, type: "number", name: "minutes:e1", defaultValue: 55 }),
    h(SheetInput, { key: 4, type: "radio", name: "status:e2", value: "absent", defaultChecked: true }),
    h(SheetInput, { key: 5, type: "number", name: "minutes:e2", defaultValue: "" }),
  ];
  const sheet = (opts: { actionState?: unknown }) => renderSync(mount(SheetForm, { children: inputs }, opts).tree);
  const shown = (html: string) =>
    openingTags(html, "input").map((tg) => `${attr(tg, "name")}=${attr(tg, "type") === "radio" ? `${attr(tg, "value")}:${attr(tg, "checked") !== null}` : attr(tg, "value")}`);

  const before = sheet({});
  assert.deepEqual(shown(before), ["status:e1=present:true", "status:e1=late:false", "minutes:e1=55", "status:e2=absent:true", "minutes:e2="], "as saved");
  assert.equal(openingTags(before, "p").length, 0, "no alert");

  // Late and 54 for one row, no mark and 30 for the other: refused, and every one of them still there.
  const after = sheet({ actionState: { message: "Clear the minutes of E2.", fields: { "status:e1": "late", "minutes:e1": "54", "minutes:e2": "30" } } });
  assert.deepEqual(shown(after), ["status:e1=present:false", "status:e1=late:true", "minutes:e1=54", "status:e2=absent:false", "minutes:e2=30"], "as typed");
  assert.equal(attr(openingTags(after, "p")[0]!, "role"), "alert");
  assert.match(text(after), /Clear the minutes of E2\./);
});
