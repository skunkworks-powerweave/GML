// A trainer reads the learning material of the RTT session she teaches (spec
// 172, RT-21; area 2 section 3.4) -- through the real page.
//
// /training/material/[sessionId] shows the session's subject (its modules, or
// the session's own module when it names one, their lessons and the subject's
// readings) to a live trainer duty on that session, read only. Everyone and
// everything else is a 404: another session, an unknown id, an assistant,
// observer or support duty, a cohort session, a retired subject, a removed
// duty, a revoked role, an administrator. It opens nothing else: /rtt stays
// closed to her and rttScope gives her no subject.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signIn, outcome, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities, openingTags, attr, request, SRC_DIR, webRequire } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { LEGACY_ROLES } from "../../packages/shared/src/auth/roles.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const materialPage = () => import("../../apps/web/src/app/(authenticated)/training/material/[sessionId]/page.tsx");
const subjectPage = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/page.tsx");
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const ids = (html: string, tag: string, name: string) => openingTags(html, tag).map((t) => attr(t, name)).filter(Boolean);

async function material(who: TestUser, sessionId: string) {
  signIn(who);
  const { default: Page } = await materialPage();
  return outcome(async () => render(withAppRouter(await Page({ params: Promise.resolve({ sessionId }) }))));
}
const html = (r: Awaited<ReturnType<typeof material>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};

type World = RttWorld & {
  /** A programme role in the RTT programme and a duty on `sessionId` for `who`: the duty and the role. */
  staff: (who: TestUser, role: string, duty: string, sessionId: string) => Promise<{ duty: string; role: string }>;
  f: ReturnType<typeof fixture>;
};

async function withWorld(body: (w: World) => Promise<void>) {
  const base = await rttWorld("trainmat");
  const f = fixture(base.c, base.T);
  const w: World = {
    ...base,
    f,
    staff: async (who, role, duty, sessionId) => {
      const staffId = await f.row("programme_staff", { user_id: who.id, programme_id: RTT, staff_role: role });
      const dutyId = await f.row("session_staff", { rtt_session_id: sessionId, programme_staff_id: staffId, user_id: who.id, responsibility: duty });
      return { duty: dutyId, role: staffId };
    },
  };
  try {
    await body(w);
  } finally {
    signIn(null);
    request.locale = "en";
    await f.cleanup();
    await base.cleanup();
  }
}

/** Subject A (two modules with lessons, a link reading and a file-only one) and its sessions S and S2 (S2 names module 2). */
async function subjectA(w: World) {
  const subject = await w.subject();
  const m1 = await w.module(subject, 1);
  const m2 = await w.module(subject, 2);
  await w.c.query(`UPDATE rtt_modules SET description = $2, learning_objectives = $3 WHERE id = $1`, [m1, `About fractions ${w.T}`, `Name a fraction ${w.T}`]);
  const l1 = await w.lesson(m1, 1);
  const l2 = await w.lesson(m1, 2);
  const l3 = await w.lesson(m2, 1);
  await w.c.query(`UPDATE rtt_lessons SET body_md = $2 WHERE id = $1`, [l1, `Step one <b>bold</b>\nStep two ${w.T}`]);
  const r1 = await w.reading(subject, 1);
  const r2 = (
    await w.c.query(`INSERT INTO rtt_readings (rtt_subject_id, sequence, title, file_key) VALUES ($1, 2, $2, 'k') RETURNING id`, [subject, `File ${w.T}`])
  ).rows[0].id as string;
  const soon = new Date(Date.now() + 86_400_000);
  const s = await w.session(subject, { sequence: 1, title: `Webinar ${w.T}`, scheduledAt: soon });
  const s2 = await w.session(subject, { sequence: 2, title: `Module two ${w.T}`, scheduledAt: soon });
  await w.c.query(`UPDATE rtt_sessions SET rtt_module_id = $2 WHERE id = $1`, [s2, m2]);
  return { subject, m1, m2, l1, l2, l3, r1, r2, s, s2 };
}

test("her session's material: the subject's modules, lessons and readings, read only; a session that names a module shows that module", { skip }, async () => {
  await withWorld(async (w) => {
    const a = await subjectA(w);
    const other = await w.subject();
    const otherModule = await w.module(other, 1, `Elsewhere ${w.T}`);
    await w.reading(other, 1, `Other reading ${w.T}`);
    const trainer = await w.user("Trainer", "member");
    await w.staff(trainer, "trainer", "trainer", a.s);
    await w.staff(trainer, "trainer", "trainer", a.s2);

    const page = html(await material(trainer, a.s));
    assert.deepEqual(ids(page, "li", "data-module-id"), [a.m1, a.m2], "the subject's modules, in order");
    assert.deepEqual(ids(page, "li", "data-lesson-id"), [a.l1, a.l2, a.l3], "and their lessons");
    assert.deepEqual(ids(page, "li", "data-reading-id"), [a.r1, a.r2], "the subject's readings");
    assert.ok(!page.includes(otherModule) && !text(page).includes(`Elsewhere ${w.T}`), "no other subject's module");
    assert.doesNotMatch(text(page), /Other reading/, "nor its readings");
    const t = text(page);
    assert.match(t, /The learning material of the session you teach\. Read only\./);
    assert.ok(t.includes(`About fractions ${w.T}`) && t.includes(`Learning objectives Name a fraction ${w.T}`), "the module's description and objectives");
    assert.ok(page.includes("Step one &lt;b&gt;bold&lt;/b&gt;\nStep two"), "the lesson text is plain text with its line breaks, never markup");
    const links = openingTags(page, "a").filter((tag) => attr(tag, "href")?.startsWith("https://"));
    assert.deepEqual(links.map((tag) => attr(tag, "href")), [`https://example.test/${w.T}/1`], "an external link for the linked reading, none for the file-only one");
    assert.equal(attr(links[0]!, "rel"), "noopener noreferrer");
    assert.equal(attr(links[0]!, "target"), "_blank");
    assert.ok(!/<form|<button|<input/.test(page), "read only: no progress toggle, quiz or upload");
    assert.deepEqual(
      openingTags(page, "a").map((tag) => attr(tag, "href")).filter((h) => !h?.startsWith("https://")),
      ["/training"],
      "no link into /rtt, the attendance sheet, a quiz or SCORM",
    );

    const two = html(await material(trainer, a.s2));
    assert.deepEqual(ids(two, "li", "data-module-id"), [a.m2], "the session's module only");
    assert.deepEqual(ids(two, "li", "data-lesson-id"), [a.l3]);
    assert.deepEqual(ids(two, "li", "data-reading-id"), [a.r1, a.r2], "with the subject's readings");

    const bare = await w.session(await w.subject(), { sequence: 1, scheduledAt: new Date(Date.now() + 86_400_000) });
    await w.staff(trainer, "trainer", "trainer", bare);
    assert.match(text(html(await material(trainer, bare))), /No material has been added for this subject yet\./);
  });
});

test("everyone and everything else is a 404: another session, an unknown id, another duty, a cohort session, a retired subject, a removed duty, a revoked role, an administrator", { skip }, async () => {
  await withWorld(async (w) => {
    const a = await subjectA(w);
    const soon = new Date(Date.now() + 86_400_000);
    const otherSession = await w.session(await w.subject(), { sequence: 1, scheduledAt: soon });
    const trainer = await w.user("Trainer", "member");
    const onS = await w.staff(trainer, "trainer", "trainer", a.s);
    const onS2 = await w.staff(trainer, "trainer", "trainer", a.s2);
    assert.equal((await material(trainer, a.s)).kind, "returned");

    assert.deepEqual(await material(trainer, otherSession), { kind: "notFound" }, "a session she is not staffed on");
    assert.deepEqual(await material(trainer, randomUUID()), { kind: "notFound" }, "an unknown session");
    assert.deepEqual(await material(trainer, "not-a-uuid"), { kind: "notFound" }, "a malformed id");
    for (const [role, duty] of [["assistant_trainer", "assistant_trainer"], ["training_observer", "training_observer"], ["support", "support"]] as const) {
      const who = await w.user(role.replace(/_/g, ""), "member");
      await w.staff(who, role, duty, a.s);
      assert.deepEqual(await material(who, a.s), { kind: "notFound" }, `${duty} on her session`);
    }
    assert.deepEqual(await material(w.admin, a.s), { kind: "notFound" }, "an administrator uses /rtt");
    signIn(null);
    const { default: Page } = await materialPage();
    assert.deepEqual(await outcome(() => Page({ params: Promise.resolve({ sessionId: a.s }) })), { kind: "redirect", location: "/login" });

    // A trainer duty on a cohort session of a tracking programme: no RTT material.
    const programme = await w.f.row("programmes", { code: `M${w.T.slice(-22)}`, name: `Tracking ${w.T}`, workflow: "tracking" });
    const cohort = await w.f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${w.T}` });
    const cohortSession = await w.f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `Cohort ${w.T}`, scheduled_at: soon });
    const cohortRole = await w.f.row("programme_staff", { user_id: trainer.id, programme_id: programme, staff_role: "trainer" });
    await w.f.row("session_staff", { rtt_session_id: cohortSession, programme_staff_id: cohortRole, user_id: trainer.id, responsibility: "trainer" });
    assert.deepEqual(await material(trainer, cohortSession), { kind: "notFound" }, "a cohort session");

    const retired = await w.subject();
    const retiredSession = await w.session(retired, { sequence: 1, scheduledAt: soon });
    await w.staff(trainer, "trainer", "trainer", retiredSession);
    assert.equal((await material(trainer, retiredSession)).kind, "returned");
    await w.c.query(`UPDATE rtt_subjects SET active = false WHERE id = $1`, [retired]);
    assert.deepEqual(await material(trainer, retiredSession), { kind: "notFound" }, "a retired subject");

    await w.c.query(`UPDATE session_staff SET removed_at = now(), removed_by_user_id = NULL, removal_reason = 't' WHERE id = $1`, [onS.duty]);
    assert.deepEqual(await material(trainer, a.s), { kind: "notFound" }, "after the duty is removed");
    assert.equal((await material(trainer, a.s2)).kind, "returned", "her other duty still reads");
    await w.c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1`, [onS2.role]);
    assert.deepEqual(await material(trainer, a.s2), { kind: "notFound" }, "after the role is revoked");
  });
});

test("it opens nothing else: /rtt stays closed to her, and rttScope gives a member no subject", { skip }, async () => {
  await withWorld(async (w) => {
    const a = await subjectA(w);
    const trainer = await w.user("Trainer", "member");
    await w.staff(trainer, "trainer", "trainer", a.s);
    assert.equal((await material(trainer, a.s)).kind, "returned");

    // The proxy keeps /rtt for the legacy roles (tests/behaviour/proxy-role-matrix.test.ts executes member x /rtt = forbidden).
    const proxy = readFileSync(join(SRC_DIR, "proxy.ts"), "utf8");
    assert.match(proxy, /\{ prefix: "\/rtt", roles: LEGACY \}/);
    assert.ok(!(LEGACY_ROLES as readonly string[]).includes("member"));
    const { rttScope } = await import("../../apps/web/src/lib/rtt/scope.ts");
    const { DENY_ALL } = await import("../../apps/web/src/lib/visibility.ts");
    assert.equal((await rttScope(appDb(), { id: trainer.id, role: "member" })).subjectWhere, DENY_ALL);
    signIn(trainer);
    const { default: SubjectPage } = await subjectPage();
    assert.deepEqual(
      await outcome(async () => render(withAppRouter(await SubjectPage({ params: Promise.resolve({ id: a.subject }), searchParams: Promise.resolve({}) })))),
      { kind: "notFound" },
      "the subject page itself is not hers",
    );
  });
});

test("the page is in Hindi and in Bhoti", { skip }, async () => {
  await withWorld(async (w) => {
    const a = await subjectA(w);
    const trainer = await w.user("Trainer", "member");
    await w.staff(trainer, "trainer", "trainer", a.s);
    type Bundle = Record<string, Record<string, string>>;
    const bundle = (locale: string, ns: string): Bundle => JSON.parse(readFileSync(join(SRC_DIR, "i18n", "locales", locale, `${ns}.json`), "utf8"));
    const en = bundle("en", "training").material!;
    for (const locale of ["hi", "bo"] as const) {
      const m = bundle(locale, "training").material!;
      const objectives = (bundle(locale, "adminData") as unknown as { entities: Record<string, { fields: Record<string, string> }> }).entities["rtt-modules"]!.fields.learningObjectives!;
      request.locale = locale;
      const t = text(html(await material(trainer, a.s)));
      for (const [label, local] of [["intro", m.intro], ["modules", m.modules], ["readings", m.readings], ["the reading's link", m.externalLink], ["back", m.back], ["objectives", objectives]] as const) {
        assert.ok(t.includes(decodeEntities(local!)), `${locale} ${label}: ${local}`);
      }
      assert.ok(!t.includes(en.intro!), `${locale}: no English intro`);
    }
  });
});
