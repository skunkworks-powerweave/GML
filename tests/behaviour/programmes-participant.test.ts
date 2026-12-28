// An ASCEND participant's own view: /programmes and /programmes/profile
// (spec 172, R5: AS-08; BD-3 tracking only) -- the real pages against Postgres,
// and the consent upload form driven through its own handlers.
//
// Whose data: the signed-in login's own ascend_participants row, never an id
// from the URL. Two participants share a cohort here and a third sits in a
// cohort of her own; none of their rows may reach the first one's pages.

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { signIn as signInAs, outcome, form as posted, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities, openingTags, attr, elements, mount, hostElements, textOf, request, resetRequest } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { loadMessages, INTL_LOCALE } from "../../apps/web/src/i18n/config.ts";
import { getTranslations } from "./_stubs/next-intl-server.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signInAs(null);
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const ASCEND = "00000000-0000-0000-0000-000000000102";
const DAY = 86_400_000;
const homeModule = () => import("../../apps/web/src/app/(authenticated)/programmes/page.tsx");
const profileModule = () => import("../../apps/web/src/app/(authenticated)/programmes/profile/page.tsx");
const home = async () => (await homeModule()).default();
const profileWith = (searchParams: Record<string, string> = {}) => async () => (await profileModule()).default({ searchParams: Promise.resolve(searchParams) });
const profile = profileWith();
const designationModule = () => import("../../apps/web/src/app/(authenticated)/programmes/profile/actions.ts");
const upload = () => import("../../apps/web/src/app/(authenticated)/programmes/consent-upload.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

async function page(who: TestUser | null, load: () => Promise<unknown>) {
  signInAs(who);
  return outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
}
const html = (r: Awaited<ReturnType<typeof page>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return decodeEntities(String((r as { value: unknown }).value));
};
/** The words of the designation form in `locale`: label, save, saved, invalid. */
const designationForm = (locale: "en" | "hi" | "bo") =>
  (loadMessages(locale).programmes as unknown as { profile: { designationForm: Record<"label" | "save" | "saved" | "invalid", string> } }).profile.designationForm;
/** The page body as `locale` renders it (the fake request's language). */
async function pageIn(locale: "en" | "hi" | "bo", who: TestUser, load: () => Promise<unknown>) {
  request.locale = locale;
  return html(await page(who, load));
}

type World = {
  f: Fixture;
  t: string;
  p1: TestUser; // Dolma, the participant whose pages are read
  p2: TestUser; // Rival, in the same cohort
  nobody: TestUser; // a login with no participant row
  admin: TestUser;
  person: { p1: string; p2: string; p3: string };
  enrol: { p1: string; p1Left: string; p2: string };
  s: { webinar: string; unmarked: string; coming: string; cancelled: string; elsewhere: string; left: string };
  consentFile: (who: "p1" | "p2", n: string, values?: Record<string, unknown>) => Promise<{ consent: string; file: string }>;
};

async function world(f: Fixture, t: string): Promise<World> {
  const login = async (role: string, label: string): Promise<TestUser> => ({ id: await f.user(role, label), role });
  const [p1, p2, nobody, admin] = [await login("member", "dolma"), await login("member", "rival"), await login("member", "nobody"), await login("programme_admin", "admin")];

  const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
  const district = await f.row("districts", { name: `District ${t}`, code: t.slice(-12), state_id: state });
  const zone = await f.row("zones", { district_id: district, name: `Zone ${t}` });
  const person = {
    p1: await f.row("ascend_participants", {
      user_id: p1.id,
      full_name: `Dolma ${t}`,
      hindi_name: "डोल्मा",
      phone: "9419000001",
      institution_kind: "institution",
      institution_name: `DIET Leh ${t}`,
      zone_id: zone,
      district_id: district,
      state_id: state,
      designation: `Principal ${t}`,
      designation_detail: "Senior",
      role_joined_year: 2015,
      expected_retirement_year: 2031,
      leadership_years: 11,
      preferred_training_language: "hi",
    }),
    p2: await f.row("ascend_participants", { user_id: p2.id, full_name: `Rival ${t}`, phone: "9999900002", institution_kind: "na" }),
    p3: await f.row("ascend_participants", { full_name: `Stranger ${t}`, institution_kind: "na" }),
  };

  const cohort = (code: string) => f.row("cohorts", { programme_id: ASCEND, code: `${code}${t}`.slice(0, 24), label: `Cohort ${code} ${t}` });
  const [x, y, z] = [await cohort("x"), await cohort("y"), await cohort("z")];
  const enrol = (cohort_id: string, who: keyof World["person"], status = "active") =>
    f.row("programme_enrolments", { programme_id: ASCEND, cohort_id, ascend_participant_id: person[who], status, ...(status === "withdrawn" ? { ended_on: "2026-01-01" } : {}) });
  const e = { p1: await enrol(x, "p1"), p1Left: await enrol(z, "p1", "withdrawn"), p2: await enrol(x, "p2") };
  await enrol(y, "p3");

  const session = (cohort_id: string, n: number, title: string, values: Record<string, unknown>) =>
    f.row("rtt_sessions", { programme_id: ASCEND, cohort_id, sequence: n, title: `${title} ${t}`, ...values });
  const s = {
    // 6 March 2025, 00:15 in India but still 5 March in UTC: the date shown is the programme's.
    webinar: await session(x, 1, "Webinar", { status: "held", scheduled_at: new Date("2025-03-05T18:45:00Z"), type: "webinar", venue: "Hall A", link_or_recording: "https://example.test/join" }),
    unmarked: await session(x, 2, "Workshop", { status: "scheduled", scheduled_at: new Date(Date.now() - 5 * DAY), type: "in_person" }),
    coming: await session(x, 3, "Coming", { status: "scheduled", scheduled_at: new Date(Date.now() + 5 * DAY), type: "synchronous", link_or_recording: "WhatsApp group" }),
    cancelled: await session(x, 4, "Called off", { status: "scheduled", scheduled_at: new Date(Date.now() + 6 * DAY), link_or_recording: "https://example.test/dead" }),
    elsewhere: await session(y, 1, "Elsewhere", { status: "scheduled", scheduled_at: new Date(Date.now() + DAY) }),
    left: await session(z, 1, "Left behind", { status: "scheduled", scheduled_at: new Date(Date.now() + DAY) }),
  };
  await f.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [s.cancelled]);

  const mark = (enrolment_id: string, rtt_session_id: string, status: string, minutes: number | null = null) =>
    f.row("rtt_attendance", { rtt_session_id, enrolment_id, status, minutes_attended: minutes });
  await mark(e.p1, s.webinar, "present", 50);
  await mark(e.p2, s.webinar, "absent");
  await mark(e.p2, s.unmarked, "present", 40);

  const phases = (await f.c.query(`SELECT id FROM phases WHERE programme_id = $1 ORDER BY sequence`, [ASCEND])).rows.map((r) => r.id as string);
  await f.row("enrolment_phases", { enrolment_id: e.p1, programme_id: ASCEND, phase_id: phases[0], status: "completed", completed_on: "2026-02-01" });
  await f.row("enrolment_phases", { enrolment_id: e.p2, programme_id: ASCEND, phase_id: phases[1], status: "in_progress" });

  const consentFile = async (who: "p1" | "p2", n: string, values: Record<string, unknown> = {}) => {
    const file = await f.row("files", { bucket: "documents", object_key: `consent/${t}/${n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
    const consent = await f.row("consent_documents", { participant_id: person[who], programme_id: ASCEND, file_id: file, ...values });
    return { consent, file };
  };
  return { f, t, p1, p2, nobody, admin, person, enrol: e, s, consentFile };
}

async function withWorld(body: (w: World) => Promise<void>) {
  await withClient(async (c) => {
    const t = tag("prt");
    const f = fixture(c, t);
    try {
      await body(await world(f, t));
    } finally {
      signInAs(null);
      await f.cleanup();
    }
  });
}

test("/programmes shows her enrolments, progress and sessions with her own marks -- and nobody else's", { skip }, async () => {
  await withWorld(async (w) => {
    const rival = await w.consentFile("p2", "rival", { status: "verified", reviewed_at: new Date() });
    const out = await pageIn("en", w.p1, home);

    assert.deepEqual(
      openingTags(out, "section").map((t) => attr(t, "data-enrolment-id")).filter(Boolean).sort(),
      [w.enrol.p1, w.enrol.p1Left].sort(),
      "her two enrolments, not the rival's",
    );
    const mine = elements(out, "section").find((s) => attr(s.open, "data-enrolment-id") === w.enrol.p1)!;
    assert.match(text(mine.inner), new RegExp(`ASCEND.* · Cohort x ${w.t}`));
    assert.match(text(mine.inner), /Active/);
    // held 2 (the webinar and the workshop whose date has passed), 1 to come, 1 cancelled; she was at the webinar for 50 minutes.
    assert.match(text(mine.inner), /Sessions held 2 Attended 1 Absent 0 Excused 0 Not marked 1 Minutes attended 50 Sessions to come 1 Cancelled 1/);
    assert.equal(openingTags(mine.inner, "li").length, 3, "all three phases of the programme");
    assert.deepEqual(
      openingTags(mine.inner, "span").map((t) => attr(t, "data-status")).filter(Boolean),
      ["active", "completed", "not_started", "not_started"],
      "the enrolment, then Phase 1 completed and the rest not started -- not the rival's Phase 2",
    );
    const left = elements(out, "section").find((s) => attr(s.open, "data-enrolment-id") === w.enrol.p1Left)!;
    assert.match(text(left.inner), /Withdrawn/);

    assert.deepEqual(
      openingTags(out, "li").map((t) => attr(t, "data-session-id")).filter(Boolean),
      [w.s.coming, w.s.cancelled, w.s.unmarked, w.s.webinar],
      "upcoming first, then earlier ones newest first; not another cohort's, not the withdrawn enrolment's",
    );
    const li = (id: string) => elements(out, "li").find((l) => attr(l.open, "data-session-id") === id)!;
    const marks = (id: string) => openingTags(li(id).inner, "span").map((t) => attr(t, "data-mark")).filter(Boolean);
    assert.deepEqual(marks(w.s.webinar), ["present"], "her mark, not the rival's absent");
    assert.deepEqual(marks(w.s.unmarked), ["unmarked"], "a held session she was not marked at, not the rival's present");
    assert.deepEqual(marks(w.s.coming), [], "nothing to say about a session still to come");
    assert.match(text(li(w.s.cancelled).inner), /Cancelled/);
    assert.ok(!li(w.s.cancelled).inner.includes("example.test/dead"), "no link to a cancelled session");

    const webinar = li(w.s.webinar).inner;
    assert.match(text(webinar), /6 Mar 2025/, "the date is the programme's (IST), not UTC's");
    assert.match(text(webinar), /Webinar/);
    assert.match(text(webinar), /Venue: Hall A/);
    const link = openingTags(webinar, "a")[0];
    assert.equal(attr(link, "href"), "https://example.test/join");
    assert.match(link, /rel="noopener noreferrer"/);
    assert.ok(!openingTags(li(w.s.coming).inner, "a").length, "a link that is not a web address is only text");
    assert.match(text(li(w.s.coming).inner), /WhatsApp group/);

    for (const leak of [`Rival ${w.t}`, `Stranger ${w.t}`, "9999900002", w.person.p2, w.enrol.p2, rival.file, rival.consent, `Elsewhere ${w.t}`, `Left behind ${w.t}`]) {
      assert.ok(!out.includes(leak), `the page must not carry ${leak}`);
    }
  });
});

test("a login with no participant row gets the 404 page; a signed-out visitor is sent to log in; the page takes no id", { skip }, async () => {
  await withWorld(async (w) => {
    for (const load of [home, profile]) {
      assert.deepEqual(await page(w.nobody, load), { kind: "notFound" }, "a member without a row");
      assert.deepEqual(await page(w.admin, load), { kind: "notFound" }, "an admin is not thereby a participant");
      assert.deepEqual(await page(null, load), { kind: "redirect", location: "/login" });
    }
    const { default: Home } = await homeModule();
    const { default: Profile } = await profileModule();
    assert.equal(Home.length, 0, "no parameters: the page cannot be pointed at another participant");
    assert.equal(Profile.length, 1, "only the search parameters, which carry the result of a save");
    const pointed = html(await page(w.p1, profileWith({ id: w.person.p2, participantId: w.person.p2, userId: w.p2.id })));
    assert.match(text(pointed), new RegExp(`Dolma ${w.t}`));
    assert.ok(!pointed.includes(`Rival ${w.t}`), "an id in the URL points at nobody else");
  });
});

test("the consent upload form appears while there is no current consent or it was rejected, and the status replaces it otherwise", { skip }, async () => {
  await withWorld(async (w) => {
    const consent = (out: string) => openingTags(out, "section").find((t) => attr(t, "data-consent") !== null);
    const forms = (out: string) => openingTags(out, "form").filter((t) => t.includes("data-consent-upload")).length;
    const open = () => pageIn("en", w.p1, home);

    let out = await open();
    assert.equal(attr(consent(out)!, "data-consent"), "none");
    assert.equal(forms(out), 1, "no consent: the form");
    assert.match(text(out), /No consent form has been received from you yet/);
    assert.match(text(out), /A PDF, or a photo of the signed form \(JPEG or PNG\), up to 9 MB/);

    const mine = await w.consentFile("p1", "mine");
    out = await open();
    assert.equal(attr(consent(out)!, "data-consent"), "received");
    assert.equal(forms(out), 0, "received: the status, no form");
    assert.match(text(out), /Received\. An administrator will check it\./);
    assert.deepEqual(
      openingTags(out, "a").map((t) => attr(t, "href")).filter((h) => h?.startsWith("/api/")),
      [`/api/documents/${mine.file}`],
      "her file, through the route that authorizes it",
    );

    await w.f.c.query(`UPDATE consent_documents SET status = 'rejected', reviewed_at = now(), review_note = 'Unsigned page' WHERE id = $1`, [mine.consent]);
    out = await open();
    assert.equal(attr(consent(out)!, "data-consent"), "rejected");
    assert.equal(forms(out), 1, "rejected: send it again");
    assert.match(text(out), /The form you sent was not accepted\. Please send it again\./);
    assert.match(text(out), /Reason: Unsigned page/);

    await w.f.c.query(`UPDATE consent_documents SET status = 'verified' WHERE id = $1`, [mine.consent]);
    out = await open();
    assert.equal(attr(consent(out)!, "data-consent"), "verified");
    assert.equal(forms(out), 0);
    assert.match(text(out), /Received and verified\./);

    await w.f.c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [mine.consent]);
    out = await open();
    assert.equal(attr(consent(out)!, "data-consent"), "none", "a withdrawn form is no consent");
    assert.equal(forms(out), 1);
  });
});

test("the consent upload form is offered only for a programme she is enrolled in: without an ASCEND enrolment there is none, and with one it appears", { skip }, async () => {
  await withWorld(async (w) => {
    const login = { id: await w.f.user("member", "unenrolled"), role: "member" };
    const participant = await w.f.row("ascend_participants", { user_id: login.id, full_name: `Unenrolled ${w.t}`, institution_kind: "na" });
    const forms = (out: string) => openingTags(out, "form").filter((t) => t.includes("data-consent-upload")).length;

    let out = await pageIn("en", login, home);
    assert.match(out, /data-consent="none"/, "the page opens: she is a participant");
    assert.match(text(out), /No consent form has been received from you yet/);
    assert.equal(forms(out), 0, "no enrolment: a post would be refused, so no form");
    assert.ok(!text(out).includes("Send your consent form"), "nor its heading");

    const cohort = await w.f.row("cohorts", { programme_id: ASCEND, code: `u${w.t}`.slice(0, 24), label: `Cohort u ${w.t}` });
    await w.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant });
    out = await pageIn("en", login, home);
    assert.equal(forms(out), 1, "enrolled: the form");
  });
});

test("/programmes/profile is her own profile, read-only but for her designation, and nobody else's", { skip }, async () => {
  await withWorld(async (w) => {
    const out = await pageIn("en", w.p1, profile);
    // (elements() does not nest, and these divs sit inside others.)
    const fieldIn = (page: string, key: string) => text(page.match(new RegExp(`data-field="${key}"[^>]*>([\\s\\S]*?)</div>`))![1]);
    const field = (key: string) => fieldIn(out, key);
    assert.match(field("name"), new RegExp(`Name Dolma ${w.t}`));
    assert.match(field("hindiName"), /डोल्मा/);
    assert.match(field("phone"), /9419000001/);
    assert.match(field("institution"), new RegExp(`DIET Leh ${w.t}`));
    assert.match(field("zone"), new RegExp(`Zone ${w.t}`));
    assert.match(field("district"), new RegExp(`District ${w.t}`));
    assert.match(field("state"), new RegExp(`State ${w.t}`));
    assert.match(field("designation"), new RegExp(`Principal ${w.t} · Senior`));
    assert.match(field("roleJoinedYear"), /2015/);
    assert.match(field("expectedRetirementYear"), /2031/);
    assert.match(field("leadershipYears"), /11/);
    assert.match(field("trainingLanguage"), /Hindi/);
    assert.ok(!/<(input|textarea|select|button)\b/.test(out.slice(out.indexOf("<dl"), out.indexOf("</dl>"))), "read-only: nothing to edit in the profile itself");
    // The one thing she may change: a single text box under it, holding what is on record.
    const forms = openingTags(out, "form");
    assert.equal(forms.length, 1);
    assert.ok(forms[0]!.includes("data-designation-form"));
    const box = openingTags(out, "input");
    assert.equal(box.length, 1, "nothing else is editable");
    assert.deepEqual([attr(box[0]!, "name"), attr(box[0]!, "value"), attr(box[0]!, "maxLength")], ["designation", `Principal ${w.t}`, "120"]);
    assert.ok(!out.includes(`Rival ${w.t}`) && !out.includes("9999900002"));

    const rival = await pageIn("en", w.p2, profile);
    assert.match(text(rival), new RegExp(`Rival ${w.t}`));
    assert.ok(!rival.includes(`Dolma ${w.t}`) && !rival.includes("9419000001"), "the rival's page has none of hers");
    assert.match(fieldIn(rival, "institution"), /Not applicable/);
    assert.match(fieldIn(rival, "zone"), /Not given/);
  });
});

test("she edits her own designation: saved as written and audited without its value, nobody else's touched, 1 to 120 characters", { skip }, async () => {
  const { saveMyDesignationAction } = await designationModule();
  await withWorld(async (w) => {
    const { c } = w.f;
    const save = (who: TestUser | null, fields: Record<string, string>) => {
      signInAs(who);
      return outcome(() => saveMyDesignationAction(posted(fields)));
    };
    const stored = async (id: string) =>
      (await c.query(`SELECT designation, designation_id, designation_detail, updated_at FROM ascend_participants WHERE id = $1`, [id])).rows[0] as {
        designation: string | null; designation_id: string | null; designation_detail: string | null; updated_at: Date;
      };
    const audits = async () =>
      (await c.query(`SELECT user_id, entity_type, entity_id, metadata FROM audit_log WHERE action = 'ascend_participant.designation_changed' AND entity_id = ANY($1)`, [Object.values(w.person)])).rows;
    const rival = await stored(w.person.p2);
    const stranger = await stored(w.person.p3);

    // Saved trimmed, in the same transaction as one audit row that says only that she did it.
    assert.deepEqual(await save(w.p1, { designation: "  Headmaster  " }), { kind: "redirect", location: "/programmes/profile?done=saved" });
    const mine = await stored(w.person.p1);
    assert.deepEqual([mine.designation, mine.designation_detail], ["Headmaster", "Senior"], "the text, not the detail beside it");
    assert.deepEqual(await audits(), [{ user_id: w.p1.id, entity_type: "ascend_participant", entity_id: w.person.p1, metadata: { by: "self" } }]);
    assert.doesNotMatch(JSON.stringify(await audits()), /Headmaster/, "no value in the log");
    assert.deepEqual([await stored(w.person.p2), await stored(w.person.p3)], [rival, stranger], "nobody else's row");

    // The page shows it after a reload, in her words, and says it was saved.
    for (const locale of ["en", "hi", "bo"] as const) {
      const out = await pageIn(locale, w.p1, profileWith({ done: "saved" }));
      assert.match(text(out.match(/data-field="designation"[^>]*>([\s\S]*?)<\/div>/)![1]!), /Headmaster · Senior/, locale);
      assert.ok(text(out).includes(designationForm(locale).saved), `${locale}: saved`);
      assert.equal(attr(openingTags(out, "input")[0]!, "value"), "Headmaster", `${locale}: the box holds it`);
    }
    assert.ok(!text(await pageIn("en", w.p1, profile)).includes(designationForm("en").saved), "the notice is for the redirect only");

    // The old list's pointer goes with a save, so a profile never keeps a listed designation and no text.
    const listed = await w.f.row("designations", { label: `Listed ${w.t}` });
    w.f.defer(`UPDATE ascend_participants SET designation_id = NULL WHERE id = $1`, [w.person.p1]);
    await c.query(`UPDATE ascend_participants SET designation_id = $2 WHERE id = $1`, [w.person.p1, listed]);
    assert.equal((await save(w.p1, { designation: "ZEO" })).kind, "redirect");
    assert.deepEqual([(await stored(w.person.p1)).designation, (await stored(w.person.p1)).designation_id], ["ZEO", null]);

    // One character and 120 are fine; empty, or only spaces, clears it. All of them are audited.
    for (const [typed, expected] of [["Z", "Z"], ["D".repeat(120), "D".repeat(120)], ["", null], ["   ", null]] as const) {
      assert.deepEqual(await save(w.p1, { designation: typed }), { kind: "redirect", location: "/programmes/profile?done=saved" }, JSON.stringify(typed));
      assert.equal((await stored(w.person.p1)).designation, expected, JSON.stringify(typed));
    }
    assert.equal((await audits()).length, 6, "one audit row per save");

    // Too long, or no value at all: refused with a fixed code, the row and the log untouched.
    await save(w.p1, { designation: "Kept" });
    const kept = await stored(w.person.p1);
    for (const fields of [{ designation: "D".repeat(121) }, {}]) {
      assert.deepEqual(await save(w.p1, fields), { kind: "redirect", location: "/programmes/profile?error=invalid" }, JSON.stringify(fields).slice(0, 40));
    }
    assert.deepEqual(await stored(w.person.p1), kept);
    assert.equal((await audits()).length, 7);
    for (const locale of ["en", "hi", "bo"] as const) {
      assert.ok(text(await pageIn(locale, w.p1, profileWith({ error: "invalid" }))).includes(designationForm(locale).invalid), `${locale}: invalid`);
    }
    const unknown = text(await pageIn("en", w.p1, profileWith({ error: "<b>Gotcha</b>", done: "yes" })));
    assert.ok(!unknown.includes("Gotcha") && !unknown.includes(designationForm("en").saved), "any other code is ignored, and never shown");

    // Whose row: hers by login. An id in the form is not read; a login without an active profile, or none, has nothing to edit.
    assert.equal((await save(w.p1, { designation: "Mine", participantId: w.person.p2, userId: w.p2.id })).kind, "redirect");
    assert.deepEqual([await stored(w.person.p2), await stored(w.person.p3)], [rival, stranger], "an id in the form points at nobody else");
    assert.equal((await stored(w.person.p1)).designation, "Mine");
    assert.deepEqual(await save(w.nobody, { designation: "Nobody" }), { kind: "notFound" });
    assert.deepEqual(await save(w.admin, { designation: "Admin" }), { kind: "notFound" }, "an admin is not thereby a participant");
    assert.deepEqual(await save(null, { designation: "Anonymous" }), { kind: "redirect", location: "/login" });
    await c.query(`UPDATE ascend_participants SET active = false WHERE id = $1`, [w.person.p2]);
    const before = await stored(w.person.p2);
    assert.deepEqual(await save(w.p2, { designation: "Deactivated" }), { kind: "notFound" }, "a deactivated profile has no participant view");
    assert.deepEqual(await stored(w.person.p2), before);
    assert.equal((await audits()).length, 8, "the refusals wrote nothing");

    // The change and its audit row stand or fall together.
    const fault = await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'ascend_participant.designation_changed' AND NEW.entity_id = '${w.person.p1}'`, () =>
      save(w.p1, { designation: "Never saved" }),
    ).catch((err: unknown) => err);
    assert.match(String(fault), /fault injected by a test/);
    assert.equal((await stored(w.person.p1)).designation, "Mine", "no audit row, no change");
  });
});

test("both pages render in English, Hindi and Bhoti -- but for the consent block, which is English in all three (AP-K)", { skip }, async () => {
  await withWorld(async (w) => {
    type Words = Record<string, Record<string, string> & { consent: Record<string, string>; client: { consent: Record<string, string> }; profile: Record<string, string> }>;
    const en = loadMessages("en").programmes as unknown as Words;
    for (const locale of ["en", "hi", "bo"] as const) {
      const m = loadMessages(locale).programmes as unknown as Words;
      const home_ = await pageIn(locale, w.p1, home);
      const t = text(home_);
      for (const s of [m.title, m.enrolmentStatus.active, m.enrolmentStatus.withdrawn, m.stats.held, m.sessions.upcoming, m.sessions.earlier]) {
        assert.ok(t.includes(s as unknown as string), `${locale}: the home page reads "${s}"`);
      }
      for (const s of [en.consent.title, en.consent.uploadTitle, en.client.consent.choose, en.client.consent.takePhoto, en.client.consent.submit]) {
        assert.ok(t.includes(s as unknown as string), `${locale}: the consent block reads "${s}" in English`);
      }
      const prof = text(await pageIn(locale, w.p1, profile));
      for (const s of [m.profile.title, m.profile.intro, m.profile.back, (m.profile as unknown as { fields: Record<string, string> }).fields.designation, (m.profile as unknown as { language: Record<string, string> }).language.hi, designationForm(locale).label, designationForm(locale).save]) {
        assert.ok(prof.includes(s), `${locale}: the profile reads "${s}"`);
      }
    }
  });
});

test("the consent block is English on the Hindi and Bhoti pages -- lang=en, the upload form's words too -- and the rest of the page stays in her language (AP-K)", { skip }, async () => {
  await withWorld(async (w) => {
    const words = (locale: "en" | "hi" | "bo") =>
      loadMessages(locale).programmes as unknown as { title: string; enrolmentStatus: { active: string }; consent: Record<string, string>; client: { consent: Record<string, string> }; sessions: { upcoming: string } };
    const en = words("en");
    const section = (out: string) => elements(out, "section").find((s) => attr(s.open, "data-consent") !== null)!;
    for (const locale of ["hi", "bo"] as const) {
      const m = words(locale);
      let out = await pageIn(locale, w.p1, home);

      // The consent block reads GML's English whatever the page's language.
      let block = section(out);
      assert.equal(attr(block.open, "lang"), "en", `${locale}: declared English`);
      const said = text(block.inner);
      for (const s of [en.consent.title, en.consent.none, en.consent.uploadTitle, en.consent.uploadHelp, en.client.consent.choose, en.client.consent.takePhoto]) {
        assert.ok(said.includes(s), `${locale}: the consent block reads "${s}"`);
      }
      assert.ok(said.includes("No consent form has been received from you yet") && said.includes("Send your consent form"));
      assert.deepEqual(elements(block.inner, "button").map((b) => text(b.inner).trim()), [en.client.consent.submit], `${locale}: the upload form's button reads "Send"`);
      // None of the hi or bo drafts is shown there (they are not reviewed).
      const draft = text(out);
      for (const s of [m.consent.title, m.consent.none, m.consent.uploadTitle, m.consent.uploadHelp, m.client.consent.choose, m.client.consent.submit]) {
        assert.ok(!draft.includes(s), `${locale}: the draft "${s}" is not on the page`);
      }

      // The page itself is hers: the title and the other sections.
      assert.equal(text(out.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)![1]!).trim(), m.title);
      for (const s of [m.enrolmentStatus.active, m.sessions.upcoming]) assert.ok(draft.includes(s), `${locale}: the page reads "${s}"`);
      assert.equal(attr(openingTags(out, "section").find((s) => attr(s, "data-enrolment-id") === w.enrol.p1)!, "lang"), null, "only the consent block is declared English");

      // Each status, in English.
      const mine = await w.consentFile("p1", `k-${locale}`);
      for (const [status, sentence, set] of [
        ["received", en.consent.received, `status = 'received', reviewed_at = NULL, review_note = NULL`],
        ["rejected", en.consent.rejected, `status = 'rejected', reviewed_at = now(), review_note = 'Unsigned page'`],
        ["verified", en.consent.verified, `status = 'verified', reviewed_at = now(), review_note = NULL`],
      ] as const) {
        await w.f.c.query(`UPDATE consent_documents SET ${set} WHERE id = $1`, [mine.consent]);
        out = await pageIn(locale, w.p1, home);
        block = section(out);
        assert.equal(attr(block.open, "data-consent"), status);
        assert.equal(attr(block.open, "lang"), "en");
        assert.ok(text(block.inner).includes(sentence), `${locale}: ${status}`);
        if (status === "rejected") {
          assert.ok(text(block.inner).includes("Reason: Unsigned page"), `${locale}: the reviewer's reason, in English`);
          assert.deepEqual(elements(block.inner, "button").map((b) => text(b.inner).trim()), [en.client.consent.submit], `${locale}: send it again`);
        }
        assert.ok(text(block.inner).includes(en.consent.view), `${locale}: ${status}: her file's link reads in English`);
      }
      await w.f.c.query(`DELETE FROM consent_documents WHERE id = $1`, [mine.consent]);
    }
  });
});

test("a consent whose original was deleted under the retention policy says so, in English, on the day it happened: no link to the file that is gone, and its verification stays", { skip }, async () => {
  await withWorld(async (w) => {
    const mine = await w.consentFile("p1", "gone", { status: "verified", reviewed_at: new Date() });
    const link = (out: string) => openingTags(out, "a").map((t) => attr(t, "href")).filter((h) => h?.startsWith("/api/documents/"));
    let out = await pageIn("hi", w.p1, home);
    assert.deepEqual(link(out), [`/api/documents/${mine.file}`], "before: her file");
    assert.ok(!out.includes("data-original-deleted"));

    // 6 March 2026 in India, still the 5th in UTC.
    await w.f.c.query(`UPDATE consent_documents SET original_deleted_at = $2 WHERE id = $1`, [mine.consent, new Date("2026-03-05T20:00:00Z")]);
    await w.f.c.query(`UPDATE files SET deleted_at = now(), original_filename = NULL WHERE id = $1`, [mine.file]);
    const note = (await sayIn("en", "programmes"))("consent.originalDeleted", { date: "6 Mar 2026" });
    for (const locale of ["en", "hi", "bo"] as const) {
      out = await pageIn(locale, w.p1, home);
      const block = elements(out, "section").find((s) => attr(s.open, "data-consent") !== null)!;
      assert.equal(attr(block.open, "data-consent"), "verified", `${locale}: still verified`);
      assert.equal(attr(block.open, "lang"), "en");
      assert.ok(text(block.inner).includes(note), `${locale}: "${note}"`);
      assert.ok(text(block.inner).includes("Received and verified."), `${locale}: its verification is kept`);
      assert.deepEqual(link(out), [], `${locale}: nothing to open`);
      assert.ok(!out.includes(mine.file), `${locale}: the file is not even named`);
      assert.equal(openingTags(out, "form").filter((t) => t.includes("data-consent-upload")).length, 0, `${locale}: verified: no form`);
    }
  });
});

/** A closing rule of her cohort (off until a test turns it on): the webinar, the workshop (held, by its date) and Phase 1. Dolma has 1 of the 2 sessions and the phase; the rival 1 of 2 and no phase. */
async function completionRule(w: World) {
  const { c } = w.f;
  const cohort = (await c.query(`SELECT cohort_id FROM programme_enrolments WHERE id = $1`, [w.enrol.p1])).rows[0].cohort_id as string;
  const phase = (await c.query(`SELECT id, label FROM phases WHERE programme_id = $1 ORDER BY sequence LIMIT 1`, [ASCEND])).rows[0] as { id: string; label: string };
  const rule = await w.f.row("completion_rules", { programme_id: ASCEND, cohort_id: cohort, label: `Completion ${w.t}`, closes_enrolment: true, min_attendance_pct: 80, active: false });
  for (const [column, id] of [["rtt_session_id", w.s.webinar], ["rtt_session_id", w.s.unmarked], ["phase_id", phase.id]] as const) {
    await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, ${column}) VALUES ($1, $2, $3)`, [rule, ASCEND, id]);
  }
  // Undone first (the fixture runs in reverse): the records, then the marks this test adds; the rule, its items and the world after them.
  w.f.defer(`DELETE FROM rtt_attendance WHERE enrolment_id = ANY($1::uuid[])`, [[w.enrol.p1, w.enrol.p2]]);
  w.f.defer(`DELETE FROM enrolment_completions WHERE enrolment_id = ANY($1::uuid[])`, [[w.enrol.p1, w.enrol.p2]]);
  return { rule, cohort, phase: phase.label };
}

type Locale3 = "en" | "hi" | "bo";
type Say = (key: string, values?: Record<string, unknown>) => string;
const sayIn = async (locale: Locale3, namespace: "programmes" | "admin") => (await getTranslations({ locale, namespace })) as unknown as Say;
const flat = (s: string) => s.replace(/\s+/g, " ");
/** A date-only value as the pages show it (the programme's IST). */
const dayIn = (iso: string, locale: Locale3) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const cohortModule = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
const cohortActions = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
const reportModule = () => import("../../apps/web/src/app/api/admin/programmes/cohorts/[id]/report/route.ts");
const personModule = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/page.tsx");

/** The cohort page as the admin, in `locale`. */
async function cohortPageIn(w: World, cohort: string, locale: Locale3) {
  request.locale = locale;
  return html(await page(w.admin, async () => (await cohortModule()).default({ params: Promise.resolve({ id: cohort }), searchParams: Promise.resolve({}) })));
}
/** The admin's page for one participant, in `locale`. */
async function personPageIn(w: World, person: string, locale: Locale3) {
  request.locale = locale;
  return html(await page(w.admin, async () => (await personModule()).default({ params: Promise.resolve({ id: person }), searchParams: Promise.resolve({}) })));
}
/** The cohort's CSV as the admin: each row by name. */
async function cohortCsv(w: World, cohort: string): Promise<Map<string, Record<string, string>>> {
  const { GET } = await reportModule();
  signInAs(w.admin);
  const res = await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: cohort }) });
  assert.equal(res.status, 200);
  const [head, ...rows] = (await res.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
  const names = head!.split(",");
  return new Map(
    rows.map((line) => {
      const values = line.split(",");
      const row = Object.fromEntries(names.map((n, i) => [n, values[i] ?? ""]));
      return [row.name!, row];
    }),
  );
}
/** One enrolment's part of the cohort page, and one rule's block in it. */
function ruleBlock(cohortHtml: string, enrolment: string, rule: string): string {
  const at = cohortHtml.indexOf(`data-enrolment-id="${enrolment}"`);
  assert.ok(at >= 0, `enrolment ${enrolment} is not on the cohort page`);
  const end = cohortHtml.slice(at + 1).search(/data-enrolment-id="|data-section="allocation"/);
  const mine = cohortHtml.slice(at, end < 0 ? undefined : at + 1 + end);
  const from = mine.indexOf(`data-rule-id="${rule}"`);
  assert.ok(from >= 0, `rule ${rule} is not under enrolment ${enrolment}`);
  const next = mine.slice(from + 1).search(/data-rule-id="/);
  return mine.slice(from, next < 0 ? undefined : from + 1 + next);
}

/**
 * Her page, the cohort page and the cohort CSV say the same of one enrolment under the rule
 * the CSV leads with: the figures (on her page only while the rule is on or holds her record),
 * what is still needed, the date it was completed and each other rule's completion, named --
 * and the admin's two the method, which hers does not. Returns the words of her block.
 */
async function agree(w: World, who: TestUser, person: string, enrolment: string, name: string, locale: Locale3, rule: { rule: string; cohort: string }) {
  const [tp, ta] = [await sayIn(locale, "programmes"), await sayIn(locale, "admin")];
  const csv = (await cohortCsv(w, rule.cohort)).get(name)!;
  assert.ok(csv, `${name} is in the CSV`);
  const out = await pageIn(locale, who, home);
  const card = elements(out, "section").find((s) => attr(s.open, "data-enrolment-id") === enrolment)!;
  const at = card.inner.indexOf("data-completion");
  assert.ok(at >= 0, `${name}: her page has the completion block`);
  const hers = flat(text(card.inner.slice(card.inner.lastIndexOf("<div", at))));
  const block = ruleBlock(await cohortPageIn(w, rule.cohort, locale), enrolment, rule.rule);
  const theirs = flat(text(block));
  const shown = /data-active="true"/.test(block.slice(0, block.indexOf(">"))) || block.includes("data-completion-id");

  const figures = {
    attended: Number(csv.required_sessions_attended),
    required: Number(csv.required_sessions),
    min: Number(csv.required_attendance_pct),
  };
  const lines = (say: Say, ns: "completion" | "cohort.rule") => [
    say(`${ns}.attendance`, { ...figures, pct: figures.required ? Math.floor((figures.attended * 100) / figures.required) : 0 }),
    ...(Number(csv.required_phases) ? [say(`${ns}.phases`, { done: Number(csv.required_phases_done), required: Number(csv.required_phases) })] : []),
    ...(csv.outstanding ? [say(`${ns}.outstanding`, { items: csv.outstanding.split("; ").join(", ") })] : []),
  ];
  for (const s of lines(tp, "completion")) assert.equal(hers.includes(flat(s)), shown, `${locale} ${name}: her page ${shown ? "says" : "does not say"} "${s}"\n${hers}`);
  for (const s of lines(ta, "cohort.rule")) assert.ok(theirs.includes(flat(s)), `${locale} ${name}: the cohort page says "${s}"\n${theirs}`);

  // completed_on: the record's date, then each other rule's completion as "label: date".
  const entries = csv.completed_on ? csv.completed_on.split("; ") : [];
  const date = entries.find((e) => /^\d{4}-\d{2}-\d{2}$/.test(e)) ?? "";
  for (const e of entries.filter((e) => e !== date)) {
    const [, label, on] = /^(.*): (\d{4}-\d{2}-\d{2})$/.exec(e)!;
    const s = tp("completion.cycle", { rule: label, date: dayIn(on!, locale) });
    assert.ok(hers.includes(flat(s)), `${locale} ${name}: her page names the other rule's completion "${s}"\n${hers}`);
  }
  if (date) {
    assert.ok(hers.includes(flat(tp("completion.completedOn", { date: dayIn(date, locale) }))), `${locale} ${name}: her page has the CSV's date`);
    const method = csv.completion_method === "auto" ? ta("cohort.completion.auto", { date: dayIn(date, locale) }) : ta("cohort.completion.admin", { date: dayIn(date, locale), reason: "@@" }).split("@@")[0]!;
    assert.ok(theirs.includes(flat(method)), `${locale} ${name}: the cohort page has the CSV's date and method`);
    // The person's own page in the admin's area says the same date and method.
    const row = elements(await personPageIn(w, person, locale), "li").find((l) => attr(l.open, "data-enrolment-id") === enrolment)!;
    assert.ok(flat(text(row.inner)).includes(flat(method)), `${locale} ${name}: her admin page has the CSV's date and method`);
    assert.deepEqual(openingTags(row.inner, "div").map((d) => attr(d, "data-method")).filter(Boolean), [csv.completion_method]);
  } else if (locale === "en") {
    assert.ok(!hers.includes("Completed on"), `${name}: not completed, and her page does not say so`);
  }
  return { hers, csv };
}

test("her completion block, the cohort page and the cohort CSV give one enrolment the same figures, what is still needed and date -- in en, hi and bo; she is never told the method", { skip }, async () => {
  const { completionAction, revokeCompletionAction } = await cohortActions();
  await withWorld(async (w) => {
    const { c } = w.f;
    const r = await completionRule(w);
    const dolma = { who: w.p1, person: w.person.p1, enrolment: w.enrol.p1, name: `Dolma ${w.t}` };
    const rival = { who: w.p2, person: w.person.p2, enrolment: w.enrol.p2, name: `Rival ${w.t}` };
    const statusOf = async (id: string) => (await c.query(`SELECT status FROM programme_enrolments WHERE id = $1`, [id])).rows[0].status as string;
    // A rule on for the cohort she left too: it is outside every figure, so her page has no block for it.
    const left = (await c.query(`SELECT cohort_id FROM programme_enrolments WHERE id = $1`, [w.enrol.p1Left])).rows[0].cohort_id as string;
    const leftRule = await w.f.row("completion_rules", { programme_id: ASCEND, cohort_id: left, label: `Left ${w.t}`, closes_enrolment: true, min_attendance_pct: 80, active: true });
    await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [leftRule, ASCEND, w.s.left]);

    // Off, a rule decides nothing: her page says nothing of it, while the cohort page shows what it would decide.
    assert.ok(!(await pageIn("en", w.p1, home)).includes("data-completion"), "a rule that is off is not shown to her");
    assert.match(ruleBlock(await cohortPageIn(w, r.cohort, "en"), w.enrol.p1, r.rule), /data-active="false"/);

    // On, with the requirement not met: her figures, and what is still needed.
    await c.query(`UPDATE completion_rules SET active = true WHERE id = $1`, [r.rule]);
    assert.deepEqual([await statusOf(w.enrol.p1), await statusOf(w.enrol.p2)], ["active", "active"], "neither meets it");
    for (const locale of ["en", "hi", "bo"] as const) {
      for (const p of [dolma, rival]) await agree(w, p.who, p.person, p.enrolment, p.name, locale, r);
    }
    const first = await agree(w, w.p1, w.person.p1, w.enrol.p1, dolma.name, "en", r);
    assert.ok(first.hers.includes("Required sessions attended: 1 of 2 (50%), at least 80% needed") && first.hers.includes("Required phases done: 1 of 1"), first.hers);
    assert.ok(!first.hers.includes("Still needed") && !first.hers.includes("All requirements met"), "Dolma lacks one session, which is not listed by name");
    const second = await agree(w, w.p2, w.person.p2, w.enrol.p2, rival.name, "en", r);
    assert.ok(second.hers.includes(`Required phases done: 0 of 1`) && second.hers.includes(`Still needed: ${r.phase}`), second.hers);
    assert.equal(openingTags(await pageIn("en", w.p1, home), "div").filter((d) => d.includes("data-completion")).length, 1, "one block: the withdrawn enrolment has none");

    // Paused, she meets the rule (marked at the workshop) but a paused enrolment never completes: her page says so, and has no date.
    await c.query(`UPDATE programme_enrolments SET status = 'paused' WHERE id = $1`, [w.enrol.p1]);
    await c.query(`INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status, marked_by_user_id) VALUES ($1, $2, 'present', $3)`, [w.s.unmarked, w.enrol.p1, w.admin.id]);
    assert.equal(await statusOf(w.enrol.p1), "paused");
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM enrolment_completions WHERE enrolment_id = $1`, [w.enrol.p1])).rows[0].n, 0);
    const waiting = await agree(w, w.p1, w.person.p1, w.enrol.p1, dolma.name, "en", r);
    assert.ok(waiting.hers.includes("Required sessions attended: 2 of 2 (100%), at least 80% needed") && waiting.hers.includes("All requirements met"), waiting.hers);
    assert.ok(!waiting.hers.includes("Completed on"));

    // Resumed, she is completed by the rule: the sweep is what no write announces.
    await c.query(`UPDATE programme_enrolments SET status = 'active' WHERE id = $1`, [w.enrol.p1]);
    await c.query(`SELECT public.programme_completion_sweep($1::uuid, NULL)`, [r.cohort]);
    const today = istToday();
    assert.equal(await statusOf(w.enrol.p1), "completed");
    assert.deepEqual((await c.query(`SELECT rule_id, method, completed_on::text FROM enrolment_completions WHERE enrolment_id = $1`, [w.enrol.p1])).rows, [{ rule_id: r.rule, method: "auto", completed_on: today }]);
    for (const locale of ["en", "hi", "bo"] as const) {
      const done = await agree(w, w.p1, w.person.p1, w.enrol.p1, dolma.name, locale, r);
      assert.equal(done.csv.completion_method, "auto");
      assert.equal(done.csv.completed_on, today);
    }
    const auto = await agree(w, w.p1, w.person.p1, w.enrol.p1, dolma.name, "en", r);
    assert.ok(auto.hers.includes(`Completed on ${dayIn(today, "en")}`), auto.hers);
    assert.doesNotMatch(auto.hers, /automatic|recorded as|by hand|administrator/i, "she is not told how");
    assert.ok(!auto.hers.includes("All requirements met"), "completed: the date says it");

    // The rival is completed by an administrator, with a reason: hers says when, not how or why.
    signInAs(w.admin);
    assert.deepEqual(
      await outcome(() => completionAction(posted({ cohortId: r.cohort, enrolmentId: w.enrol.p2, outcome: "completed", reason: "Finished the paper module" }))),
      { kind: "redirect", location: `/admin/programmes/cohorts/${r.cohort}?done=completed` },
    );
    for (const locale of ["en", "hi", "bo"] as const) {
      const done = await agree(w, w.p2, w.person.p2, w.enrol.p2, rival.name, locale, r);
      assert.equal(done.csv.completion_method, "admin");
      assert.equal(done.csv.completed_on, today);
      assert.ok(!done.hers.includes("Finished the paper module"), `${locale}: her page does not carry the administrator's reason`);
    }
    const byHand = await agree(w, w.p2, w.person.p2, w.enrol.p2, rival.name, "en", r);
    assert.ok(byHand.hers.includes(`Completed on ${dayIn(today, "en")}`) && !byHand.hers.includes("Finished the paper module"), byHand.hers);
    const adminLine = elements(await personPageIn(w, w.person.p2, "en"), "li").find((l) => attr(l.open, "data-enrolment-id") === w.enrol.p2)!;
    assert.ok(flat(text(adminLine.inner)).includes(`Recorded as completed on ${dayIn(today, "en")}: Finished the paper module`), "the administrator's page has the reason");

    // Dolma's completion is revoked: she is open again and the rule never records her again, so her page claims neither the date nor that all is met.
    const live = (await c.query(`SELECT id FROM enrolment_completions WHERE enrolment_id = $1 AND revoked_at IS NULL`, [w.enrol.p1])).rows[0].id as string;
    // It opens an ASCEND enrolment again, so it takes a super admin (spec 175, D2); a programme admin changes nothing.
    const revoke = (who: TestUser) => {
      signInAs(who);
      return outcome(() => revokeCompletionAction(posted({ cohortId: r.cohort, completionId: live, reason: "Marked at the wrong session" })));
    };
    assert.deepEqual(await revoke(w.admin), { kind: "redirect", location: `/admin/programmes/cohorts/${r.cohort}?error=super_admin_only` });
    assert.equal(await statusOf(w.enrol.p1), "completed");
    const boss: TestUser = { id: await w.f.user("super_admin", "boss"), role: "super_admin" };
    assert.deepEqual(await revoke(boss), { kind: "redirect", location: `/admin/programmes/cohorts/${r.cohort}?done=revoked` });
    assert.equal(await statusOf(w.enrol.p1), "active");
    const reopened = await agree(w, w.p1, w.person.p1, w.enrol.p1, dolma.name, "en", r);
    assert.ok(reopened.hers.includes("Required sessions attended: 2 of 2 (100%)"), reopened.hers);
    assert.ok(!reopened.hers.includes("Completed on") && !reopened.hers.includes("All requirements met"), reopened.hers);

    const gone = elements(await pageIn("en", w.p1, home), "section").find((s) => attr(s.open, "data-enrolment-id") === w.enrol.p1Left)!;
    assert.ok(!gone.inner.includes("data-completion"), "the enrolment she withdrew from has no block");
  });
});

test("her block leads with the CSV's rule even while it is off: a completion under a rule that does not close her enrolment is named, never 'Completed on', and the admin's page says how it was recorded", { skip }, async () => {
  await withWorld(async (w) => {
    const { c } = w.f;
    // The cohort's closing rule, off; and a milestone on the webinar alone that never closes the enrolment (allowed outside RTT).
    const r = await completionRule(w);
    const label = `Milestone ${w.t}`;
    const milestone = await w.f.row("completion_rules", { programme_id: ASCEND, cohort_id: r.cohort, label, closes_enrolment: false, min_attendance_pct: 100, active: false });
    await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [milestone, ASCEND, w.s.webinar]);
    // Its records go before it (the fixture runs in reverse).
    w.f.defer(`DELETE FROM enrolment_completions WHERE enrolment_id = ANY($1::uuid[])`, [[w.enrol.p1, w.enrol.p2]]);

    // On, the milestone records Dolma (she was at the webinar) and leaves her enrolment open.
    await c.query(`UPDATE completion_rules SET active = true WHERE id = $1`, [milestone]);
    const today = istToday();
    assert.deepEqual(
      (await c.query(`SELECT rule_id, method, closed_enrolment, completed_on::text FROM enrolment_completions WHERE enrolment_id = $1`, [w.enrol.p1])).rows,
      [{ rule_id: milestone, method: "auto", closed_enrolment: false, completed_on: today }],
    );
    for (const locale of ["en", "hi", "bo"] as const) {
      const { csv } = await agree(w, w.p1, w.person.p1, w.enrol.p1, `Dolma ${w.t}`, locale, r);
      assert.deepEqual(
        [csv.status, csv.completion_rule, csv.completed_on, csv.completion_method],
        ["active", `Completion ${w.t}`, `${label}: ${today}`, ""],
        `${locale}: the CSV leads with the closing rule and names the milestone`,
      );
    }
    const off = await agree(w, w.p1, w.person.p1, w.enrol.p1, `Dolma ${w.t}`, "en", r);
    assert.ok(off.hers.includes(`${label}: completed on ${dayIn(today, "en")}`), off.hers);
    assert.ok(!off.hers.includes("Required sessions attended") && !off.hers.includes("Completed on"), `the off rule's figures are not hers, nor a closure: ${off.hers}`);

    // The admin's page for her names the milestone and says how it was recorded, as the cohort page does under its heading.
    const ta = await sayIn("en", "admin");
    const how = flat(ta("cohort.completion.auto", { date: dayIn(today, "en") }));
    const row = flat(text(elements(await personPageIn(w, w.person.p1, "en"), "li").find((l) => attr(l.open, "data-enrolment-id") === w.enrol.p1)!.inner));
    assert.ok(row.includes(flat(ta("cohort.rule.heading", { rule: label }))) && row.includes(how), row);
    assert.ok(flat(text(ruleBlock(await cohortPageIn(w, r.cohort, "en"), w.enrol.p1, milestone))).includes(how));

    // The closing rule turned on leads her block with its figures, the CSV's; the milestone stays named and the enrolment open.
    await c.query(`UPDATE completion_rules SET active = true WHERE id = $1`, [r.rule]);
    const on = await agree(w, w.p1, w.person.p1, w.enrol.p1, `Dolma ${w.t}`, "en", r);
    assert.ok(on.hers.includes("Required sessions attended: 1 of 2 (50%), at least 80% needed") && on.hers.includes(`${label}: completed on ${dayIn(today, "en")}`), on.hers);
    assert.equal(on.csv.status, "active");
    assert.ok(!on.hers.includes("Completed on"), on.hers);
  });
});

test("the upload form: a phone can take a photo or pick a file, posts what /api/documents reads, and says each refusal in the user's language", { skip }, async () => {
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
  const { ConsentUpload } = await upload();
  const PARTICIPANT = "11111111-1111-4111-8111-111111111111";
  const realFetch = globalThis.fetch;
  const refreshed: string[] = [];
  const before = AppRouterContext._currentValue;
  AppRouterContext._currentValue = { refresh: () => refreshed.push("refresh") };
  try {
    for (const locale of ["en", "hi", "bo"] as const) {
      const words = (loadMessages(locale).programmes as unknown as { client: { consent: Record<string, string> & { errors: Record<string, string> } } }).client.consent;
      const form = mount(ConsentUpload, { participantId: PARTICIPANT, programmeId: ASCEND }, { intl: locale });

      const inputs = hostElements(form.tree).filter((e) => e.type === "input");
      assert.equal(inputs.length, 2);
      assert.ok(inputs.every((i) => i.props.type === "file"));
      assert.equal(inputs[0].props.accept, "application/pdf,image/jpeg,image/png", "a file: a PDF, JPEG or PNG");
      assert.equal(inputs[0].props.capture, undefined, "the file picker is not forced to the camera (a PDF could not be chosen)");
      assert.equal(inputs[1].props.capture, "environment", "the other opens the camera");
      assert.match(String(inputs[1].props.accept), /^image\/jpeg,image\/png$/);

      const submit = async (reply: () => Promise<Response>) => {
        const sent: Array<{ url: unknown; init: RequestInit }> = [];
        globalThis.fetch = (async (url: unknown, init: RequestInit) => (sent.push({ url, init }), reply())) as typeof fetch;
        const f = hostElements(form.tree).find((e) => e.type === "form")!;
        await (f.props.onSubmit as (e: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} });
        form.rerender();
        return sent;
      };
      const shown = (role: string) => textOf(hostElements(form.tree).find((e) => e.props.role === role));

      // Nothing chosen: said so, nothing sent.
      assert.deepEqual(await submit(async () => Response.json({})), []);
      assert.equal(shown("alert"), words.pick);

      // A photo taken, then sent.
      const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "photo.jpg", { type: "image/jpeg" });
      (hostElements(form.tree).filter((e) => e.type === "input")[1].props.onChange as (e: unknown) => void)({ target: { files: [photo] } });
      form.rerender();
      assert.match(textOf(form.tree), new RegExp(`photo\\.jpg`));

      const refusals: Array<[string, number]> = [
        ["too_large", 413], ["unsupported", 422], ["truncated", 422], ["no_file", 400], ["conflict", 409], ["storage", 502], ["rate_limited", 429],
        ["bad_form", 400], ["unauthenticated", 401],
      ];
      for (const [code, status] of refusals) {
        const sent = await submit(async () => Response.json({ error: code }, { status }));
        assert.equal(sent.length, 1);
        const expected = words.errors[code] ?? words.errors.unknown;
        assert.equal(shown("alert"), expected, `${locale}: ${code}`);
      }
      await submit(async () => { throw new Error("offline"); });
      assert.equal(shown("alert"), words.errors.unknown, `${locale}: no network`);

      // What the route reads: purpose, participantId, programmeId and the file.
      const sent = await submit(async () => Response.json({ consentId: "c", fileId: "f" }, { status: 201 }));
      assert.equal(sent[0].url, "/api/documents");
      assert.equal(sent[0].init.method, "POST");
      const body = sent[0].init.body as FormData;
      assert.deepEqual([body.get("purpose"), body.get("participantId"), body.get("programmeId")], ["consent", PARTICIPANT, ASCEND]);
      assert.equal((body.get("file") as File).name, "photo.jpg");
      assert.equal(shown("status"), words.done);
    }
    assert.equal(refreshed.length, 3, "the page is refreshed after each success, so the status replaces the form");
  } finally {
    globalThis.fetch = realFetch;
    AppRouterContext._currentValue = before;
  }
});

test("an admin's upload form names the programmes to choose from and posts the one chosen; hers is for one programme and shows no picker", { skip }, async () => {
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
  const { ConsentUpload } = await upload();
  const PARTICIPANT = "11111111-1111-4111-8111-111111111111";
  const OTHER = "22222222-2222-4222-8222-222222222222";
  const realFetch = globalThis.fetch;
  const before = AppRouterContext._currentValue;
  AppRouterContext._currentValue = { refresh: () => undefined };
  try {
    for (const locale of ["en", "hi", "bo"] as const) {
      const words = (loadMessages(locale).programmes as unknown as { client: { consent: Record<string, string> } }).client.consent;
      const sent: FormData[] = [];
      globalThis.fetch = (async (_url: unknown, init: RequestInit) => (sent.push(init.body as FormData), Response.json({ consentId: "c", fileId: "f" }, { status: 201 }))) as typeof fetch;
      const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "paper.jpg", { type: "image/jpeg" });
      const submit = async (form: ReturnType<typeof mount>) => {
        (hostElements(form.tree).filter((e) => e.type === "input")[0].props.onChange as (e: unknown) => void)({ target: { files: [photo] } });
        form.rerender();
        const f = hostElements(form.tree).find((e) => e.type === "form")!;
        await (f.props.onSubmit as (e: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} });
      };

      const choosing = mount(ConsentUpload, { participantId: PARTICIPANT, programmes: [{ id: ASCEND, name: "ASCEND" }, { id: OTHER, name: "Other programme" }] }, { intl: locale });
      const select = hostElements(choosing.tree).find((e) => e.type === "select")!;
      assert.ok(select, `${locale}: a picker`);
      assert.deepEqual(hostElements(choosing.tree).filter((e) => e.type === "option").map((o) => [o.props.value, textOf(o)]), [[ASCEND, "ASCEND"], [OTHER, "Other programme"]]);
      assert.ok(textOf(choosing.tree).includes(words.programme), `${locale}: its label`);
      await submit(choosing);
      assert.equal(sent.at(-1)!.get("programmeId"), ASCEND, "the first is chosen until another is");
      (select.props.onChange as (e: unknown) => void)({ target: { value: OTHER } });
      choosing.rerender();
      await submit(choosing);
      assert.deepEqual([sent.at(-1)!.get("participantId"), sent.at(-1)!.get("programmeId")], [PARTICIPANT, OTHER], `${locale}: the one chosen`);

      const fixed = mount(ConsentUpload, { participantId: PARTICIPANT, programmeId: ASCEND }, { intl: locale });
      assert.equal(hostElements(fixed.tree).filter((e) => e.type === "select").length, 0, `${locale}: no picker for her own`);
      await submit(fixed);
      assert.equal(sent.at(-1)!.get("programmeId"), ASCEND);
    }
  } finally {
    globalThis.fetch = realFetch;
    AppRouterContext._currentValue = before;
  }
});
