// An ASCEND participant's admin page and the login link on it (spec 172, AS-06):
// /admin/programmes/participants/[id] and its action, against Postgres.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - programme admins and super admins open the page; every other role is
//     sent to /forbidden, a signed-out visitor to /login, and a malformed or
//     unknown id is a 404; opening it is an audited read of personal data;
//   - it shows her profile, her login (or the form that links one, or the
//     chip that says the linked one is deleted, inactive or an admin's), each
//     enrolment with its cohort and dates, and the state of her consent in each
//     programme she is enrolled in -- the rule progress.ts consents() reads;
//   - where she has no valid consent form (none, rejected, withdrawn, erased)
//     an admin may upload a paper one, whether or not she has a login: recorded
//     and audited as the participant's own hand-in is (FLOW-6);
//   - linking is a compare-and-set written with its audit row in ONE
//     transaction: a participant who already has a login, a login another
//     participant holds, and an admin's, an observer's, a mentor's, an inactive
//     or a deleted login are each refused in words, and nothing is written;
//   - the entry points -- the cohort roster's names, the data table's "Open" --
//     lead to it; every word of it is in English, Hindi and Bhoti.
//
// Executed: the real page and server action as a signed-in user.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import "./_ui.js";
import { render, withAppRouter, request, openingTags, attr, decodeEntities, elements, stubSupabaseServer, webRequire } from "./_ui.js";
import { signIn, outcome, form, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { startFakeStorage } from "./_storage.js";
import { day, trainingWorld } from "./_training-admin-world.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { REF_OPTION_LIMIT } from "../../apps/web/src/admin/references.ts";
import { INTL_LOCALE, loadMessages } from "../../apps/web/src/i18n/config.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const ASCEND = "00000000-0000-0000-0000-000000000102";
const DOC = readFileSync(new URL("../../docs/audit-actions.md", import.meta.url), "utf8");
const pagePath = "../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]";
const importPage = () => import(`${pagePath}/page.tsx`);
const importActions = () => import(`${pagePath}/actions.ts`);

const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
/** The metadata keys docs/audit-actions.md names for `action`. */
function documentedKeys(action: string): { keys: Set<string>; line: string } {
  const line = DOC.split("\n").find((l) => l.startsWith(`| \`${action}\` |`));
  assert.ok(line, `${action} is not in docs/audit-actions.md`);
  const cell = line.split("|").slice(1, -1)[2]!;
  return { keys: new Set([...cell.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)`/g)].map((m) => m[1]!)), line };
}

type Who = { id: string; role: string };

/** The page as `who` sees it, or how it ended. */
async function open(who: Who | null, id: string, searchParams: Record<string, string> = {}) {
  const { default: Page } = await importPage();
  signIn(who);
  return outcome(async () => String(await render(withAppRouter(await Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(searchParams) })))));
}
const html = (o: Awaited<ReturnType<typeof open>>): string => {
  assert.equal(o.kind, "returned", JSON.stringify(o));
  return (o as { value: string }).value;
};

/** `by`'s audit rows for the participant once the voided recordAudit() insert has landed. */
async function auditRows(f: Fixture, action: string, entityId: string, by: string) {
  let rows: Array<{ entity_type: string; metadata: Record<string, unknown> }> = [];
  for (let i = 0; i < 40 && rows.length === 0; i++) {
    rows = (await f.c.query(`SELECT entity_type, metadata FROM audit_log WHERE action = $1 AND entity_id = $2 AND user_id = $3`, [action, entityId, by])).rows;
    if (rows.length === 0) await new Promise((r) => setTimeout(r, 100));
  }
  return rows;
}

/** Her logins let go, so the fixture can delete the accounts before the participants that hold them. */
const release = (c: Fixture["c"], t: string) => c.query(`UPDATE ascend_participants SET user_id = NULL WHERE full_name LIKE $1`, [`% ${t}`]);

/** The world: a tracking programme with two cohorts, a placed district, logins of every role. */
async function world(f: Fixture, t: string) {
  const w = await trainingWorld(f, t);
  const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
  await f.c.query(`UPDATE districts SET state_id = $2 WHERE id = $1`, [w.district, state]);
  f.defer(`UPDATE districts SET state_id = NULL WHERE id = $1`, [w.district]);
  const login = (role: string, label: string, extra = "") => f.user(role, label).then(async (id) => (extra && (await f.c.query(`UPDATE users SET ${extra} WHERE id = $1`, [id])), id));
  return { ...w, state, login };
}

test("an admin sees the profile, login, enrolments and consent; every other role is refused; opening it is an audited read", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("apd-page");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const dolmaLogin = await w.login("member", "dolma");
      const dolma = await f.row("ascend_participants", {
        user_id: dolmaLogin,
        full_name: `Dolma ${t}`,
        hindi_name: "डोल्मा",
        phone: "+919876543210",
        institution_kind: "school",
        school_id: w.school,
        zone_id: w.zone,
        district_id: w.district,
        state_id: w.state,
        designation: `Principal ${t}`,
        designation_detail: "Govt High School",
        role_joined_year: 2015,
        expected_retirement_year: 2040,
        leadership_years: 8,
        preferred_training_language: "hi",
      });
      const earlier = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.otherCohort, ascend_participant_id: dolma, status: "completed", enrolled_on: "2026-01-10", ended_on: "2026-03-01" });
      const current = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: dolma, enrolled_on: "2026-04-05" });
      const file = (n: number) => f.row("files", { bucket: "documents", object_key: `consent/${t}/${n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [dolma]);
      const replaced = await f.row("consent_documents", { participant_id: dolma, file_id: await file(1), status: "superseded" });
      await f.row("consent_documents", { participant_id: dolma, file_id: await file(2), status: "verified", reviewed_at: new Date(), supersedes_id: replaced });

      const intl = INTL_LOCALE.en;
      const date = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: "Asia/Kolkata" });
      const admin = { id: w.admin, role: "programme_admin" };
      const page = html(await open(admin, dolma));
      const plain = text(page);

      // Profile.
      for (const shown of [`Dolma ${t}`, "डोल्मा", "+919876543210", `S ${t}`, `Z ${t}`, `D ${t}`, `State ${t}`, `Principal ${t} · Govt High School`, "2015", "2040", "Hindi"]) {
        assert.ok(plain.includes(shown), `the profile shows ${shown}`);
      }
      assert.match(plain, /Works at a school on the roster/);
      assert.match(plain, /Active Yes/);
      // Login: her name and address, and no form to link another.
      assert.ok(plain.includes(`dolma ${t}`) && plain.includes(`dolma.${t}@example.test`), "her login's name and email");
      assert.ok(!page.includes('name="userId"'), "a linked participant has no link form");
      // Enrolments: each with its cohort (linked), status and dates.
      assert.deepEqual(new Set(openingTags(page, "li").map((li) => attr(li, "data-enrolment-id")).filter(Boolean)), new Set([earlier, current]));
      const hrefs = openingTags(page, "a").map((a) => attr(a, "href"));
      assert.ok(hrefs.includes(`/admin/programmes/cohorts/${w.cohort}`) && hrefs.includes(`/admin/programmes/cohorts/${w.otherCohort}`), "each cohort links to its page");
      assert.ok(plain.includes(`Enrolled on ${date("2026-01-10")} · ended on ${date("2026-03-01")}`), "the closed enrolment's dates");
      assert.ok(plain.includes(`Enrolled on ${date("2026-04-05")}`) && plain.includes("Completed") && plain.includes("Active"), "the open one and both statuses");
      // Consent: the current form's state (the replaced one is not current), a link to the consent page, no file.
      // (Her one valid form has no programme: it is the general consent, which counts in the programme she is in.)
      assert.match(page, /data-consent="verified"/);
      assert.ok(plain.includes(`Consent Tracking ${t} Verified`) && !plain.includes("Replaced"));
      assert.ok(!page.includes("data-consent-upload"), "a valid form is not replaced from here");
      assert.ok(hrefs.includes("/admin/programmes/consent"));
      assert.ok(!page.includes("/api/documents/"), "the form itself is not streamed here");

      // A super admin as well.
      assert.equal((await open({ id: w.sadmin, role: "super_admin" }, dolma)).kind, "returned");
      // The page writes its audit row without waiting for it: let hers land, or it counts as a refused visit's below.
      assert.equal((await auditRows(f, "ascend_participants.view", dolma, w.sadmin)).length, 1);

      // Opening it was recorded, once per render by the admin, with only the route.
      const reads = await auditRows(f, "ascend_participants.view", dolma, w.admin);
      assert.equal(reads.length, 1);
      assert.equal(reads[0]!.entity_type, "ascend_participant");
      assert.deepEqual(reads[0]!.metadata, { route: "/admin/programmes/participants/[id]" });
      const doc = documentedKeys("ascend_participants.view");
      assert.ok(doc.line.includes("`ascend_participant`") && doc.keys.has("route"), "docs/audit-actions.md says this page writes it");

      // Nobody else: refused, and nothing is read or recorded.
      const before = (await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'ascend_participants.view' AND entity_id = $1`, [dolma])).rows[0].n;
      for (const [role, label] of [["teacher", "t"], ["member", "m"], ["observer", "o"], ["mentor", "mn"]] as const) {
        assert.deepEqual(await open({ id: await w.login(role, label), role }, dolma), { kind: "redirect", location: "/forbidden" }, role);
      }
      assert.deepEqual(await open(null, dolma), { kind: "redirect", location: "/login" });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'ascend_participants.view' AND entity_id = $1`, [dolma])).rows[0].n, before, "a refused visit is not a read");

      // A malformed or unknown id is a record that does not exist.
      assert.deepEqual(await open(admin, "not-a-uuid"), { kind: "notFound" });
      assert.deepEqual(await open(admin, randomUUID()), { kind: "notFound" });
    } finally {
      signIn(null);
      await release(c, t);
      await f.cleanup();
    }
  });
});

test("a participant with nothing yet: no login, no enrolment, no consent; the entry points lead to her page", { skip }, async () => {
  const cohortPage = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
  await withClient(async (c) => {
    const t = tag("apd-bare");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const bare = await f.row("ascend_participants", { full_name: `Bare ${t}`, institution_kind: "na" });
      const admin = { id: w.admin, role: "programme_admin" };
      const page = html(await open(admin, bare));
      const plain = text(page);
      assert.ok(plain.includes(msg("en", "admin.ascendParticipant.login.none")));
      assert.ok(plain.includes(msg("en", "admin.ascendParticipant.enrolments.none")));
      assert.match(page, /data-consent="none"/);
      assert.ok(plain.includes(msg("en", "admin.ascendParticipant.consent.none")));
      assert.ok(!page.includes("data-consent-upload"), "not enrolled anywhere: no programme to file a form under");
      assert.ok(plain.includes("Works at none"), "no school or institution: only the kind");
      // Linking lets a login into ASCEND: a super admin's (spec 175, D2). A programme admin reads that and sees no login.
      assert.ok(!page.includes('name="userId"') && plain.includes(msg("en", "admin.ascendParticipant.error.super_admin_only")), "no link form for a programme admin");
      assert.match(html(await open({ id: w.sadmin, role: "super_admin" }, bare)), /<select[^>]*name="userId"/, "the link form is offered to a super admin");

      // The cohort page: an ASCEND participant's name opens her page; an RTT teacher's is plain text.
      const teacher = await w.teacherOf("Stanzin");
      await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: bare });
      await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: teacher.teacher });
      signIn(admin);
      const cohort = String(((await outcome(async () => render(withAppRouter(await cohortPage.default({ params: Promise.resolve({ id: w.cohort }), searchParams: Promise.resolve({}) }))))) as { value: unknown }).value);
      const links = openingTags(cohort, "a").map((a) => attr(a, "href"));
      assert.ok(links.includes(`/admin/programmes/participants/${bare}`), "her name links to her page");
      assert.equal(links.filter((h) => h?.startsWith("/admin/programmes/participants/")).length, 1, "and only hers");
      assert.ok(text(cohort).includes(teacher.name), "the teacher is still listed");

      // The data table's row link, labelled in every language.
      const e = ADMIN_ENTITIES["ascend-participants"]!;
      assert.deepEqual(e.rowLinks?.map((l) => [l.key, l.href({ id: bare })]), [["open", `/admin/programmes/participants/${bare}`]]);
      for (const locale of ["en", "hi", "bo"] as const) msg(locale, "adminData.entities.ascend-participants.actions.open");
    } finally {
      signIn(null);
      await release(c, t);
      await f.cleanup();
    }
  });
});

test("linking a login: a compare-and-set audited in the same transaction; each refusal is said in words and writes nothing", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("apd-link");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const free = await w.login("member", "free");
      const freeTeacher = await w.login("teacher", "freeteacher");
      const observer = await w.login("observer", "observer");
      const mentor = await w.login("mentor", "mentor");
      const inactive = await w.login("member", "inactive", "active = false");
      const deleted = await w.login("member", "deleted", "deleted_at = now()");
      const heldElsewhere = await w.login("member", "held");
      await f.row("ascend_participants", { full_name: `Holder ${t}`, institution_kind: "na", user_id: heldElsewhere });
      const dolma = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const admin = { id: w.sadmin, role: "super_admin" };
      const PAGE = `/admin/programmes/participants/${dolma}`;
      const { linkLoginAction } = await importActions();
      const link = (userId: string, who: Who = admin, participantId = dolma) => {
        signIn(who);
        return outcome(() => linkLoginAction(form({ participantId, userId })));
      };
      const userOf = async (id = dolma) => (await c.query(`SELECT user_id, updated_at FROM ascend_participants WHERE id = $1`, [id])).rows[0];
      const linkedRows = async (id = dolma) => (await c.query(`SELECT user_id FROM audit_log WHERE action = 'ascend_participant.login_linked' AND entity_id = $1`, [id])).rows;
      const nothingWritten = async () => {
        assert.equal((await userOf()).user_id, null);
        assert.equal((await linkedRows()).length, 0);
      };

      // The picker offers active, undeleted member and teacher logins that nobody holds, and no others.
      const options = new Set(openingTags(html(await open(admin, dolma)), "option").map((o) => attr(o, "value")));
      for (const id of [free, freeTeacher]) assert.ok(options.has(id), "a free member or teacher login is offered");
      for (const id of [w.admin, w.sadmin, observer, mentor, inactive, deleted, heldElsewhere]) assert.ok(!options.has(id), "no other login is offered");

      // The server re-checks all of it, whatever the form posted.
      assert.deepEqual(await link(w.admin), { kind: "redirect", location: `${PAGE}?error=bad_login` }, "an admin's login");
      assert.deepEqual(await link(w.sadmin), { kind: "redirect", location: `${PAGE}?error=bad_login` });
      for (const id of [observer, mentor, inactive, deleted, randomUUID()]) {
        assert.deepEqual(await link(id), { kind: "redirect", location: `${PAGE}?error=bad_login` });
      }
      assert.deepEqual(await link(heldElsewhere), { kind: "redirect", location: `${PAGE}?error=login_taken` });
      assert.deepEqual(await link("nonsense"), { kind: "redirect", location: `${PAGE}?error=invalid` });
      assert.deepEqual(await outcome(() => linkLoginAction(form({ participantId: "nonsense", userId: free }))), { kind: "redirect", location: "/admin/programmes" });
      assert.deepEqual(await link(free, { id: free, role: "member" }), { kind: "redirect", location: "/forbidden" });
      assert.deepEqual(await link(free, { id: freeTeacher, role: "teacher" }), { kind: "redirect", location: "/forbidden" });
      assert.deepEqual(await link(free, { id: observer, role: "observer" }), { kind: "redirect", location: "/forbidden" });
      assert.deepEqual(await link(free, { id: mentor, role: "mentor" }), { kind: "redirect", location: "/forbidden" });
      await nothingWritten();
      const gone = randomUUID();
      assert.deepEqual(await link(free, admin, gone), { kind: "redirect", location: `/admin/programmes/participants/${gone}?error=not_found` });
      assert.deepEqual(await open(admin, gone, { error: "not_found" }), { kind: "notFound" }, "and that page is a 404");

      // The audit row and the link are one transaction: when the row cannot be written, the link is rolled back.
      const faulted = await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'ascend_participant.login_linked' AND NEW.entity_id = '${dolma}'`, () => link(free));
      assert.deepEqual(faulted, { kind: "redirect", location: `${PAGE}?error=failed` });
      await nothingWritten();

      // The link: the login, who did it, when -- and one audit row.
      const unlinkedAt = (await userOf()).updated_at as Date;
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(await link(free), { kind: "redirect", location: `${PAGE}?done=linked` });
      const after = await userOf();
      assert.equal(after.user_id, free);
      assert.ok(after.updated_at > unlinkedAt, "the profile is stamped");
      const rows = (await c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE action = 'ascend_participant.login_linked' AND entity_id = $1`, [dolma])).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].user_id, w.sadmin);
      assert.equal(rows[0].entity_type, "ascend_participant");
      assert.deepEqual(rows[0].metadata, { linkedUserId: free });
      const doc = documentedKeys("ascend_participant.login_linked");
      assert.deepEqual([...doc.keys].sort(), Object.keys(rows[0].metadata).sort(), "the documented keys are the written ones");
      assert.ok(doc.line.includes("`ascend_participant`"));
      const done = text(html(await open(admin, dolma, { done: "linked" })));
      assert.ok(done.includes(msg("en", "admin.ascendParticipant.done.linked")));
      assert.ok(done.includes(`free.${t}@example.test`), "the page now shows the login");

      // A second attempt -- another login, or the same one again -- is refused, and changes nothing.
      for (const id of [freeTeacher, free]) {
        assert.deepEqual(await link(id), { kind: "redirect", location: `${PAGE}?error=already_linked` });
      }
      assert.equal((await userOf()).user_id, free);
      assert.equal((await linkedRows()).length, 1);

      // Her login now belongs to her: a second participant cannot take it.
      const tsering = await f.row("ascend_participants", { full_name: `Tsering ${t}`, institution_kind: "na" });
      assert.deepEqual(await link(free, admin, tsering), { kind: "redirect", location: `/admin/programmes/participants/${tsering}?error=login_taken` });

      // Two administrators at once, two logins for one participant: one claims her, the other is told.
      const [raceA, raceB] = [await w.login("member", "race-a"), await w.login("teacher", "race-b")];
      const [a, b] = await Promise.all([link(raceA, admin, tsering), link(raceB, admin, tsering)]);
      const results = [a, b].map((o) => (o.kind === "redirect" ? o.location.slice(o.location.indexOf("?")) : o.kind)).sort();
      assert.deepEqual(results, ["?done=linked", "?error=already_linked"], "exactly one claims her");
      assert.equal((await linkedRows(tsering)).length, 1);

      // The same login for two participants at once: the unique index lets one in.
      const shared = await w.login("member", "shared");
      const p1 = await f.row("ascend_participants", { full_name: `One ${t}`, institution_kind: "na" });
      const p2 = await f.row("ascend_participants", { full_name: `Two ${t}`, institution_kind: "na" });
      const [x, y] = await Promise.all([link(shared, admin, p1), link(shared, admin, p2)]);
      const outcomes = [x, y].map((o) => (o.kind === "redirect" ? o.location.slice(o.location.indexOf("?")) : o.kind)).sort();
      assert.deepEqual(outcomes, ["?done=linked", "?error=login_taken"], "exactly one holds the login");
      assert.equal((await linkedRows(p1)).length + (await linkedRows(p2)).length, 1);

      // Nobody else links: a programme admin is refused in words, and nothing is written (spec 175, D2).
      const kept = await f.row("ascend_participants", { full_name: `Kept ${t}`, institution_kind: "na" });
      const padmin = { id: w.admin, role: "programme_admin" };
      assert.deepEqual(await link(await w.login("teacher", "kept"), padmin, kept), { kind: "redirect", location: `/admin/programmes/participants/${kept}?error=super_admin_only` });
      assert.equal((await userOf(kept)).user_id, null);
    } finally {
      signIn(null);
      await release(c, t);
      await f.cleanup();
    }
  });
});

test("past the list's limit a login is given by its id, never picked from a cut list", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("apd-many");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      // More free member logins than a list holds, whatever else the database has.
      const { rows: bulk } = await c.query(
        `INSERT INTO users (id, email, name, role, active, default_locale)
         SELECT gen_random_uuid(), 'bulk-' || n || '-' || $1 || '@example.test', 'Bulk ' || n || ' ' || $1, 'member', true, 'en' FROM generate_series(1, $2::int) n
         RETURNING id`,
        [t, REF_OPTION_LIMIT + 1],
      );
      f.defer(`DELETE FROM users WHERE email LIKE $1`, [`bulk-%-${t}@example.test`]);
      const dolma = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const admin = { id: w.sadmin, role: "super_admin" };
      const page = html(await open(admin, dolma));
      assert.equal(openingTags(page, "select").filter((tg) => attr(tg, "name") === "userId").length, 0, "no list that would leave logins out");
      assert.equal(openingTags(page, "input").filter((tg) => attr(tg, "name") === "userId").length, 1, "a box for the login's id");
      // The id box links like the list: the action checks the login itself.
      signIn(admin);
      const { linkLoginAction } = await importActions();
      const done = await outcome(() => linkLoginAction(form({ participantId: dolma, userId: bulk[REF_OPTION_LIMIT].id })));
      assert.deepEqual(done, { kind: "redirect", location: `/admin/programmes/participants/${dolma}?done=linked` });
    } finally {
      signIn(null);
      await release(c, t);
      await f.cleanup();
    }
  });
});

test("every refusal is worded on the page, in English, Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("apd-i18n");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      await w.login("member", "free");
      const dolma = await f.row("ascend_participants", { full_name: `Dolma ${t}`, hindi_name: "डोल्मा", institution_kind: "na" });
      await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: dolma });
      const admin = { id: w.sadmin, role: "super_admin" };
      const errors = ["invalid", "already_linked", "bad_login", "login_taken", "failed", "super_admin_only"];
      for (const locale of ["en", "hi", "bo"] as const) {
        request.locale = locale;
        const page = text(html(await open(admin, dolma)));
        for (const key of ["eyebrow", "profile", "login.title", "login.none", "login.help", "login.pick", "login.submit", "enrolments.title", "consent.title", "consent.none", "consent.review", "consent.uploadTitle", "consent.uploadHelp"]) {
          assert.ok(page.includes(msg(locale, `admin.ascendParticipant.${key}`)), `${locale}: ${key}`);
        }
        assert.ok(page.includes(msg(locale, "admin.cohort.status.active")), `${locale}: the enrolment's status`);
        assert.ok(page.includes(msg(locale, "programmes.client.consent.programme")), `${locale}: the upload form's programme picker`);
        assert.ok(page.includes(msg(locale, "adminData.entities.ascend-participants.columns.phone")), `${locale}: a profile label`);
        assert.ok(page.includes("डोल्मा"), "her Hindi name, in every language");
        for (const error of errors) {
          const shown = text(html(await open(admin, dolma, { error })));
          assert.ok(shown.includes(msg(locale, `admin.ascendParticipant.error.${error}`)), `${locale}: ${error}`);
        }
        // Not a thing from the URL: an unknown code shows no message at all.
        const unknown = html(await open(admin, dolma, { error: "<b>injected</b>" }));
        assert.ok(!unknown.includes("injected"), `${locale}: nothing from the URL is shown`);
      }
    } finally {
      signIn(null);
      await release(c, t);
      await f.cleanup();
    }
  });
});

/** The programmes' consent chips on the page, by programme id. */
const chips = (page: string) => new Map(openingTags(page, "li").filter((li) => attr(li, "data-programme-id")).map((li) => [attr(li, "data-programme-id")!, attr(li, "data-consent")!]));
/** The programmes the upload form offers, or null when the page has no form. */
function offered(page: string): string[] | null {
  const at = page.indexOf("data-consent-upload");
  return at < 0 ? null : openingTags(page.slice(at, page.indexOf("</form>", at)), "option").map((o) => attr(o, "value")!);
}

test("a paper consent for someone with no login: offered where she has no valid form, recorded and audited like her own hand-in; the chips read as every other screen reads her consent", { skip }, async () => {
  const { POST } = await import("../../apps/web/src/app/api/documents/route.ts");
  const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
  const { consents } = await import("../../apps/web/src/lib/programmes/progress.ts");
  const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
  const webDb = (webRequire("@gml/db") as typeof import("@gml/db")).db;
  const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
  await withClient(async (c) => {
    const t = tag("apd-consent");
    const f = fixture(c, t);
    const storage = await startFakeStorage();
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const w = await world(f, t);
      const bare = await f.row("ascend_participants", { full_name: `Bare ${t}`, institution_kind: "na" });
      // Registered first, so they run last: her files once her consent rows are gone.
      f.defer(`DELETE FROM files WHERE object_key LIKE $1`, [`consent/${bare}/%`]);
      f.defer(`DELETE FROM consent_documents WHERE participant_id = $1`, [bare]);
      f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [bare]);
      const ascendCohort = await f.row("cohorts", { programme_id: ASCEND, code: `c${t.slice(-6)}`, label: `Asc ${t}` });
      await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: bare });
      await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: ascendCohort, ascend_participant_id: bare });
      const P = w.programme;
      const admin = { id: w.admin, role: "programme_admin" };
      const boss = { id: w.sadmin, role: "super_admin" };

      /** The page, checked against progress.ts consents() as well as against what the case expects. */
      const expectPage = async (chip: Record<string, string>, form: string[] | null, why: string) => {
        const page = html(await open(admin, bare));
        assert.deepEqual(chips(page), new Map(Object.entries(chip)), `${why}: the chips`);
        const read = await consents(webDb, [bare], [P, ASCEND]);
        for (const id of [P, ASCEND]) assert.equal(chips(page).get(id), read.get(`${bare}:${id}`)?.state ?? "none", `${why}: the page and consents() agree on ${id}`);
        assert.deepEqual(offered(page)?.sort() ?? null, form?.sort() ?? null, `${why}: the form`);
        return page;
      };
      const send = async (programmeId: string) => {
        signIn(admin);
        const fd = new FormData();
        fd.set("purpose", "consent");
        fd.set("participantId", bare);
        fd.set("programmeId", programmeId);
        fd.set("file", new Blob([PDF], { type: "application/pdf" }), "paper.pdf");
        const res = await POST(new Request("http://app.test/api/documents", { method: "POST", body: fd, headers: { host: "app.test" } }));
        assert.equal(res.status, 201, await res.clone().text());
        return ((await res.json()) as { consentId: string }).consentId;
      };
      const decide = async (who: Who, consentId: string, change: "verified" | "rejected" | "withdrawn" | "erased", note: string | null = null) =>
        assert.deepEqual(await changeConsent(who as never, consentId, change, note), { ok: true });

      // Nothing yet: both programmes offered, and the page says what it is for.
      const empty = await expectPage({ [P]: "none", [ASCEND]: "none" }, [P, ASCEND], "no consent");
      assert.ok(text(empty).includes(msg("en", "admin.ascendParticipant.consent.uploadTitle")));

      // An admin's upload: a received form in her name, uploaded by the admin, audited as the participant's own would be.
      const first = await send(P);
      const row = (await c.query(`SELECT status, programme_id, uploaded_by_user_id FROM consent_documents WHERE id = $1`, [first])).rows[0];
      assert.deepEqual([row.status, row.programme_id, row.uploaded_by_user_id], ["received", P, w.admin]);
      const logged = (await c.query(`SELECT user_id, metadata FROM audit_log WHERE action = 'consent.uploaded' AND entity_id = $1`, [first])).rows;
      assert.deepEqual(logged.map((r) => [r.user_id, r.metadata.participantId, r.metadata.programmeId]), [[w.admin, bare, P]]);
      await expectPage({ [P]: "received", [ASCEND]: "none" }, [ASCEND], "received: only the other programme is offered");

      // Rejected is not a valid form: offered again. Verified is: not offered. Withdrawn and erased are no consent.
      await decide(admin, first, "rejected", "Unsigned");
      await expectPage({ [P]: "rejected", [ASCEND]: "none" }, [P, ASCEND], "rejected");
      const second = await send(ASCEND);
      await decide(admin, second, "verified");
      await expectPage({ [P]: "rejected", [ASCEND]: "verified" }, [P], "verified");
      await decide(admin, second, "withdrawn");
      await expectPage({ [P]: "rejected", [ASCEND]: "none" }, [P, ASCEND], "withdrawn counts as no consent");
      await decide(boss, second, "erased");
      await expectPage({ [P]: "rejected", [ASCEND]: "none" }, [P, ASCEND], "erased counts as no consent");

      // A general consent (no programme) counts in every programme that has no valid form of its own; a rejected form does not outrank it.
      const file = await f.row("files", { bucket: "documents", object_key: `consent/${bare}/general.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await f.row("consent_documents", { participant_id: bare, file_id: file, status: "verified", reviewed_at: new Date() });
      await expectPage({ [P]: "verified", [ASCEND]: "verified" }, null, "a general consent");
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await release(c, t);
      await f.cleanup();
    }
  });
});

test("a linked login that is deleted, inactive or not a member's or teacher's says so", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("apd-problem");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const admin = { id: w.admin, role: "programme_admin" };
      const participant = async (name: string, role: string, extra = "") => {
        const login = await w.login(role, name, extra);
        return f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na", user_id: login });
      };
      const problems = (page: string) => elements(page, "p").find((p) => p.open.includes('data-testid="login-problems"'))!.text.replace(/\s+/g, " ").trim();
      const say = (locale: "en" | "hi" | "bo", ...keys: string[]) => keys.map((k) => msg(locale, `admin.ascendParticipant.login.problem.${k}`)).join("");

      const fine = await participant("fine", "member");
      const teacher = await participant("teacher", "teacher");
      const deleted = await participant("deleted", "member", "deleted_at = now()");
      const inactive = await participant("inactive", "teacher", "active = false");
      const boss = await participant("boss", "programme_admin");
      const mentor = await participant("mentor", "mentor");

      assert.equal(problems(html(await open(admin, fine))), "", "a member's");
      assert.equal(problems(html(await open(admin, teacher))), "", "a teacher's");
      assert.equal(problems(html(await open(admin, deleted))), say("en", "deleted"));
      assert.equal(problems(html(await open(admin, inactive))), say("en", "inactive"));
      assert.equal(problems(html(await open(admin, boss))), say("en", "wrongRole"));
      assert.equal(problems(html(await open(admin, mentor))), say("en", "wrongRole"));
      for (const locale of ["hi", "bo"] as const) {
        request.locale = locale;
        assert.equal(problems(html(await open(admin, deleted))), say(locale, "deleted"), locale);
        assert.equal(problems(html(await open(admin, inactive))), say(locale, "inactive"), locale);
        assert.equal(problems(html(await open(admin, boss))), say(locale, "wrongRole"), locale);
        for (const key of ["deleted", "inactive", "wrongRole"]) assert.notEqual(say(locale, key), say("en", key), `${locale}: ${key} is English`);
      }
    } finally {
      request.locale = "en";
      signIn(null);
      await release(c, t);
      await f.cleanup();
    }
  });
});
