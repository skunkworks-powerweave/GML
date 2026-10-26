// What staff see of the people around them (spec 172, SC-02; plan E.5), field
// by field, through the real pages.
//
// One projection (lib/programmes/visibility.ts) decides which fields of a
// participant a trainer, an assistant, a training observer or a volunteer may
// see, and every surface shows what comes back. A seeded participant has a
// phone, a login with an email, a joining year, a retirement year and a
// consent file; none of them may reach the HTML of any surface staff can open,
// nor may a colleague's email, which the "marked by" line and the observation
// page used to fall back to (review finding SEC-5). An admin's views are as
// they were: the email stays on the marked-by line.
//
// Surfaces that exist today: the attendance sheet (a trainer and an assistant
// read it, AP-D; an RTT session's and a cohort's), the observation page (a
// training observer) and the /training workspace (every duty). Each duty's
// fields are also checked at the library the pages read, the observer's and
// the volunteer's among them.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { signIn, outcome, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { day, trainingWorld } from "./_training-admin-world.js";
import { rttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const visibility = () => import("../../apps/web/src/lib/programmes/visibility.ts");
const cohortLib = () => import("../../apps/web/src/lib/training/attendance.ts");
const sheetPage = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/page.tsx");
const observePage = () => import("../../apps/web/src/app/(authenticated)/training/observe/[sessionId]/page.tsx");
const workspace = () => import("../../apps/web/src/app/(authenticated)/training/page.tsx");

const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
/** The HTML with its ids taken out, so a year cannot be found inside a uuid. */
const bare = (html: string) => html.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "");

async function open(who: TestUser, load: () => Promise<unknown>) {
  signIn(who);
  return outcome(async () => String(await render(withAppRouter(await (load as () => Promise<React.ReactElement>)()))));
}
const html = (o: Awaited<ReturnType<typeof open>>) => {
  assert.equal(o.kind, "returned", JSON.stringify(o));
  return (o as { value: string }).value;
};
const sheet = async (who: TestUser, id: string) =>
  open(who, async () => (await sheetPage()).default({ params: Promise.resolve({ rttSessionId: id }), searchParams: Promise.resolve({}) }));
const observe = async (who: TestUser, id: string) =>
  open(who, async () => (await observePage()).default({ params: Promise.resolve({ sessionId: id }), searchParams: Promise.resolve({}) }));
const training = async (who: TestUser) => open(who, async () => (await workspace()).default());

/** Nothing in `shown` may be found in the page. */
function assertAbsent(page: string, shown: string[], who: string) {
  const b = bare(page);
  for (const s of shown) assert.ok(!b.includes(s), `${who}: ${s} must not reach the page`);
}

test("E.5: each duty is projected to exactly its fields, and no duty has a way to a phone, an email, a year or a consent file", async () => {
  const { projectParticipant, PARTICIPANT_FIELDS, mayShow } = await visibility();
  const facts = {
    name: { en: "Dolma", hi: "डोल्मा" },
    institution: "GHSS Leh",
    place: "Zone 1",
    designation: "Principal",
    trainingLanguage: "hi",
    consent: "verified",
  } as const;
  // The table of plan E.5, written out again here so a change to the code's copy is noticed.
  const E5: Record<string, string[]> = {
    trainer: ["name", "institution", "place", "designation", "trainingLanguage", "consent"],
    assistant_trainer: ["name", "institution", "place", "designation", "trainingLanguage"],
    training_observer: ["name"],
    support: [],
  };
  for (const [duty, fields] of Object.entries(E5)) {
    const seen = projectParticipant(duty as never, facts) as Record<string, unknown>;
    assert.deepEqual(Object.keys(seen).sort(), [...fields].sort(), `${duty}: exactly the E.5 fields`);
    for (const f of fields) assert.deepEqual(seen[f], (facts as Record<string, unknown>)[f], `${duty}: ${f} is passed as it is`);
    for (const f of Object.keys(facts)) assert.equal(mayShow(duty as never, f as never), fields.includes(f), `${duty}: mayShow(${f})`);
  }
  assert.deepEqual(Object.keys(PARTICIPANT_FIELDS).sort(), ["admin", "assistant_trainer", "support", "trainer", "training_observer"]);
  const everything = new Set(Object.values(PARTICIPANT_FIELDS).flat() as string[]);
  for (const never of ["phone", "email", "roleJoinedYear", "joiningYear", "expectedRetirementYear", "retirementYear", "consentFile", "fileId"]) {
    assert.ok(!everything.has(never), `${never} is no field anyone is shown`);
  }
});

test("a cohort's sheet shows a trainer and an assistant exactly their fields; the observer and the volunteer have no roster", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("piicoh");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
      await c.query(`UPDATE districts SET state_id = $2 WHERE id = $1`, [w.district, state]);
      f.defer(`UPDATE districts SET state_id = NULL WHERE id = $1`, [w.district]);
      const designation = await f.row("designations", { label: `Principal ${t}`, sequence: 1 });

      // Everyone's phone, email and years: none of it may be shown.
      const secrets = {
        dolmaPhone: "+919876500123",
        headPhone: "+919811100222",
        joined: "1957",
        retires: "2083",
        consentKey: `consent/${t}/dolma-consent-file.pdf`,
        consentName: `dolma-scan-${t}.pdf`,
      };
      const dolmaLogin = await f.user("member", "dolma");
      const headLogin = await f.user("teacher", "head");
      const dolmaLeader = await f.row("ascend_participants", {
        user_id: dolmaLogin,
        full_name: `Dolma ${t}`,
        hindi_name: "डोल्मा",
        phone: secrets.dolmaPhone,
        institution_kind: "school",
        school_id: w.school,
        zone_id: w.zone,
        district_id: w.district,
        state_id: state,
        designation_id: designation,
        designation_detail: `Charge ${t}`,
        role_joined_year: Number(secrets.joined),
        expected_retirement_year: Number(secrets.retires),
        leadership_years: 41,
        preferred_training_language: "hi",
      });
      const tseringLeader = await f.row("ascend_participants", {
        full_name: `Tsering ${t}`,
        phone: "+919811100333",
        institution_kind: "institution",
        institution_name: `DIET Tsering ${t}`,
        district_id: w.district,
        state_id: state,
        preferred_training_language: "en",
      });
      const head = await f.row("teachers", { school_id: w.school, full_name: `Headmaster ${t}`, hindi_name: "प्रधानाध्यापक", phone: secrets.headPhone, user_id: headLogin });
      const dolma = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: dolmaLeader });
      const tsering = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: tseringLeader });
      const headEnrol = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: head });
      const file = await f.row("files", { bucket: "documents", object_key: secrets.consentKey, original_filename: secrets.consentName, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await f.row("consent_documents", { participant_id: dolmaLeader, programme_id: w.programme, file_id: file, status: "verified", reviewed_at: new Date() });

      // Staff: a named trainer, a nameless assistant (also a colleague of the observer), an observer, a volunteer.
      const login = async (label: string, role = "member"): Promise<TestUser & { email: string }> => ({ id: await f.user(role, label), role, email: `${label}.${t}@example.test` });
      const trainer = await login("trainer");
      const assistant = await login("assist");
      await c.query(`UPDATE users SET name = NULL WHERE id = $1`, [assistant.id]);
      const observer = await login("watcher");
      const volunteer = await login("helper");
      const admin: TestUser = { id: w.admin, role: "programme_admin" };
      const session = await w.session(-1);
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [session]);
      for (const [who, role] of [[trainer, "trainer"], [assistant, "assistant_trainer"], [observer, "training_observer"], [volunteer, "support"]] as const) {
        await w.duty(session, await w.staff(who.id, role, { valid_from: day(-30) }), who.id, role);
      }
      // One mark by the nameless assistant, one by the named admin.
      await c.query(`INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status, marked_by_user_id) VALUES ($1, $2, 'present', $3), ($1, $4, 'late', $5)`, [session, dolma, assistant.id, headEnrol, w.admin]);

      const everyone = [
        secrets.dolmaPhone, secrets.headPhone, "+919811100333", secrets.joined, secrets.retires, secrets.consentKey, secrets.consentName, `Charge ${t}`,
        `dolma.${t}@example.test`, `head.${t}@example.test`, trainer.email, assistant.email, observer.email, volunteer.email, `padmin.${t}@example.test`,
      ];

      // ── the trainer's sheet ──
      const mine = html(await sheet(trainer, session));
      const plain = text(mine);
      for (const shown of [
        `Dolma ${t}`, "डोल्मा", `S ${t}`, `Z ${t}`, `Principal ${t}`, "Training language: Hindi", "Consent verified",
        `Tsering ${t}`, `DIET Tsering ${t}`, `D ${t}`, "Training language: English", "No consent form",
        `Headmaster ${t}`, "प्रधानाध्यापक",
      ]) {
        assert.ok(plain.includes(shown), `the trainer sees ${shown}`);
      }
      assert.match(plain, /Marked by an unknown account/, "a mark by a nameless account says so, and not whose email it is");
      assert.match(plain, new RegExp(`Marked by padmin ${t}`), "a mark by a named account says by whom");
      assertAbsent(mine, everyone, "the trainer's sheet");

      // ── the admin's sheet is as it was: the email stands in for a missing name ──
      const theirs = html(await sheet(admin, session));
      assert.match(text(theirs), new RegExp(`Marked by assist\\.${t}@example\\.test`));
      assert.ok(text(theirs).includes(`Dolma ${t}`));
      assertAbsent(theirs, [secrets.dolmaPhone, secrets.headPhone, secrets.joined, secrets.retires, secrets.consentKey, secrets.consentName], "the admin's sheet");

      // ── the assistant's sheet: read-only (AP-D), her fields only, no consent ──
      const helping = text(html(await sheet(assistant, session)));
      for (const shown of [`Dolma ${t}`, `Principal ${t}`, "Training language: Hindi", `Headmaster ${t}`]) {
        assert.ok(helping.includes(shown), `the assistant sees ${shown}`);
      }
      assert.doesNotMatch(helping, /Consent verified|No consent form/, "an assistant: no consent flag");
      assertAbsent(html(await sheet(assistant, session)), everyone, "the assistant's sheet");

      // ── who has no sheet ──
      assert.deepEqual(await sheet(observer, session), { kind: "notFound" });
      assert.deepEqual(await sheet(volunteer, session), { kind: "notFound" });

      // ── the observer's page: colleagues by name, nameless ones neutrally, never an email ──
      const watching = html(await observe(observer, session));
      assert.ok(text(watching).includes(`trainer ${t}`), "the staffed trainer, by name");
      assert.match(text(watching), /an unknown account\s+Assistant trainer/, "the nameless assistant, neutrally");
      assertAbsent(watching, [...everyone, `Dolma ${t}`, `Tsering ${t}`, `Headmaster ${t}`], "the observation page");
      assert.deepEqual(await observe(trainer, session), { kind: "notFound" });
      assert.deepEqual(await observe(assistant, session), { kind: "notFound" });
      assert.deepEqual(await observe(volunteer, session), { kind: "notFound" });

      // ── /training, every duty: their sessions and no one's details ──
      for (const [who, label, viewsAttendance, observes] of [
        [trainer, "Trainer", true, false],
        [assistant, "Assistant trainer", true, false],
        [observer, "Training observer", false, true],
        [volunteer, "Support", false, false],
      ] as const) {
        const page = html(await training(who));
        assert.ok(text(page).includes(label), `${label}: the duty is named`);
        assert.equal(page.includes(`href="/attendance/${session}"`), viewsAttendance, `${label}: attendance link`);
        assert.equal(page.includes(`href="/training/observe/${session}"`), observes, `${label}: observation link`);
        assertAbsent(page, [...everyone, `Dolma ${t}`, `Tsering ${t}`, `Headmaster ${t}`], `${label}'s /training`);
      }

      // ── the library the sheet reads, as each duty ──
      const { cohortRoster, cohortSession } = await cohortLib();
      const s = (await cohortSession(appDb(), session))!;
      const as = async (viewer: "trainer" | "assistant_trainer" | "training_observer" | "support" | "admin") => {
        const rows = await cohortRoster(appDb(), s, viewer);
        assert.equal(rows.length, 3, `${viewer}: everyone enrolled`);
        assertAbsent(JSON.stringify(rows), viewer === "admin" ? [secrets.dolmaPhone, secrets.joined, secrets.retires, secrets.consentKey] : everyone, `${viewer}'s roster`);
        return rows.find((r) => r.enrolmentId === dolma)!;
      };
      assert.deepEqual(Object.keys((await as("trainer")).who).sort(), ["consent", "designation", "institution", "name", "place", "trainingLanguage"]);
      const helper = await as("assistant_trainer");
      assert.deepEqual(Object.keys(helper.who).sort(), ["designation", "institution", "name", "place", "trainingLanguage"], "an assistant: no consent flag");
      assert.deepEqual(helper.who.name, { en: `Dolma ${t}`, hi: "डोल्मा" });
      assert.equal(helper.markedBy, null, "and she is not told who marked, when that login has no name");
      assert.deepEqual(Object.keys((await as("training_observer")).who), ["name"]);
      assert.deepEqual((await as("support")).who, {});
      assert.equal((await as("admin")).markedBy, assistant.email);
      assert.equal((await as("trainer")).markedBy, null);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("an RTT session's sheet shows a trainer a teacher's name, school and zone, and nothing else", { skip }, async () => {
  const w = await rttWorld("piirtt");
  const staffIds: string[] = [];
  const dutyIds: string[] = [];
  let sessionId: string | null = null;
  try {
    const subject = await w.subject({ districtId: w.districtId });
    sessionId = await w.session(subject, { sequence: 1, title: `Webinar ${w.T}`, scheduledAt: new Date(Date.now() - 86_400_000) });
    const { user: tenzinLogin, teacherId: tenzin } = await w.addTeacher("Tenzin");
    const phone = "+919822200444";
    await w.c.query(`UPDATE teachers SET phone = $2, hindi_name = $3 WHERE id = $1`, [tenzin, phone, "तेंज़िन"]);
    const where = (await w.c.query(`SELECT s.name AS school, z.name AS zone FROM teachers t JOIN schools s ON s.id = t.school_id JOIN zones z ON z.id = s.zone_id WHERE t.id = $1`, [tenzin])).rows[0];

    const trainer = await w.user("Trainer", "member");
    const colleague = await w.user("Colleague", "member");
    await w.c.query(`UPDATE users SET name = NULL WHERE id = $1`, [colleague.id]);
    for (const [who, role] of [[trainer, "trainer"], [colleague, "assistant_trainer"]] as const) {
      const sf = await w.c.query(`INSERT INTO programme_staff (user_id, programme_id, staff_role, valid_from) VALUES ($1, $2, $3, current_date - 30) RETURNING id`, [who.id, RTT, role]);
      staffIds.push(sf.rows[0].id);
      const d = await w.c.query(`INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility) VALUES ($1, $2, $3, $4) RETURNING id`, [sessionId, sf.rows[0].id, who.id, role]);
      dutyIds.push(d.rows[0].id);
    }
    await w.c.query(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status, marked_by_user_id) VALUES ($1, $2, 'late', $3)`, [sessionId, tenzin, colleague.id]);

    const mine = html(await sheet(trainer, sessionId));
    const plain = text(mine);
    for (const shown of [`Tenzin Row ${w.T}`, "तेंज़िन", where.school, where.zone]) assert.ok(plain.includes(shown), `the trainer sees ${shown}`);
    assert.match(plain, /Marked by an unknown account/);
    assert.ok(!/consent/i.test(plain), "an RTT teacher has no consent form to show a flag for");
    assertAbsent(mine, [phone, tenzinLogin.email, colleague.email, trainer.email, w.teacher.email, w.admin.email], "the trainer's RTT sheet");

    const theirs = html(await sheet({ id: w.admin.id, role: w.admin.role }, sessionId));
    assert.match(text(theirs), new RegExp(`Marked by colleague\\.${w.T}@example\\.test`), "the admin's sheet is as it was");
    assertAbsent(theirs, [phone], "the admin's RTT sheet");
  } finally {
    signIn(null);
    if (sessionId) await w.c.query(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [sessionId]);
    await w.c.query(`DELETE FROM session_staff WHERE id = ANY($1)`, [dutyIds]);
    await w.c.query(`DELETE FROM programme_staff WHERE id = ANY($1)`, [staffIds]);
    await w.cleanup();
  }
});
