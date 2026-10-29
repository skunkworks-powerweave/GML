// Teachers' attendance at RTT sessions, taken by a programme admin on
// /attendance -- executed through the real pages and the real server action,
// against Postgres.
//
// ── THE GAP ──────────────────────────────────────────────────────────────────
//
// rtt_attendance had no screen. A mark was a row typed into the super_admin
// data grid (programme admins could not write it at all), nothing set
// marked_by_user_id, and the grid's status choices had no "late" although
// migration 0043 added it. So a teacher's "Sessions attended" and the staff
// attendance table read rows almost nobody could write. The design
// (docs/superpowers/specs/2026-09-28-teaching-records-design.md): a programme
// admin opens an RTT session, sees the teachers it covers, marks each one and
// saves.
//
// ── WHAT IS CHECKED ──────────────────────────────────────────────────────────
//
// Who may open and save (programme and super admins; nobody else, on the
// server: spec 172, AP-D, a staffed trainer or assistant reads the sheet and
// saves nothing); whose names the roster holds (the active teachers where the
// subject is taught, lib/rtt/scope.ts); that a save upserts one row per
// teacher stamped with who marked it and when, and leaves an unchanged mark's
// stamp alone; "Mark all present"; that a crafted post is refused whole; that
// "late" reaches the teacher; the audit row, written in the save's
// transaction; the data-table entity; and the pages in Bhoti.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signIn, outcome, form, closeAppDb, type Outcome, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities, openingTags, attr, SRC_DIR } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const listPage = () => import("../../apps/web/src/app/(authenticated)/attendance/page.tsx");
const sessionPage = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");

const text = (html: string) =>
  decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
/** A refused save's reason, as the action returns it with the post (./sheet-form.tsx), or how it ended instead. */
const why = (o: Outcome) => (o.kind === "returned" ? (o.value as { message: string }).message : JSON.stringify(o));

type World = RttWorld & {
  superAdmin: TestUser;
  /** A second teacher in the teacher's own zone Z. */
  sameZone: { user: TestUser; teacherId: string };
  /** A teacher in zone Z2 of the same district. */
  otherZone: { user: TestUser; teacherId: string };
  /** A teacher in the other district. */
  otherDistrict: { user: TestUser; teacherId: string };
  /** An INACTIVE teacher in zone Z. */
  inactive: { user: TestUser; teacherId: string };
  /** A dated session of a new subject scoped as asked. */
  sessionFor: (scope: "zone" | "district" | "programme", when?: Date | null) => Promise<{ subjectId: string; sessionId: string }>;
};

async function withWorld(body: (w: World) => Promise<void>) {
  const w = await rttWorld("rttatt");
  try {
    const superAdmin = await w.user("Super", "super_admin");
    const sameZone = await w.addTeacher("Same");
    const otherZone = await w.addTeacher("Neighbour", w.zone2Id);
    const otherDistrict = await w.addTeacher("Far", w.zoneYId);
    const inactive = await w.addTeacher("Retired");
    await w.c.query(`UPDATE teachers SET active = false WHERE id = $1`, [inactive.teacherId]);
    let seq = 0;
    const sessionFor: World["sessionFor"] = async (scope, when = new Date(Date.now() - 86_400_000)) => {
      const subjectId = await w.subject(
        scope === "zone" ? { zoneId: w.zoneId } : scope === "district" ? { districtId: w.districtId } : {},
      );
      const sessionId = await w.session(subjectId, { sequence: ++seq, scheduledAt: when });
      return { subjectId, sessionId };
    };
    await body({ ...w, superAdmin, sameZone, otherZone, otherDistrict, inactive, sessionFor });
  } finally {
    signIn(null);
    request.locale = "en";
    await w.cleanup();
  }
}

async function renderSession(who: TestUser, id: string, sp: Record<string, string> = {}) {
  signIn(who);
  const { default: Page } = await sessionPage();
  const r = await outcome(async () =>
    render(withAppRouter(await Page({ params: Promise.resolve({ rttSessionId: id }), searchParams: Promise.resolve(sp) }))),
  );
  return r;
}

async function sessionHtml(who: TestUser, id: string, sp: Record<string, string> = {}): Promise<string> {
  const r = await renderSession(who, id, sp);
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
}

async function listHtml(who: TestUser, sp: Record<string, string> = {}) {
  signIn(who);
  const { default: Page } = await listPage();
  return outcome(async () => render(withAppRouter(await Page({ searchParams: Promise.resolve(sp) }))));
}

/** The teachers on the rendered roster, by teachers.id. */
const rosterIds = (html: string) =>
  openingTags(html, "li")
    .map((t) => attr(t, "data-teacher-id"))
    .filter((v): v is string => !!v);

async function save(who: TestUser, sessionId: string, marks: Record<string, string>, intent = "save") {
  signIn(who);
  const { saveAttendanceAction } = await actions();
  const fields: Record<string, string> = { rttSessionId: sessionId, intent };
  for (const [teacherId, status] of Object.entries(marks)) fields[`status:${teacherId}`] = status;
  return outcome(() => saveAttendanceAction(undefined, form(fields)));
}

async function marks(w: World, sessionId: string) {
  const rows = (
    await w.c.query<{ teacher_id: string; status: string; marked_by_user_id: string | null; marked_at: Date }>(
      `SELECT teacher_id, status, marked_by_user_id, marked_at FROM rtt_attendance WHERE rtt_session_id = $1`,
      [sessionId],
    )
  ).rows;
  return new Map(rows.map((r) => [r.teacher_id, r]));
}

// ── who may ──────────────────────────────────────────────────────────────────

test("only programme admins and super admins open /attendance and any session, and only they can save one they are not staffed on", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("zone");
    for (const who of [w.teacher, w.mentor, w.observer]) {
      assert.deepEqual(await listHtml(who), { kind: "redirect", location: "/forbidden" }, `${who.role}: the list`);
      // A session nobody staffed them on does not exist for them (spec 172, RT-17).
      assert.deepEqual(await renderSession(who, sessionId), { kind: "notFound" }, `${who.role}: the session`);
      assert.deepEqual(
        await save(who, sessionId, { [w.teacherId]: "present" }),
        { kind: "redirect", location: "/forbidden" },
        `${who.role}: the action refuses, whatever the page showed`,
      );
    }
    assert.equal((await marks(w, sessionId)).size, 0, "nothing was written by any of them");
    signIn(null);
    const { saveAttendanceAction } = await actions();
    assert.deepEqual(
      await outcome(() => saveAttendanceAction(undefined, form({ rttSessionId: sessionId, [`status:${w.teacherId}`]: "present" }))),
      { kind: "redirect", location: "/login" },
      "signed out",
    );

    for (const who of [w.admin, w.superAdmin]) {
      const list = await listHtml(who);
      assert.equal(list.kind, "returned", `${who.role} opens the list`);
      assert.ok(String((list as { value: unknown }).value).includes(`href="/attendance/${sessionId}"`), "which links the session");
      const sheet = await sessionHtml(who, sessionId);
      assert.ok(rosterIds(sheet).includes(w.teacherId), `${who.role} opens the session`);
      assert.match(text(sheet), /Teachers \(\d+\)/, "an RTT sheet lists teachers (a cohort's lists participants)");
    }
  });
});

test("a trainer staffed on a session views its attendance read-only; nobody but an admin saves", { skip }, async () => {
  await withWorld(async (w) => {
    const RTT = "00000000-0000-0000-0000-000000000101";
    const { sessionId } = await w.sessionFor("zone");
    const other = await w.sessionFor("zone");
    const staffIds: string[] = [];
    const staff = async (name: string, role: string, duty: string, engagement = "staff") => {
      const who = await w.user(name, "member");
      const { rows } = await w.c.query(
        `INSERT INTO programme_staff (user_id, programme_id, staff_role, engagement, valid_from) VALUES ($1, $2, $3, $4, current_date - 30) RETURNING id`,
        [who.id, RTT, role, engagement],
      );
      staffIds.push(rows[0].id);
      await w.c.query(
        `INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility) VALUES ($1, $2, $3, $4)`,
        [sessionId, rows[0].id, who.id, duty],
      );
      return { who, staffId: rows[0].id as string };
    };
    try {
      const trainer = await staff("Trainer", "trainer", "trainer");
      const assistant = await staff("Assistant", "assistant_trainer", "assistant_trainer");
      const volunteer = await staff("Volunteer", "trainer", "trainer", "volunteer");
      const observer = await staff("Watcher", "training_observer", "training_observer");
      const support = await staff("Helper", "support", "support");
      // An admin's mark, which the readers see.
      assert.deepEqual(await save(w.admin, sessionId, { [w.teacherId]: "late" }), { kind: "redirect", location: `/attendance/${sessionId}?saved=1` });
      for (const { who } of [trainer, assistant, volunteer]) {
        const html = await sessionHtml(who, sessionId);
        assert.ok(rosterIds(html).includes(w.teacherId), `${who.name}: the roster is shown`);
        assert.equal(openingTags(html, "form").length, 0, `${who.name}: no form`);
        assert.deepEqual(openingTags(html, "input"), [], `${who.name}: no radios, no hidden session id`);
        assert.match(text(html), /Attendance is recorded and corrected by GML administrators\. This is a read-only view\./);
        assert.match(text(html), new RegExp(`Late Marked by Admin ${w.T}`), `${who.name}: the mark and who took it`);
        assert.match(text(html), /Not marked yet/, `${who.name}: an unmarked row says so`);
        assert.ok(!text(html).includes("Mark all present"), `${who.name}: no buttons`);
      }
      for (const { who } of [trainer, assistant, volunteer, observer, support]) {
        assert.deepEqual(await save(who, sessionId, { [w.teacherId]: "present" }), { kind: "redirect", location: "/forbidden" }, `${who.name}: the action refuses`);
        assert.deepEqual(await save(who, sessionId, {}, "all_present"), { kind: "redirect", location: "/forbidden" }, `${who.name}: nor Mark all present`);
      }
      const after = await marks(w, sessionId);
      assert.equal(after.size, 1, "nothing else was written");
      assert.equal(after.get(w.teacherId)?.status, "late", "and the admin's mark stands");
      assert.equal(after.get(w.teacherId)?.marked_by_user_id, w.admin.id);
      for (const { who } of [observer, support]) {
        assert.deepEqual(await renderSession(who, sessionId), { kind: "notFound" }, `${who.name}: no sheet for this duty`);
      }

      // Her own row is not on the sheet she reads.
      const { rows: [own] } = await w.c.query(`SELECT user_id FROM teachers WHERE id = $1`, [w.teacherId]);
      await w.c.query(`UPDATE teachers SET user_id = $1 WHERE id = $2`, [trainer.who.id, w.teacherId]);
      try {
        assert.ok(!rosterIds(await sessionHtml(trainer.who, sessionId)).includes(w.teacherId), "her own row is not on her roster");
      } finally {
        await w.c.query(`UPDATE teachers SET user_id = $1 WHERE id = $2`, [own.user_id, w.teacherId]);
      }
      assert.deepEqual(await listHtml(trainer.who), { kind: "redirect", location: "/forbidden" }, "the all-sessions list stays admin-only");
      assert.deepEqual(await renderSession(trainer.who, other.sessionId), { kind: "notFound" }, "a session she is not staffed on");

      await w.c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'test' WHERE id = $1`, [trainer.staffId]);
      assert.deepEqual(await renderSession(trainer.who, sessionId), { kind: "notFound" }, "revoked: the sheet is gone on the next request");

      await w.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [sessionId]);
      assert.equal(why(await save(w.admin, sessionId, { [w.teacherId]: "present" })), "This session was cancelled. Nothing was saved.");
      assert.match(text(await sessionHtml(w.admin, sessionId)), /This session was cancelled; attendance is not taken\./);
    } finally {
      await w.c.query(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [sessionId]);
      await w.c.query(`DELETE FROM session_staff WHERE programme_staff_id = ANY($1)`, [staffIds]);
      await w.c.query(`DELETE FROM programme_staff WHERE id = ANY($1)`, [staffIds]);
    }
  });
});

test("the marks and their audit row commit together: a failed audit write leaves no mark", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("zone");
    const trigger = `test_fault_${randomUUID().replace(/-/g, "")}`;
    try {
      await w.c.query(
        `CREATE FUNCTION public.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'fault injected by a test'; END $f$`,
      );
      await w.c.query(
        `CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.entity_id::text = '${sessionId}') EXECUTE FUNCTION public.${trigger}()`,
      );
      await assert.rejects(save(w.admin, sessionId, { [w.teacherId]: "present", [w.sameZone.teacherId]: "late" }), (err: Error & { cause?: Error }) =>
        /fault injected by a test/.test(`${err.message} ${err.cause?.message ?? ""}`),
      );
      await w.c.query(`DROP TRIGGER ${trigger} ON audit_log`);
      assert.equal((await marks(w, sessionId)).size, 0, "the marks rolled back with their audit row");

      assert.deepEqual(await save(w.admin, sessionId, { [w.teacherId]: "present" }), { kind: "redirect", location: `/attendance/${sessionId}?saved=1` });
      assert.equal((await marks(w, sessionId)).size, 1, "and the save works once the audit does");
    } finally {
      await w.c.query(`DROP TRIGGER IF EXISTS ${trigger} ON audit_log`);
      await w.c.query(`DROP FUNCTION IF EXISTS public.${trigger}()`);
    }
  });
});

// ── the roster ───────────────────────────────────────────────────────────────

test("a session's roster is the active teachers where its subject is taught", { skip }, async () => {
  await withWorld(async (w) => {
    const zone = await w.sessionFor("zone");
    const district = await w.sessionFor("district");
    const programme = await w.sessionFor("programme");

    const inZone = rosterIds(await sessionHtml(w.admin, zone.sessionId));
    assert.ok(inZone.includes(w.teacherId) && inZone.includes(w.sameZone.teacherId), "the zone's teachers");
    assert.ok(!inZone.includes(w.otherZone.teacherId), "not the next zone's");
    assert.ok(!inZone.includes(w.otherDistrict.teacherId), "not another district's");
    assert.ok(!inZone.includes(w.inactive.teacherId), "not an inactive teacher");

    const inDistrict = rosterIds(await sessionHtml(w.admin, district.sessionId));
    assert.ok(inDistrict.includes(w.teacherId) && inDistrict.includes(w.otherZone.teacherId), "every zone of the district");
    assert.ok(!inDistrict.includes(w.otherDistrict.teacherId), "not another district's");
    assert.ok(!inDistrict.includes(w.inactive.teacherId));

    const everywhere = rosterIds(await sessionHtml(w.admin, programme.sessionId));
    for (const t of [w.teacherId, w.otherZone.teacherId, w.otherDistrict.teacherId]) {
      assert.ok(everywhere.includes(t), "a programme-wide subject is for every active teacher");
    }
    assert.ok(!everywhere.includes(w.inactive.teacherId));

    // The roster is enforced on the server: a teacher from elsewhere cannot be
    // marked by editing the form, and the save is refused whole.
    const r = await save(w.admin, zone.sessionId, { [w.teacherId]: "present", [w.otherDistrict.teacherId]: "present" });
    // The refusal says why and hands back both marks as posted, for the sheet to show again (UAT TR-D3).
    assert.deepEqual(r, {
      kind: "returned",
      value: {
        message: "One of those teachers is not on this session's roster. Nothing was saved.",
        fields: { [`status:${w.teacherId}`]: "present", [`status:${w.otherDistrict.teacherId}`]: "present" },
      },
    });
    assert.equal((await marks(w, zone.sessionId)).size, 0, "nothing was saved");

    // Someone marked here who has since left the roster is still shown, flagged.
    await w.c.query(
      `INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status, marked_by_user_id) VALUES ($1, $2, 'present', $3)`,
      [zone.sessionId, w.inactive.teacherId, w.admin.id],
    );
    const withLeaver = await sessionHtml(w.admin, zone.sessionId);
    assert.ok(rosterIds(withLeaver).includes(w.inactive.teacherId), "an existing mark is not hidden");
    assert.match(text(withLeaver), /No longer on this roster/);
  });
});

// ── saving ───────────────────────────────────────────────────────────────────

test("saving upserts one row per teacher, stamped with who marked it and when; an unchanged mark keeps its stamp", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("district");

    const first = await save(w.admin, sessionId, { [w.teacherId]: "late", [w.otherZone.teacherId]: "absent" });
    assert.deepEqual(first, { kind: "redirect", location: `/attendance/${sessionId}?saved=2` });
    const one = await marks(w, sessionId);
    assert.equal(one.size, 2);
    assert.equal(one.get(w.teacherId)?.status, "late");
    assert.equal(one.get(w.teacherId)?.marked_by_user_id, w.admin.id);
    assert.equal(one.get(w.otherZone.teacherId)?.status, "absent");
    assert.ok(one.get(w.teacherId)!.marked_at instanceof Date);

    // The audit row, as docs/audit-actions.md describes it.
    const audit = (
      await w.c.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'rtt.attendance.marked' AND user_id = $1`, [
        w.admin.id,
      ])
    ).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].entity_type, "rtt_session");
    assert.equal(audit[0].entity_id, sessionId);
    const { changes, ...rest } = audit[0].metadata;
    assert.deepEqual(rest, { changed: 2, counts: { present: 0, absent: 1, excused: 0, late: 1 }, allPresent: false });
    const byTeacher = (list: Array<{ teacherId: string }>) => [...list].sort((a, b) => a.teacherId.localeCompare(b.teacherId));
    assert.deepEqual(
      byTeacher(changes),
      byTeacher([
        { teacherId: w.teacherId, from: null, to: "late" },
        { teacherId: w.otherZone.teacherId, from: null, to: "absent" },
      ]),
      "each mark written, from nothing",
    );
    const doc = readFileSync(new URL("../../docs/audit-actions.md", import.meta.url), "utf8");
    const row = doc.split("\n").find((l) => l.startsWith("| `rtt.attendance.marked` |"));
    assert.ok(row, "rtt.attendance.marked is documented");
    const metadataCell = row!.split("|").slice(1, -1)[2]!;
    const documented = new Set([...metadataCell.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)`/g)].map((m) => m[1]));
    assert.deepEqual([...documented].sort(), Object.keys(audit[0].metadata).sort(), "the documented keys are the written ones");

    // A second save, by the super admin: the teacher's mark is the same, the
    // neighbour's changes. One row each still, and the unchanged row keeps
    // who took it and when.
    await new Promise((r) => setTimeout(r, 20));
    const second = await save(w.superAdmin, sessionId, { [w.teacherId]: "late", [w.otherZone.teacherId]: "excused" });
    assert.deepEqual(second, { kind: "redirect", location: `/attendance/${sessionId}?saved=1` });
    const two = await marks(w, sessionId);
    assert.equal(two.size, 2, "upserted, not duplicated");
    assert.equal(two.get(w.teacherId)?.marked_by_user_id, w.admin.id, "unchanged: still the admin's mark");
    assert.equal(two.get(w.teacherId)?.marked_at.getTime(), one.get(w.teacherId)?.marked_at.getTime());
    assert.equal(two.get(w.otherZone.teacherId)?.status, "excused");
    assert.equal(two.get(w.otherZone.teacherId)?.marked_by_user_id, w.superAdmin.id, "changed: now the super admin's");
    const [secondAudit] = (
      await w.c.query(`SELECT metadata FROM audit_log WHERE action = 'rtt.attendance.marked' AND user_id = $1 AND entity_id = $2`, [w.superAdmin.id, sessionId])
    ).rows;
    assert.deepEqual(secondAudit?.metadata.changes, [{ teacherId: w.otherZone.teacherId, from: "absent", to: "excused" }], "only the changed mark, from what to what");

    // The page shows each mark, who took it, and the choice checked.
    const html = await sessionHtml(w.admin, sessionId, { saved: "1" });
    assert.match(text(html), /Saved: 1 mark changed\./);
    assert.match(text(html), new RegExp(`Marked by Admin ${w.T}`));
    assert.match(text(html), new RegExp(`Marked by Super ${w.T}`));
    const checked = openingTags(html, "input").filter((t) => attr(t, "name") === `status:${w.teacherId}` && /\schecked=""/.test(t));
    assert.deepEqual(checked.map((t) => attr(t, "value")), ["late"], "her current mark is the one checked");
    assert.match(text(html), /0 present · 1 late · 0 absent · 1 excused/);

    // Saving nothing new writes nothing and audits nothing.
    assert.deepEqual(await save(w.admin, sessionId, { [w.teacherId]: "late" }), {
      kind: "redirect",
      location: `/attendance/${sessionId}?saved=0`,
    });
    const audits = await w.c.query(`SELECT 1 FROM audit_log WHERE action = 'rtt.attendance.marked' AND entity_id = $1`, [sessionId]);
    assert.equal(audits.rowCount, 2, "one audit row per save that changed something");
  });
});

test("Mark all present marks everyone left unmarked present, and keeps the choices made", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("zone");
    const r = await save(w.admin, sessionId, { [w.teacherId]: "absent" }, "all_present");
    assert.deepEqual(r, { kind: "redirect", location: `/attendance/${sessionId}?saved=2` });
    const m = await marks(w, sessionId);
    assert.equal(m.get(w.teacherId)?.status, "absent", "a choice made is kept");
    assert.equal(m.get(w.sameZone.teacherId)?.status, "present", "the rest are present");
    assert.equal(m.has(w.inactive.teacherId), false, "not someone off the roster");
    const audit = (
      await w.c.query(`SELECT metadata FROM audit_log WHERE action = 'rtt.attendance.marked' AND entity_id = $1`, [sessionId])
    ).rows;
    assert.equal(audit[0]?.metadata.allPresent, true);
  });
});

test("a crafted post is refused: an unknown status, a malformed id, a session that does not exist", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("zone");
    assert.equal(why(await save(w.admin, sessionId, { [w.teacherId]: "asleep" })), "That form could not be read. Nothing was saved.");
    assert.equal(why(await save(w.admin, sessionId, { "not-a-uuid": "present" })), "That form could not be read. Nothing was saved.");
    assert.equal((await marks(w, sessionId)).size, 0);
    assert.deepEqual(await save(w.admin, randomUUID(), { [w.teacherId]: "present" }), { kind: "notFound" });
    assert.deepEqual(await renderSession(w.admin, "nope"), { kind: "notFound" });
    assert.deepEqual(await renderSession(w.admin, randomUUID()), { kind: "notFound" });
  });
});

// ── the teacher sees it ──────────────────────────────────────────────────────

test("a teacher marked late sees Late on her subject page, and it counts as attended on /rtt/progress", { skip }, async () => {
  await withWorld(async (w) => {
    const { subjectId, sessionId } = await w.sessionFor("zone");
    await save(w.admin, sessionId, { [w.teacherId]: "late" });

    signIn(w.teacher);
    const { default: SubjectPage } = await import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/page.tsx");
    const subject = await render(
      withAppRouter(await SubjectPage({ params: Promise.resolve({ id: subjectId }), searchParams: Promise.resolve({}) })),
    );
    const row = [...subject.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => text(m[1]!)).find((r) => r.includes(`Session 1 ${w.T}`));
    assert.ok(row, "the session is listed");
    assert.match(row!, /\bLate\b/, "her mark, in words");
    assert.match(subject, /class="chip chip-saffron">Late</);
    assert.match(text(subject), /Sessions attended 1 of 1/);

    const { default: ProgressPage } = await import("../../apps/web/src/app/(authenticated)/rtt/progress/page.tsx");
    const progress = text(await render(withAppRouter(await ProgressPage({ searchParams: Promise.resolve({}) }))));
    assert.match(progress, /1\/1 sessions attended/);

    // And staff see "Late" in the attendance table, not the raw value.
    signIn(w.admin);
    const staff = await render(withAppRouter(await ProgressPage({ searchParams: Promise.resolve({ subject: subjectId }) })));
    assert.match(staff, /class="chip chip-saffron">Late</);
  });
});

// ── the data table ───────────────────────────────────────────────────────────

test("the rtt-attendance data table: only admins read and write it, 'late' is a choice, and a grid write says who marked it", { skip }, async () => {
  await withWorld(async (w) => {
    const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
    const entity = ADMIN_ENTITIES["rtt-attendance"]!;
    assert.deepEqual([...(entity.mutateRoles ?? [])].sort(), ["programme_admin", "super_admin"]);
    assert.deepEqual([...entity.readRoles].sort(), ["programme_admin", "super_admin"], "admins only read it too (AP-D)");
    assert.equal(entity.auditInTransaction, true, "a grid or CSV correction commits with its audit row");
    const { sessionId } = await w.sessionFor("zone");

    signIn(w.admin);
    const { createRowAction } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
    const created = await createRowAction(
      undefined,
      form({ entitySlug: "rtt-attendance", rttSessionId: sessionId, teacherId: w.teacherId, status: "late" }),
    );
    assert.deepEqual(created, { ok: true }, "a programme admin adds a late mark in the grid");
    const m = await marks(w, sessionId);
    assert.equal(m.get(w.teacherId)?.status, "late");
    assert.equal(m.get(w.teacherId)?.marked_by_user_id, w.admin.id);

    signIn(w.mentor);
    assert.deepEqual(
      await outcome(() =>
        createRowAction(undefined, form({ entitySlug: "rtt-attendance", rttSessionId: sessionId, teacherId: w.sameZone.teacherId, status: "present" })),
      ),
      { kind: "redirect", location: "/forbidden" },
      "a mentor writes nothing",
    );
  });
});

// ── in Bhoti ─────────────────────────────────────────────────────────────────

test("/attendance and a session's roster are in Bhoti", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("zone");
    await save(w.admin, sessionId, { [w.teacherId]: "late" });
    type Bundle = Record<string, Record<string, string>>;
    const bundle = (locale: string): Bundle => JSON.parse(readFileSync(join(SRC_DIR, "i18n", "locales", locale, "rtt.json"), "utf8"));
    const bo = bundle("bo");
    const en = bundle("en");
    const marking = (b: Bundle) => b.marking!;
    const attendance = (b: Bundle) => b.attendance!;

    request.locale = "bo";
    const html = text(await sessionHtml(w.admin, sessionId));
    for (const [label, local, english] of [
      ["the save button", marking(bo).save, marking(en).save],
      ["mark all present", marking(bo).allPresent, marking(en).allPresent],
      ["late", attendance(bo).late, attendance(en).late],
      ["not marked", marking(bo).notMarked, marking(en).notMarked],
    ] as const) {
      assert.ok(html.includes(local!), `${label}: ${local}`);
      assert.ok(!html.includes(english!), `${label}: no English "${english}"`);
    }
    const list = await listHtml(w.admin);
    assert.equal(list.kind, "returned");
    const listText = text(String((list as { value: unknown }).value));
    assert.ok(listText.includes(marking(bo).listTitle!));
    assert.ok(!listText.includes(marking(en).intro!));
  });
});

// ── at phone width ───────────────────────────────────────────────────────────

test("/attendance and a session's roster fit a phone: one column, rows that wrap", { skip }, async () => {
  const { phoneLayoutIssues } = await import("./_phone-layout.js");
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("district");
    await save(w.admin, sessionId, { [w.teacherId]: "late" });
    const list = await listHtml(w.admin);
    assert.equal(list.kind, "returned");
    assert.deepEqual(await phoneLayoutIssues(String((list as { value: unknown }).value)), [], "the list");
    assert.deepEqual(await phoneLayoutIssues(await sessionHtml(w.admin, sessionId, { saved: "1" })), [], "the roster");
  });
});

// SEC-7: plan E.8, no self-review. The page and the action already left a trainer off her own roster; an admin was marking herself.
test("SEC-7: an admin never marks her own row, on the page, in the action or through Mark all present; another admin does", { skip }, async () => {
  await withWorld(async (w) => {
    const { sessionId } = await w.sessionFor("zone");
    const colleague = await w.addTeacher("Colleague");
    const { rows: [before] } = await w.c.query(`SELECT user_id FROM teachers WHERE id = $1`, [w.teacherId]);
    await w.c.query(`UPDATE teachers SET user_id = $1 WHERE id = $2`, [w.admin.id, w.teacherId]);
    try {
      for (const who of [w.admin, w.superAdmin]) {
        const ids = rosterIds(await sessionHtml(who, sessionId));
        assert.ok(ids.includes(colleague.teacherId), `${who.role}: the others are on the roster`);
        assert.equal(ids.includes(w.teacherId), who !== w.admin, `${who.role}: her own row is ${who === w.admin ? "off" : "on"} the roster`);
      }
      assert.equal(why(await save(w.admin, sessionId, { [w.teacherId]: "present" })), "One of those teachers is not on this session's roster. Nothing was saved.");
      assert.equal((await save(w.admin, sessionId, {}, "all_present")).kind, "redirect");
      const done = await marks(w, sessionId);
      assert.equal(done.has(w.teacherId), false, "nor through Mark all present");
      assert.equal(done.get(colleague.teacherId)?.status, "present", "the others are marked");

      // Another admin takes hers. (The rtt-attendance data table, an admin's own correction tool, stays open to her too.)
      assert.deepEqual(await save(w.superAdmin, sessionId, { [w.teacherId]: "late" }), { kind: "redirect", location: `/attendance/${sessionId}?saved=1` });
      assert.equal((await marks(w, sessionId)).get(w.teacherId)?.marked_by_user_id, w.superAdmin.id);
    } finally {
      await w.c.query(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [sessionId]);
      await w.c.query(`UPDATE teachers SET user_id = $1 WHERE id = $2`, [before.user_id, w.teacherId]);
    }
  });
});
