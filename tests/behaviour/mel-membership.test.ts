// MEL M1: the Super Admin says whether an account is an ASCEND participant.
//
// Runs the real action and lib on the app's own pool; rows are committed, so
// every test removes what it made (enrolments, then profiles, then the rest).
// audit_log is append-only and stays, tagged by entity.
//
// What this pins:
//   - only a super_admin assigns or withdraws (programme_admin, teacher, member: refused),
//   - only an active, undeleted member or teacher login can be a participant,
//   - "Yes" never duplicates a profile or an enrolment, never name-matches, and a
//     profile is claimed once,
//   - "No" withdraws (reason + confirmation) and deletes nothing,
//   - "Yes" after "No" reopens the same row (no second row, no unique violation),
//   - an RTT teacher keeps her record, role and RTT enrolment through both,
//   - audit rows carry ids and codes, never a name or an e-mail,
//   - every message the action can show exists in the English bundle.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb, signIn, outcome, form } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { appDb } from "./_review-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const ASCEND = "00000000-0000-0000-0000-000000000102";
const RTT = "00000000-0000-0000-0000-000000000101";
const lib = () => import("../../apps/web/src/lib/mel/membership.ts");
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/users/membership-actions.ts");

type World = {
  f: Fixture;
  t: string;
  sa: { id: string; role: "super_admin" };
  cohortA: string;
  cohortB: string;
  closed: string;
  /** a member login with a name, no profile */
  member: () => Promise<string>;
  /** removes the enrolments and profile a login got through the lib */
  scrub: (userId: string) => void;
};

async function world(c: import("pg").Client, label: string): Promise<World> {
  const t = tag(label);
  const f = fixture(c, t);
  const sa = { id: await f.user("super_admin", "sa"), role: "super_admin" as const };
  const mkCohort = (suffix: string, status: string) =>
    f.row("cohorts", { programme_id: ASCEND, code: `${suffix}${t.slice(-6)}`, label: `${suffix} ${t}`, status });
  const cohortA = await mkCohort("a", "running");
  const cohortB = await mkCohort("b", "planned");
  const closed = await mkCohort("x", "closed");
  let n = 0;
  return {
    f,
    t,
    sa,
    cohortA,
    cohortB,
    closed,
    member: async () => {
      const id = await f.user("member", `m${++n}`);
      await c.query(`UPDATE users SET name = $2 WHERE id = $1`, [id, `Name${n} ${t}`]);
      return id;
    },
    scrub: (userId) => {
      // Deferred statements run last-registered first: the profile's delete is registered first so the enrolments go before it.
      f.defer(`DELETE FROM ascend_participants WHERE user_id = $1`, [userId]);
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id IN (SELECT id FROM ascend_participants WHERE user_id = $1)`, [userId]);
    },
  };
}

const counts = async (c: import("pg").Client, userId: string) => {
  const p = await c.query(`SELECT id, active, full_name, institution_kind FROM ascend_participants WHERE user_id = $1`, [userId]);
  const e = await c.query(
    `SELECT e.id, e.status, e.cohort_id, e.ended_on, e.status_reason FROM programme_enrolments e
       JOIN ascend_participants p ON p.id = e.ascend_participant_id WHERE p.user_id = $1 AND e.programme_id = $2`,
    [userId, ASCEND],
  );
  return { profiles: p.rows, enrolments: e.rows };
};

test("Yes makes one profile and one enrolment, once, and leaves the login alone", { skip }, async () => {
  const { assignAscend } = await lib();
  await withClient(async (c) => {
    const w = await world(c, "mel-yes");
    try {
      const user = await w.member();
      w.scrub(user);
      const before = (await c.query(`SELECT role, active, email FROM users WHERE id = $1`, [user])).rows[0];

      assert.deepEqual(await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null }), { ok: true, outcome: "assigned" });
      let now = await counts(c, user);
      assert.equal(now.profiles.length, 1);
      assert.equal(now.enrolments.length, 1);
      assert.equal(now.enrolments[0].status, "active");
      assert.equal(now.enrolments[0].cohort_id, w.cohortA);
      assert.equal(now.profiles[0].institution_kind, "na");
      const username = async () => (await c.query(`SELECT access_id FROM ascend_participants WHERE user_id = $1`, [user])).rows[0].access_id;
      const given = await username();
      assert.match(given, /^[a-z]+-\d{3}$/, "a username on this path too");

      // Asking again changes nothing and does not duplicate.
      assert.deepEqual(await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null }), { ok: true, outcome: "unchanged" });
      now = await counts(c, user);
      assert.equal(now.profiles.length, 1);
      assert.equal(now.enrolments.length, 1);
      assert.equal(await username(), given);

      const after = (await c.query(`SELECT role, active, email FROM users WHERE id = $1`, [user])).rows[0];
      assert.deepEqual(after, before, "her login, role and e-mail are untouched");

      // Another cohort is refused: move her from the cohort page, not here.
      const other = await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortB, linkProfileId: null });
      assert.equal(other.ok, false);
      assert.equal((other as { error: string }).error, "other_cohort");
      assert.equal((await counts(c, user)).enrolments.length, 1);
    } finally {
      await w.f.cleanup();
    }
  });
});

test("Yes links the profile an admin names, once, and never matches by name", { skip }, async () => {
  const { assignAscend } = await lib();
  await withClient(async (c) => {
    const w = await world(c, "mel-link");
    try {
      const first = await w.member();
      const second = await w.member();
      const named = await w.f.row("ascend_participants", { full_name: `Roster ${w.t}`, institution_kind: "na" });
      // A roster row whose name equals the login's name: must NOT be taken by the name.
      const sameName = await w.f.row("ascend_participants", { full_name: `Name1 ${w.t}`, institution_kind: "na" });
      w.scrub(first);
      w.scrub(second);

      assert.deepEqual(await assignAscend(appDb(), w.sa, { userId: first, cohortId: w.cohortA, linkProfileId: named }), { ok: true, outcome: "assigned" });
      assert.equal((await c.query(`SELECT user_id FROM ascend_participants WHERE id = $1`, [named])).rows[0].user_id, first);
      assert.equal((await counts(c, first)).profiles.length, 1, "no second profile for her");

      // The same profile cannot be claimed by another login.
      const taken = await assignAscend(appDb(), w.sa, { userId: second, cohortId: w.cohortA, linkProfileId: named });
      assert.deepEqual(taken, { ok: false, error: "profile_taken", values: undefined });
      assert.equal((await c.query(`SELECT user_id FROM ascend_participants WHERE id = $1`, [named])).rows[0].user_id, first, "still the first login's");
      assert.equal((await counts(c, second)).profiles.length, 0, "the refused attempt left nothing behind");

      // No link named: a minimal profile is made, the same-name roster row stays unlinked.
      assert.deepEqual(await assignAscend(appDb(), w.sa, { userId: second, cohortId: w.cohortA, linkProfileId: null }), { ok: true, outcome: "assigned" });
      assert.equal((await c.query(`SELECT user_id FROM ascend_participants WHERE id = $1`, [sameName])).rows[0].user_id, null);
    } finally {
      await w.f.cleanup();
    }
  });
});

test("only a super admin assigns or withdraws; only an active member or teacher login can be a participant", { skip }, async () => {
  const { assignAscend, withdrawAscend } = await lib();
  await withClient(async (c) => {
    const w = await world(c, "mel-roles");
    try {
      const user = await w.member();
      w.scrub(user);
      const pa = { id: await w.f.user("programme_admin", "pa"), role: "programme_admin" as const };
      const teacherActor = { id: await w.f.user("teacher", "tt"), role: "teacher" as const };
      for (const who of [pa, teacherActor, { id: user, role: "member" as const }]) {
        assert.deepEqual(await assignAscend(appDb(), who, { userId: user, cohortId: w.cohortA, linkProfileId: null }), { ok: false, error: "forbidden" });
        assert.deepEqual(await withdrawAscend(appDb(), who, { userId: user, reason: "x", confirm: true }), { ok: false, error: "forbidden" });
      }
      assert.equal((await counts(c, user)).profiles.length, 0, "refusals wrote nothing");

      // Logins that may not become participants: mentor, administrators, observer, deactivated, deleted.
      for (const role of ["mentor", "programme_admin", "super_admin", "observer"]) {
        const login = await w.f.user(role, `r-${role}`);
        const res = await assignAscend(appDb(), w.sa, { userId: login, cohortId: w.cohortA, linkProfileId: null });
        assert.equal((res as { error?: string }).error, "bad_login", `${role} must be refused`);
        assert.equal((await counts(c, login)).profiles.length, 0);
      }
      const off = await w.member();
      await c.query(`UPDATE users SET active = false WHERE id = $1`, [off]);
      assert.equal(((await assignAscend(appDb(), w.sa, { userId: off, cohortId: w.cohortA, linkProfileId: null })) as { error?: string }).error, "bad_login");
      const gone = await w.member();
      await c.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [gone]);
      assert.equal(((await assignAscend(appDb(), w.sa, { userId: gone, cohortId: w.cohortA, linkProfileId: null })) as { error?: string }).error, "bad_login");

      // Cohorts that are not ASCEND's or are closed; malformed ids.
      const rttCohort = (await c.query(`SELECT id FROM cohorts WHERE programme_id = $1 LIMIT 1`, [RTT])).rows[0]?.id as string | undefined;
      if (rttCohort) {
        assert.equal(((await assignAscend(appDb(), w.sa, { userId: user, cohortId: rttCohort, linkProfileId: null })) as { error?: string }).error, "bad_cohort");
      }
      assert.equal(((await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.closed, linkProfileId: null })) as { error?: string }).error, "bad_cohort");
      assert.equal(((await assignAscend(appDb(), w.sa, { userId: "nope", cohortId: w.cohortA, linkProfileId: null })) as { error?: string }).error, "invalid");
      assert.equal((await counts(c, user)).profiles.length, 0);

      // A deactivated profile is never silently reactivated.
      const dormant = await w.f.row("ascend_participants", { full_name: `Dormant ${w.t}`, institution_kind: "na", user_id: user, active: false });
      void dormant;
      w.scrub(user);
      assert.equal(((await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null })) as { error?: string }).error, "profile_inactive");
      assert.equal((await counts(c, user)).enrolments.length, 0);
    } finally {
      await w.f.cleanup();
    }
  });
});

test("No withdraws with a reason and a confirmation and deletes nothing; Yes after No reopens the same row", { skip }, async () => {
  const { assignAscend, withdrawAscend } = await lib();
  await withClient(async (c) => {
    const w = await world(c, "mel-no");
    try {
      const user = await w.member();
      w.scrub(user);
      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: user, reason: "left", confirm: true }), { ok: true, outcome: "notEnrolled" }, "not a participant: nothing to do");
      await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null });
      const profileId = (await counts(c, user)).profiles[0].id as string;
      const enrolmentId = (await counts(c, user)).enrolments[0].id as string;

      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: user, reason: "   ", confirm: true }), { ok: false, error: "reason_required" });
      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: user, reason: "x".repeat(241), confirm: true }), { ok: false, error: "reason_required" });
      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: user, reason: "Left the cohort", confirm: false }), { ok: false, error: "confirm_required" });
      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: w.sa.id, reason: "Left", confirm: true }), { ok: false, error: "own_enrolment" });
      assert.equal((await counts(c, user)).enrolments[0].status, "active", "nothing happened yet");

      // Her consent and submissions must survive: give her a received consent form.
      const file = await w.f.row("files", { bucket: "documents", object_key: `consent/${w.t}/a.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const consent = await w.f.row("consent_documents", { participant_id: profileId, file_id: file, status: "received" });
      void consent;

      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: user, reason: "  Left   the cohort ", confirm: true }), { ok: true, outcome: "withdrawn" });
      let now = await counts(c, user);
      assert.equal(now.profiles.length, 1, "the profile stays");
      assert.equal(now.profiles[0].active, true);
      assert.equal(now.enrolments.length, 1, "the enrolment row stays");
      assert.equal(now.enrolments[0].status, "withdrawn");
      assert.equal(now.enrolments[0].status_reason, "Left the cohort");
      assert.ok(now.enrolments[0].ended_on);
      assert.equal((await c.query(`SELECT status FROM consent_documents WHERE participant_id = $1`, [profileId])).rows[0].status, "received", "consent untouched");

      // Asking again is harmless.
      assert.deepEqual(await withdrawAscend(appDb(), w.sa, { userId: user, reason: "again", confirm: true }), { ok: true, outcome: "notEnrolled" });

      // Yes after No: the same enrolment row is reopened, in the same cohort; no second row, no 23505.
      assert.deepEqual(await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null }), { ok: true, outcome: "reopened" });
      now = await counts(c, user);
      assert.equal(now.profiles.length, 1);
      assert.equal(now.enrolments.length, 1);
      assert.equal(now.enrolments[0].id, enrolmentId);
      assert.equal(now.enrolments[0].status, "active");
      assert.equal(now.enrolments[0].ended_on, null);
      assert.equal(now.enrolments[0].status_reason, null);

      // Withdraw again, then Yes into another cohort: a second enrolment, the old one stays withdrawn.
      await withdrawAscend(appDb(), w.sa, { userId: user, reason: "Moving", confirm: true });
      assert.deepEqual(await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortB, linkProfileId: null }), { ok: true, outcome: "assigned" });
      now = await counts(c, user);
      assert.equal(now.enrolments.length, 2);
      assert.deepEqual(now.enrolments.map((e) => e.status).sort(), ["active", "withdrawn"]);

      // A cohort outcome (completed) is not reopened by "Yes".
      await c.query(`UPDATE programme_enrolments SET status = 'completed', ended_on = current_date WHERE id = $1`, [now.enrolments.find((e) => e.status === "active")!.id]);
      const closed = await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortB, linkProfileId: null });
      assert.equal((closed as { error?: string }).error, "closed_outcome");
    } finally {
      await w.f.cleanup();
    }
  });
});

test("an RTT teacher keeps her teacher record, role and RTT enrolment through Yes and No", { skip }, async () => {
  const { assignAscend, withdrawAscend, membershipSummaries } = await lib();
  await withClient(async (c) => {
    const w = await world(c, "mel-dual");
    try {
      const district = await w.f.row("districts", { name: `D ${w.t}`, code: w.t.slice(-12) });
      const zone = await w.f.row("zones", { district_id: district, name: `Z ${w.t}` });
      const school = await w.f.row("schools", { zone_id: zone, name: `S ${w.t}`, code: w.t.slice(-12) });
      const user = await w.f.user("teacher", "dual");
      const teacher = await w.f.row("teachers", { school_id: school, full_name: `Tsering ${w.t}`, user_id: user });
      w.scrub(user);
      const rtt = async () => (await c.query(`SELECT status FROM programme_enrolments WHERE teacher_id = $1 AND programme_id = $2 ORDER BY enrolled_on DESC`, [teacher, RTT])).rows.map((r) => r.status);
      const rttBefore = await rtt();
      assert.ok(rttBefore.length >= 1, "the RTT enrolment exists (made when the teacher record was created)");

      await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null });
      const summary = (await membershipSummaries(appDb(), [user])).get(user)!;
      assert.equal(summary.rtt.teacherId, teacher);
      assert.ok(summary.ascend && summary.ascend.enrolment?.status === "active" && summary.ascend.enrolment.cohortId === w.cohortA);
      assert.equal(summary.ascend!.consent, "none");
      assert.equal(summary.ascend!.baseline, "not_started");
      assert.equal(summary.ascend!.endline, "not_started");

      await withdrawAscend(appDb(), w.sa, { userId: user, reason: "Not continuing", confirm: true });
      assert.deepEqual(await rtt(), rttBefore, "RTT enrolment status untouched");
      const t = (await c.query(`SELECT user_id, active FROM teachers WHERE id = $1`, [teacher])).rows[0];
      assert.equal(t.user_id, user);
      assert.equal(t.active, true);
      assert.equal((await c.query(`SELECT role FROM users WHERE id = $1`, [user])).rows[0].role, "teacher");
      const after = (await membershipSummaries(appDb(), [user])).get(user)!;
      assert.equal(after.ascend?.enrolment?.status, "withdrawn");
      assert.equal(after.rtt.teacherId, teacher);
    } finally {
      await w.f.cleanup();
    }
  });
});

test("audit rows for membership carry ids and codes, never a name, an e-mail or the reason text", { skip }, async () => {
  const { assignAscend, withdrawAscend } = await lib();
  await withClient(async (c) => {
    const w = await world(c, "mel-audit");
    try {
      const user = await w.member();
      w.scrub(user);
      await assignAscend(appDb(), w.sa, { userId: user, cohortId: w.cohortA, linkProfileId: null });
      await withdrawAscend(appDb(), w.sa, { userId: user, reason: `Private reason ${w.t}`, confirm: true });
      const participantId = (await counts(c, user)).profiles[0].id as string;
      const rows = (await c.query(`SELECT action, user_id, metadata FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [participantId])).rows;
      assert.deepEqual(rows.map((r) => r.action), ["ascend.membership_assigned", "ascend.membership_withdrawn"]);
      for (const r of rows) assert.equal(r.user_id, w.sa.id, "the actor is the super admin");
      const text = JSON.stringify(rows.map((r) => r.metadata));
      const email = (await c.query(`SELECT email FROM users WHERE id = $1`, [user])).rows[0].email as string;
      assert.ok(!text.includes(`Name1 ${w.t}`), "no name in audit");
      assert.ok(!text.includes(email), "no e-mail in audit");
      assert.ok(!text.includes("Private reason"), "no reason text in audit");
    } finally {
      await w.f.cleanup();
    }
  });
});

test("the server action: super admin only, answers in words, every message exists", { skip }, async () => {
  const { setAscendMembershipAction } = await actions();
  await withClient(async (c) => {
    const w = await world(c, "mel-act");
    try {
      const user = await w.member();
      w.scrub(user);
      const pa = { id: await w.f.user("programme_admin", "pa"), role: "programme_admin" };
      signIn(pa);
      assert.deepEqual(await outcome(() => setAscendMembershipAction(undefined, form({ userId: user, answer: "yes", cohortId: w.cohortA }))), { kind: "redirect", location: "/forbidden" });
      signIn(null);
      assert.equal((await outcome(() => setAscendMembershipAction(undefined, form({ userId: user, answer: "yes", cohortId: w.cohortA })))).kind, "redirect");
      assert.equal((await counts(c, user)).profiles.length, 0, "refused callers wrote nothing");

      signIn(w.sa);
      const run = async (fields: Record<string, string>) => ((await outcome(() => setAscendMembershipAction(undefined, form(fields)))) as { value: { ok?: string; error?: string } }).value;
      assert.match((await run({ userId: user, answer: "yes", cohortId: w.cohortA })).ok ?? "", /\w/);
      assert.match((await run({ userId: user, answer: "yes", cohortId: w.cohortA })).ok ?? "", /\w/);
      assert.match((await run({ userId: user, answer: "yes", cohortId: w.cohortB })).error ?? "", /\w/);
      assert.match((await run({ userId: user, answer: "no", reason: "" })).error ?? "", /\w/);
      assert.match((await run({ userId: user, answer: "no", reason: "Left" })).error ?? "", /\w/, "unticked confirmation");
      assert.match((await run({ userId: user, answer: "no", reason: "Left", confirm: "on" })).ok ?? "", /\w/);
      assert.match((await run({ userId: user, answer: "maybe" })).error ?? "", /\w/);
      assert.match((await run({ userId: w.sa.id, answer: "yes", cohortId: w.cohortA })).error ?? "", /\w/, "the super admin's own login is not a participant login");

      // Every error code the lib can return has its message in all three languages (a missing key would throw above for en; check the bundles).
      const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
      const codes = ["forbidden", "invalid", "bad_login", "profile_inactive", "profile_taken", "bad_cohort", "other_cohort", "closed_outcome", "reason_required", "confirm_required", "own_enrolment", "login_taken", "failed"];
      for (const locale of ["en", "hi", "bo"] as const) {
        const m = (loadMessages(locale) as { mel: { membership: { error: Record<string, string>; ok: Record<string, string> } } }).mel.membership;
        for (const code of codes) assert.ok(m.error[code], `${locale}: error.${code}`);
        for (const code of ["assigned", "reopened", "unchanged", "withdrawn", "notEnrolled"]) assert.ok(m.ok[code], `${locale}: ok.${code}`);
      }
    } finally {
      signIn(null);
      await w.f.cleanup();
    }
  });
});
