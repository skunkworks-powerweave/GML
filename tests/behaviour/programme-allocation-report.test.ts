// The trainer and assistant allocation report (spec 172, TA-09): one cohort's
// sessions with everyone staffed on them, on the cohort page and as a CSV.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - the rows and the per-person totals of live duties are exactly what a raw
//     SQL query over session_staff says for the cohort, on the page AND in the
//     CSV; another cohort's duties are in neither;
//   - a removed duty is listed as removed, with when and why, and is not counted
//     in the person's total; a session nobody is staffed on is listed too;
//   - a person is named by users.name, else the email;
//   - the CSV is for programme admins and super admins only (401 / 403 for
//     everyone else, a trainer included), the page likewise, and a download is
//     audited -- a refused one is not;
//   - the page reads in Hindi and Bhoti.
//
// Executed: the real page and route handler as a signed-in user, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import "./_ui.js";
import { render, withAppRouter, openingTags, attr, decodeEntities, request } from "./_ui.js";
import { signIn, outcome, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { day, trainingWorld } from "./_training-admin-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const pageModule = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
const routeModule = () => import("../../apps/web/src/app/api/admin/programmes/cohorts/[id]/allocation/route.ts");

const view = async (cohort: string): Promise<string> => {
  const page = await pageModule();
  const r = await outcome(async () => render(withAppRouter(await page.default({ params: Promise.resolve({ id: cohort }), searchParams: Promise.resolve({}) }))));
  return String((r as { value: unknown }).value);
};

/**
 * A cohort with three sessions, the first two staffed (one duty removed, its
 * person put back on the second session) and the third not; another cohort
 * with a duty of the same trainer; a login with no name.
 */
async function allocated(f: Fixture, c: Client, t: string) {
  const w = await trainingWorld(f, t);
  const trainer = await f.user("member", "trainer");
  const assistant = await f.user("member", "assistant");
  const observer = await f.user("member", "observer");
  const nameless = randomUUID();
  await f.row("users", { id: nameless, email: `nameless.${t}@example.test`, name: null, role: "member" });
  const roles = {
    trainer: await w.staff(trainer, "trainer", { valid_from: day(-30) }),
    assistant: await w.staff(assistant, "assistant_trainer", { valid_from: day(-30) }),
    observer: await w.staff(observer, "training_observer", { valid_from: day(-30), engagement: "volunteer" }),
    nameless: await w.staff(nameless, "support", { valid_from: day(-30) }),
  };
  const s1 = await w.session(-5);
  const s2 = await w.session(5);
  const s3 = await w.session(9);
  const elsewhere = await w.session(5, w.otherCohort);
  const other = await w.duty(elsewhere, roles.trainer, trainer, "trainer");
  const first = await w.duty(s1, roles.assistant, assistant, "assistant_trainer");
  await w.duty(s1, roles.trainer, trainer, "trainer");
  await w.duty(s1, roles.observer, observer, "training_observer");
  await w.duty(s2, roles.trainer, trainer, "trainer");
  await w.duty(s2, roles.nameless, nameless, "support");
  await c.query(`UPDATE session_staff SET removed_at = now(), removed_by_user_id = $2, removal_reason = 'fell ill' WHERE id = $1`, [first, w.admin]);
  await w.duty(s2, roles.assistant, assistant, "assistant_trainer");
  // Staffed, then cancelled: the duty stays as history but is no longer live.
  const s4 = await w.session(7);
  await w.duty(s4, roles.trainer, trainer, "trainer");
  await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now(), cancelled_by_user_id = $2, cancel_reason = 'snow on the pass' WHERE id = $1`, [s4, w.admin]);
  // Deleted first, before the sessions and roles they stand on.
  f.defer(`DELETE FROM session_staff WHERE rtt_session_id = ANY($1)`, [[s1, s2, s3, s4, elsewhere]]);
  return { ...w, trainer, assistant, observer, nameless, sessions: [s1, s2, s3, s4], other };
}

/** The report as the database says it: every duty on the cohort's sessions, and each person's live total. */
async function rawReport(c: Client, cohort: string) {
  const rows = (
    await c.query(
      `SELECT s.sequence, s.title, s.status, s.scheduled_at, coalesce(nullif(btrim(u.name), ''), u.email) AS person, ss.id, ss.user_id,
              ss.responsibility, ps.staff_role, ps.engagement, ss.assigned_at, ss.removed_at, ss.removal_reason
         FROM session_staff ss
         JOIN rtt_sessions s ON s.id = ss.rtt_session_id
         JOIN programme_staff ps ON ps.id = ss.programme_staff_id
         JOIN users u ON u.id = ss.user_id
        WHERE s.cohort_id = $1`,
      [cohort],
    )
  ).rows;
  const live = new Map<string, number>();
  for (const r of rows) live.set(r.user_id, (live.get(r.user_id) ?? 0) + (r.removed_at || r.status === "cancelled" ? 0 : 1));
  const unstaffed = (
    await c.query(`SELECT count(*)::int AS n FROM rtt_sessions s WHERE s.cohort_id = $1 AND NOT EXISTS (SELECT 1 FROM session_staff WHERE rtt_session_id = s.id)`, [cohort])
  ).rows[0].n as number;
  return { rows, live, unstaffed };
}

test("the allocation report equals a raw SQL query on the page and in the CSV; a removed duty keeps its reason", { skip }, async () => {
  const { GET } = await routeModule();
  await withClient(async (c) => {
    const t = tag("alloc");
    const f = fixture(c, t);
    try {
      const w = await allocated(f, c, t);
      const { rows, live, unstaffed } = await rawReport(c, w.cohort);
      assert.equal(rows.length, 7, "the duties of the staffed sessions, the removed one and the cancelled session's included");
      assert.equal(unstaffed, 1);
      assert.equal(live.get(w.assistant), 1, "the removed duty is not counted");
      assert.equal(live.get(w.trainer), 2, "neither the other cohort's duty nor the cancelled session's is counted");
      signIn({ id: w.admin, role: "programme_admin" });

      const html = await view(w.cohort);
      const items = openingTags(html, "li");
      const duties = items.filter((tg) => attr(tg, "data-duty-id"));
      assert.deepEqual(new Set(duties.map((tg) => attr(tg, "data-duty-id"))), new Set(rows.map((r) => r.id)));
      assert.ok(!duties.some((tg) => attr(tg, "data-duty-id") === w.other));
      assert.deepEqual(
        new Set(duties.filter((tg) => attr(tg, "data-removed") === "true").map((tg) => attr(tg, "data-duty-id"))),
        new Set(rows.filter((r) => r.removed_at).map((r) => r.id)),
      );
      assert.deepEqual(new Map(items.filter((tg) => attr(tg, "data-user-id")).map((tg) => [attr(tg, "data-user-id"), Number(attr(tg, "data-live"))])), live, "the per-person totals");
      assert.deepEqual(new Set(items.map((tg) => attr(tg, "data-session-id")).filter(Boolean)), new Set(w.sessions), "every session, the unstaffed one too");
      const plain = text(html);
      assert.match(plain, /Removed .*: fell ill/);
      assert.ok(plain.includes(msg("en", "admin.cohort.allocation.unstaffed")));
      assert.ok(plain.includes(`nameless.${t}@example.test`), "the email stands in for a missing name");
      assert.ok(plain.includes(`Programme role: ${msg("en", "admin.cohort.allocation.role.training_observer")} · volunteer`));
      assert.ok(html.includes(`/api/admin/programmes/cohorts/${w.cohort}/allocation`), "a plain link to the CSV");

      const res = await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: w.cohort }) });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-disposition") ?? "", /cohort-C1-allocation\.csv/);
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "a byte order mark (text() would strip it)");
      const [header, ...lines] = bytes.subarray(3).toString("utf8").trim().split(/\r?\n/);
      assert.equal(header, "session_sequence,session,session_status,session_scheduled_at,person,responsibility,programme_role,engagement,assigned_at,removed_at,removal_reason,person_live_duties");
      const iso = (v: Date | null) => (v ? v.toISOString() : "");
      const cells = lines.map((l) => l.split(","));
      const csvDuties = cells.filter((cs) => cs[4]);
      assert.deepEqual(
        csvDuties.map((cs) => cs.join("|")).sort(),
        rows
          .map((r) => [r.sequence, r.title, r.status, iso(r.scheduled_at), r.person, r.responsibility, r.staff_role, r.engagement, iso(r.assigned_at), iso(r.removed_at), r.removal_reason ?? "", live.get(r.user_id)].join("|"))
          .sort(),
        "the CSV's duties are the raw query's",
      );
      const gaps = cells.filter((cs) => !cs[4]);
      assert.equal(gaps.length, unstaffed, "an unstaffed session is a row with no person");
      assert.deepEqual(gaps[0]!.slice(4), ["", "", "", "", "", "", "", ""]);

      const logged = (await c.query(`SELECT metadata, user_id FROM audit_log WHERE action = 'programme.allocation_exported' AND entity_id = $1`, [w.cohort])).rows;
      assert.deepEqual(logged.map((r) => [r.user_id, r.metadata.rowCount]), [[w.admin, lines.length]]);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("only admins open the allocation page and the CSV; a refused download writes no audit row", { skip }, async () => {
  const { GET } = await routeModule();
  await withClient(async (c) => {
    const t = tag("alloc-acl");
    const f = fixture(c, t);
    try {
      const w = await allocated(f, c, t);
      const get = (who: { id: string; role: string } | null, cohort = w.cohort) => {
        signIn(who);
        return GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: cohort }) });
      };
      const audited = async () => (await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'programme.allocation_exported' AND entity_id = $1`, [w.cohort])).rows[0].n as number;

      assert.equal((await get(null)).status, 401);
      // The trainer on the cohort's sessions is not an admin: a duty is not a right to the report.
      const others = [
        { id: w.trainer, role: "member" },
        { id: w.teacherUser, role: "teacher" },
        { id: await f.user("observer", "obs"), role: "observer" },
        { id: await f.user("mentor", "men"), role: "mentor" },
      ];
      for (const who of others) {
        assert.equal((await get(who)).status, 403, who.role);
        signIn(who);
        assert.deepEqual(await outcome(async () => (await pageModule()).default({ params: Promise.resolve({ id: w.cohort }), searchParams: Promise.resolve({}) })), { kind: "redirect", location: "/forbidden" }, who.role);
      }
      signIn(null);
      assert.deepEqual(await outcome(async () => (await pageModule()).default({ params: Promise.resolve({ id: w.cohort }), searchParams: Promise.resolve({}) })), { kind: "redirect", location: "/login" });
      assert.equal(await audited(), 0, "nothing was exported");

      assert.equal((await get({ id: w.admin, role: "programme_admin" }, "not-a-uuid")).status, 404);
      assert.equal((await get({ id: w.admin, role: "programme_admin" }, randomUUID())).status, 404);
      assert.equal(await audited(), 0, "a cohort that does not exist is not exported");
      assert.equal((await get({ id: w.sadmin, role: "super_admin" })).status, 200);
      assert.equal(await audited(), 1);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("the allocation section reads in Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("alloc-i18n");
    const f = fixture(c, t);
    try {
      const w = await allocated(f, c, t);
      signIn({ id: w.admin, role: "programme_admin" });
      for (const locale of ["hi", "bo"] as const) {
        request.locale = locale;
        const html = await view(w.cohort);
        for (const key of [
          "title",
          "download",
          "unstaffed",
          "people",
          "role.trainer",
          "role.assistant_trainer",
          "role.training_observer",
          "role.support",
          "engagement.volunteer",
          "sessionStatus.scheduled",
        ]) {
          assert.ok(html.includes(msg(locale, `admin.cohort.allocation.${key}`)), `${locale}: ${key}`);
          assert.notEqual(msg(locale, `admin.cohort.allocation.${key}`), msg("en", `admin.cohort.allocation.${key}`), `${locale}: ${key} is English`);
        }
        assert.ok(html.includes("fell ill"), `${locale}: the reason is the admin's own words`);
        assert.doesNotMatch(text(html), /cohort\.allocation\.|Trainers and assistants|Live duties per person/, `${locale}: a key or English leaked`);
      }
    } finally {
      request.locale = "en";
      signIn(null);
      await f.cleanup();
    }
  });
});
