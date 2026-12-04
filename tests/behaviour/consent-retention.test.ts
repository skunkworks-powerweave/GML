// Consent form retention behind the legal gate (spec 172, AP-G):
// lib/consent-retention.ts, /admin/programmes/consent/retention and its
// action, against Postgres and an in-process Storage (./_storage.ts).
//
// The rule: an original is due 90 days (IST) after the last enrolment in its
// scope ended -- the form's programme, or all of hers for a general form --
// and never while one is open or when she was never enrolled. The gate:
// unless CONSENT_ORIGINAL_DELETION is exactly "enabled", nothing deletes
// anything and the page is a report for everyone. With it on, only a super
// admin deletes, only forms still due under lock: the file, its name and the
// review note go, the status stays (so "verified" still counts), each form is
// audited with its object key, and the document answers 410. A re-enrolment
// racing a run waits for it.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { stubSupabaseServer, request, render, withAppRouter, openingTags, attr, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome, form } from "./_server-actions.js";
import { connect, needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { startFakeStorage } from "./_storage.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const ASCEND = "00000000-0000-0000-0000-000000000102";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const PAGE = "/admin/programmes/consent/retention";
const GATE = "CONSENT_ORIGINAL_DELETION";

const lib = () => import("../../apps/web/src/lib/consent-retention.ts");
const retentionPage = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/retention/page.tsx");
const retentionActions = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/retention/actions.ts");

/** "YYYY-MM-DD" plus `n` days. */
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const todayIst = async () => (await import("../../apps/web/src/lib/teaching/records.ts")).todayInProgramme();

/** Poll until `check` is true (10 s at most). */
async function until(what: string, check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting: ${what}`);
}

/** Run `body` with the gate set to `value` (undefined: unset), and put it back. */
async function withGate<T>(value: string | undefined, body: () => Promise<T>): Promise<T> {
  const before = process.env[GATE];
  if (value === undefined) delete process.env[GATE];
  else process.env[GATE] = value;
  try {
    return await body();
  } finally {
    if (before === undefined) delete process.env[GATE];
    else process.env[GATE] = before;
  }
}

/** This file's own participants, enrolments and consent forms; every row is removed again by `f.cleanup`. */
function world(f: Fixture, t: string) {
  let n = 0;
  const cohort = (label: string, programme = ASCEND) => f.row("cohorts", { programme_id: programme, code: `${label}${t.slice(-8)}`, label: `Retention ${label} ${t}` });
  const person = (name: string, extra: Record<string, unknown> = {}) =>
    f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na", ...extra });
  const enrol = (participant: string, cohortId: string, status: string, endedOn: string | null, programme = ASCEND) =>
    f.row("programme_enrolments", { programme_id: programme, cohort_id: cohortId, ascend_participant_id: participant, status, ended_on: endedOn });
  const consent = async (participant: string, programme: string | null, status = "verified", extra: Record<string, unknown> = {}) => {
    n += 1;
    const key = `consent/${t}/${n}.pdf`;
    const file = await f.row("files", {
      bucket: "documents",
      object_key: key,
      mime_type: "application/pdf",
      kind: "attachment",
      status: "stored",
      original_filename: `signed form ${n}.pdf`,
    });
    const now = new Date();
    const id = await f.row("consent_documents", {
      participant_id: participant,
      programme_id: programme,
      file_id: file,
      status,
      ...(status === "verified" || status === "rejected" ? { reviewed_at: now } : {}),
      ...(status === "withdrawn" ? { withdrawn_at: now } : {}),
      ...(status === "erased" ? { erased_at: now } : {}),
      ...extra,
    });
    return { id, file, key };
  };
  return { cohort, person, enrol, consent };
}

test("the expiry matrix: 90 days (IST) after the last enrolment in scope ends, never while one is open or when none exists", { skip }, async () => {
  const { consentRetention, CONSENT_RETENTION_DAYS } = await lib();
  assert.equal(CONSENT_RETENTION_DAYS, 90);
  await withClient(async (c) => {
    const t = tag("retain-matrix");
    const f = fixture(c, t);
    const w = world(f, t);
    const today = await todayIst();
    const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;
    try {
      const other = await f.row("programmes", { code: `rt${t.slice(-8)}`, name: `Retention elsewhere ${t}`, workflow: "tracking" });
      const [a, b, x] = [await w.cohort("a"), await w.cohort("b"), await w.cohort("x", other)];
      const state = new Map<string, { state: string; endedOn: string | null; deleteAfter: string | null }>();

      const open = await w.person("Open");
      await w.enrol(open, a, "active", null);
      const paused = await w.person("Paused");
      await w.enrol(paused, a, "paused", null);
      const day89 = await w.person("Closed89");
      await w.enrol(day89, a, "withdrawn", addDays(today, -89));
      const day90 = await w.person("Closed90");
      await w.enrol(day90, a, "completed", addDays(today, -90));
      const withdrawn = await w.person("Withdrawn");
      await w.enrol(withdrawn, a, "withdrawn", addDays(today, -200));
      const notCompleted = await w.person("NotCompleted");
      await w.enrol(notCompleted, a, "not_completed", addDays(today, -150));
      const reenrolled = await w.person("Reenrolled");
      await w.enrol(reenrolled, a, "completed", addDays(today, -300));
      await w.enrol(reenrolled, b, "active", null);
      // Her last enrolment decides: an older one closed long ago, a later one 10 days ago.
      const twice = await w.person("Twice");
      await w.enrol(twice, a, "withdrawn", addDays(today, -400));
      await w.enrol(twice, b, "completed", addDays(today, -10));
      // A general form covers every enrolment: one open elsewhere keeps it. Her ASCEND form is due.
      const general = await w.person("General");
      await w.enrol(general, a, "completed", addDays(today, -200));
      await w.enrol(general, x, "active", null, other);
      // Never enrolled in the form's programme (enrolled elsewhere only), or never at all.
      const elsewhere = await w.person("Elsewhere");
      await w.enrol(elsewhere, x, "completed", addDays(today, -200), other);
      const never = await w.person("Never");
      const statuses = await w.person("Statuses");
      await w.enrol(statuses, a, "withdrawn", addDays(today, -120));

      const forms = {
        open: await w.consent(open, ASCEND),
        paused: await w.consent(paused, ASCEND),
        day89: await w.consent(day89, ASCEND, "received"),
        day90: await w.consent(day90, ASCEND),
        withdrawn: await w.consent(withdrawn, ASCEND),
        notCompleted: await w.consent(notCompleted, ASCEND),
        reenrolled: await w.consent(reenrolled, ASCEND),
        twice: await w.consent(twice, ASCEND),
        generalForm: await w.consent(general, null),
        generalAscend: await w.consent(general, ASCEND),
        elsewhere: await w.consent(elsewhere, ASCEND),
        elsewhereGeneral: await w.consent(elsewhere, null),
        never: await w.consent(never, ASCEND),
        superseded: await w.consent(statuses, ASCEND, "superseded"),
        rejected: await w.consent(statuses, ASCEND, "rejected", { review_note: "Unsigned" }),
        withdrawnForm: await w.consent(statuses, ASCEND, "withdrawn"),
        erased: await w.consent(statuses, ASCEND, "erased"),
        deleted: await w.consent(statuses, null, "verified", { original_deleted_at: new Date() }),
      };
      const ids = Object.values(forms).map((x) => x.id);
      for (const r of await consentRetention(db, today, { consentIds: ids })) state.set(r.consentId, r);
      const said = (k: keyof typeof forms) => state.get(forms[k].id)?.state ?? "not listed";

      assert.equal(said("open"), "participating", "an open enrolment keeps the original");
      assert.equal(said("paused"), "participating", "paused is still taking part");
      assert.equal(said("day89"), "not_yet", "closed 89 days ago");
      assert.equal(state.get(forms.day89.id)!.deleteAfter, addDays(today, 1));
      assert.equal(said("day90"), "due", "closed exactly 90 days ago (IST)");
      assert.deepEqual(
        { endedOn: state.get(forms.day90.id)!.endedOn, deleteAfter: state.get(forms.day90.id)!.deleteAfter },
        { endedOn: addDays(today, -90), deleteAfter: today },
      );
      assert.equal(said("withdrawn"), "due", "withdrawn ends participation");
      assert.equal(said("notCompleted"), "due", "not completed ends participation");
      assert.equal(said("reenrolled"), "participating", "a re-enrolment in a later cohort stops the clock");
      assert.equal(said("twice"), "not_yet", "the last enrolment to end decides");
      assert.equal(state.get(forms.twice.id)!.deleteAfter, addDays(today, 80));
      assert.equal(said("generalForm"), "participating", "a general form: an open enrolment in another programme keeps it");
      assert.equal(said("generalAscend"), "due", "a programme's form: only that programme's enrolments count");
      assert.equal(said("elsewhere"), "never_enrolled", "never enrolled in the form's programme: a person decides");
      assert.equal(said("elsewhereGeneral"), "due", "a general form counts her enrolment elsewhere");
      assert.equal(said("never"), "never_enrolled");
      assert.equal(state.get(forms.never.id)!.deleteAfter, null);
      for (const k of ["superseded", "rejected", "withdrawnForm"] as const) assert.equal(said(k), "due", `a ${k} form is an original too`);
      assert.equal(said("erased"), "not listed", "an erased form is gone already");
      assert.equal(said("deleted"), "not listed", "a deleted original is gone already");
      assert.equal(state.size, ids.length - 2);
      assert.equal((await consentRetention(db, addDays(today, -1), { consentIds: [forms.day90.id] }))[0]!.state, "not_yet", "a day earlier it was not due");
    } finally {
      await f.cleanup();
    }
  });
});

test("with the gate unset, \"true\" or \"1\", nothing deletes anything, and the page is a report for everyone, in en, hi and bo", { skip }, async () => {
  const { deleteDueOriginals } = await lib();
  const page = await retentionPage();
  const { deleteOriginalsAction } = await retentionActions();
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  await withClient(async (c) => {
    const t = tag("retain-gate");
    const f = fixture(c, t);
    const w = world(f, t);
    const storage = await startFakeStorage();
    const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const sa = { id: await f.user("super_admin", "sa"), role: "super_admin" };
      const pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const today = await todayIst();
      const cohort = await w.cohort("g");
      const her = await w.person("Due");
      await w.enrol(her, cohort, "completed", addDays(today, -200));
      const due = await w.consent(her, ASCEND, "rejected", { review_note: "Unsigned" });
      storage.put("documents", due.key, PDF, "application/pdf");
      const snapshot = async () => ({
        consent: (await c.query(`SELECT status, review_note, original_deleted_at FROM consent_documents WHERE id = $1`, [due.id])).rows[0],
        file: (await c.query(`SELECT deleted_at, original_filename FROM files WHERE id = $1`, [due.file])).rows[0],
        stored: !!storage.get("documents", due.key),
        audit: Number((await c.query(`SELECT count(*) FROM audit_log WHERE entity_id = $1 OR (user_id = $2 AND action LIKE 'consent.%')`, [due.id, sa.id])).rows[0].count),
      });
      const before = await snapshot();
      assert.deepEqual(before.consent, { status: "rejected", review_note: "Unsigned", original_deleted_at: null });
      assert.equal(before.stored, true);

      for (const value of [undefined, "true", "1", "Enabled", ""]) {
        await withGate(value, async () => {
          assert.deepEqual(await deleteDueOriginals(db, sa, [due.id], today), { ok: false, error: "gate_closed" }, `gate ${String(value)}: the lib refuses`);
          signIn(sa);
          assert.deepEqual(
            await outcome(() => deleteOriginalsAction(form({ consentId: due.id, confirm: "yes" }))),
            { kind: "redirect", location: `${PAGE}?error=gate_closed` },
            `gate ${String(value)}: the action refuses`,
          );
          assert.deepEqual(await snapshot(), before, `gate ${String(value)}: rows, file, storage and audit untouched`);
        });
      }

      await withGate(undefined, async () => {
        try {
          for (const locale of ["en", "hi", "bo"] as const) {
            request.locale = locale;
            const gateOff = (loadMessages(locale) as any).admin.consent.retention.gateOff as string;
            for (const who of [sa, pa]) {
              signIn(who);
              const r = await outcome(async () => render(withAppRouter(await page.default({ searchParams: Promise.resolve({}) }))));
              assert.equal(r.kind, "returned");
              const html = String((r as { value: unknown }).value);
              assert.ok(decodeEntities(html).includes(gateOff), `${locale}, ${who.role}: the gate-off sentence`);
              assert.equal(openingTags(html, "form").length, 0, `${locale}, ${who.role}: no delete form`);
              const row = openingTags(html, "tr").find((tg) => attr(tg, "data-consent-id") === due.id);
              assert.equal(row && attr(row, "data-state"), "due", `${locale}: the due form is listed`);
            }
          }
        } finally {
          request.locale = "en";
        }
      });
      signIn({ id: await f.user("member", "m"), role: "member" });
      assert.deepEqual(await outcome(async () => page.default({ searchParams: Promise.resolve({}) })), { kind: "redirect", location: "/forbidden" }, "admins only");
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
});

test("with the gate enabled: a super admin deletes only what is still due; the status stays, the document is 410, every form is audited", { skip }, async () => {
  const { deleteDueOriginals, consentRetention } = await lib();
  const page = await retentionPage();
  const { deleteOriginalsAction } = await retentionActions();
  const queue = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/page.tsx");
  const { GET } = await import("../../apps/web/src/app/api/documents/[id]/route.ts");
  const { consentFor, cohortProgress } = await import("../../apps/web/src/lib/programmes/progress.ts");
  await withClient(async (c) => {
    const t = tag("retain-run");
    const f = fixture(c, t);
    const w = world(f, t);
    const storage = await startFakeStorage();
    const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;
    const view = async (who: { id: string; role: string }, fileId: string) => {
      signIn(who);
      return (await GET(new Request(`http://app.test/api/documents/${fileId}`), { params: Promise.resolve({ id: fileId }) })).status;
    };
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const sa = { id: await f.user("super_admin", "sa"), role: "super_admin" };
      const pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const dolma = { id: await f.user("member", "dolma"), role: "member" };
      const today = await todayIst();
      const cohort = await w.cohort("r");
      const later = await w.cohort("l");

      // Dolma's participation ended long ago: her verified form is due, and so is the
      // older one it replaced, which is not sent here and stays hers to read (L-2).
      const her = await w.person("Dolma", { user_id: dolma.id });
      await w.enrol(her, cohort, "completed", addDays(today, -200));
      const verified = await w.consent(her, ASCEND, "verified", { review_note: "Checked against the register" });
      const earlier = await w.consent(her, ASCEND, "superseded");
      // Pema's is due, but she is enrolled again after the page rendered.
      const pema = await w.person("Pema");
      await w.enrol(pema, cohort, "withdrawn", addDays(today, -150));
      const pemaForm = await w.consent(pema, ASCEND, "rejected", { review_note: "Unsigned" });
      // Tsering is still taking part: not due, and refused even when sent.
      const tsering = await w.person("Tsering");
      await w.enrol(tsering, cohort, "active", null);
      const tseringForm = await w.consent(tsering, ASCEND, "received");
      const mine = [verified, earlier, pemaForm, tseringForm];
      for (const x of mine) storage.put("documents", x.key, PDF, "application/pdf");

      await withGate("enabled", async () => {
        // A programme admin reads the page but gets no form, and may not delete.
        signIn(pa);
        let html = String(((await outcome(async () => render(withAppRouter(await page.default({ searchParams: Promise.resolve({}) }))))) as { value: unknown }).value);
        assert.ok(html.includes('data-retention-gate="on"'));
        assert.equal(openingTags(html, "form").length, 0, "a programme admin is not offered deletion");
        assert.deepEqual(await outcome(() => deleteOriginalsAction(form({ consentId: verified.id, confirm: "yes" }))), { kind: "redirect", location: "/forbidden" });
        assert.deepEqual(await deleteDueOriginals(db, pa, [verified.id], today), { ok: false, error: "forbidden" });

        // A super admin's form carries the due rows, not the others.
        signIn(sa);
        html = String(((await outcome(async () => render(withAppRouter(await page.default({ searchParams: Promise.resolve({}) }))))) as { value: unknown }).value);
        const sent = new Set(openingTags(html, "input").filter((tg) => attr(tg, "name") === "consentId").map((tg) => attr(tg, "value")));
        for (const x of [verified, earlier, pemaForm]) assert.ok(sent.has(x.id), "a due form is in the form");
        assert.ok(!sent.has(tseringForm.id), "a form still in use is not");
        assert.deepEqual(await outcome(() => deleteOriginalsAction(form({ consentId: verified.id }))), { kind: "redirect", location: `${PAGE}?error=confirm` }, "the box must be ticked");

        assert.equal(await view(dolma, verified.file), 200, "before the run she reads her form");
        const totalsBefore = (await cohortProgress(db, cohort)).totals.consent;

        // After the page rendered, Pema is enrolled again.
        await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: later, ascend_participant_id: pema, status: "active" });
        const run = await deleteDueOriginals(db, sa, [verified.id, pemaForm.id, tseringForm.id, verified.id], today);
        assert.deepEqual(run, { ok: true, deleted: [verified.id], skipped: [pemaForm.id, tseringForm.id] });

        // The status and its verification stay; the file, its name and the review note go.
        const row = (await c.query(`SELECT status, review_note, reviewed_at, original_deleted_at, original_deleted_by_user_id FROM consent_documents WHERE id = $1`, [verified.id])).rows[0];
        assert.equal(row.status, "verified");
        assert.equal(row.review_note, null);
        assert.ok(row.reviewed_at, "who verified it and when are kept");
        assert.ok(row.original_deleted_at);
        assert.equal(row.original_deleted_by_user_id, sa.id);
        const file = (await c.query(`SELECT deleted_at, original_filename FROM files WHERE id = $1`, [verified.file])).rows[0];
        assert.ok(file.deleted_at);
        assert.equal(file.original_filename, null);
        for (const x of [pemaForm, tseringForm]) {
          const skipped = (await c.query(`SELECT c.review_note, c.original_deleted_at, f.deleted_at, f.original_filename FROM consent_documents c JOIN files f ON f.id = c.file_id WHERE c.id = $1`, [x.id])).rows[0];
          assert.equal(skipped.original_deleted_at, null, "a skipped form is untouched");
          assert.equal(skipped.deleted_at, null);
          assert.ok(skipped.original_filename);
        }

        // Storage lost exactly the deleted object.
        assert.deepEqual(storage.keys("documents", `consent/${t}/`), [earlier, pemaForm, tseringForm].map((x) => x.key).sort());

        // One row per deleted form, with what the DR runbook needs, and one for the run.
        const audit = (await c.query(`SELECT action, entity_type, entity_id, user_id, metadata FROM audit_log WHERE user_id = $1 AND action LIKE 'consent.%' ORDER BY created_at`, [sa.id])).rows;
        assert.deepEqual(audit.map((a) => a.action), ["consent.original_deleted", "consent.retention_run"]);
        assert.deepEqual(audit[0].metadata, {
          participantId: her,
          programmeId: ASCEND,
          status: "verified",
          participationEndedOn: addDays(today, -200),
          deleteAfter: addDays(today, -110),
          policyDays: 90,
          objectKey: verified.key,
        });
        assert.deepEqual([audit[0].entity_type, audit[0].entity_id], ["consent_document", verified.id]);
        assert.deepEqual([audit[1].entity_type, audit[1].entity_id, audit[1].metadata], ["consent_document", null, { requested: 3, deleted: 1, skipped: 2 }]);

        // The original is gone to her and to an admin; her consent still counts as verified.
        assert.equal(await view(dolma, verified.file), 410);
        assert.equal(await view(pa, verified.file), 410);
        await c.query(`UPDATE ascend_participants SET active = false WHERE id = $1`, [her]);
        assert.equal(await view(dolma, earlier.file), 200, "her earlier form is still hers to read, her profile deactivated or not (L-2)");
        assert.equal((await consentFor(db, her, ASCEND)).state, "verified");
        assert.deepEqual((await cohortProgress(db, cohort)).totals.consent, totalsBefore, "the cohort's consent figures are unchanged");
        assert.deepEqual(await consentRetention(db, today, { consentIds: [verified.id] }), [], "it leaves the dry run");

        // The queue keeps the row, says when, and offers no link to the original.
        signIn(pa);
        const q = String(((await outcome(async () => render(withAppRouter(await queue.default({ searchParams: Promise.resolve({}) }))))) as { value: unknown }).value);
        assert.ok(q.includes(`data-consent-id="${verified.id}"`), "the row stays on the queue");
        assert.ok(!q.includes(`/api/documents/${verified.file}`), "no link to a deleted original");
        assert.ok(q.includes(`href="${PAGE}"`), "the queue links to the retention page");

        // A second run deletes nothing, and writes nothing.
        assert.deepEqual(await deleteDueOriginals(db, sa, [verified.id], today), { ok: false, error: "none" });
        signIn(sa);
        assert.deepEqual(await outcome(() => deleteOriginalsAction(form({ consentId: [verified.id, pemaForm.id], confirm: "yes" }))), { kind: "redirect", location: `${PAGE}?error=none` });
        assert.equal(Number((await c.query(`SELECT count(*) FROM audit_log WHERE user_id = $1 AND action LIKE 'consent.%'`, [sa.id])).rows[0].count), 2);

        // Through the page's action: Dolma's earlier form, sent as the page sends it.
        assert.deepEqual(await outcome(() => deleteOriginalsAction(form({ consentId: [earlier.id, "not-a-uuid"], confirm: "yes" }))), { kind: "redirect", location: `${PAGE}?done=deleted` });
        assert.ok((await c.query(`SELECT original_deleted_at FROM consent_documents WHERE id = $1`, [earlier.id])).rows[0].original_deleted_at);
        assert.equal(storage.get("documents", earlier.key), undefined);
        assert.equal(await view(dolma, earlier.file), 410);
      });
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
});

test("the race: a re-enrolment that arrives while a run holds her lock waits for it, so the run's check under lock decides", { skip }, async () => {
  const { deleteDueOriginals } = await lib();
  await withClient(async (c) => {
    const t = tag("retain-race");
    const f = fixture(c, t);
    const w = world(f, t);
    const storage = await startFakeStorage();
    const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;
    let holder: Client | null = null;
    let enroller: Client | null = null;
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const sa = { id: await f.user("super_admin", "sa"), role: "super_admin" };
      const today = await todayIst();
      const [cohort, later] = [await w.cohort("q"), await w.cohort("z")];
      const her = await w.person("Racing");
      await w.enrol(her, cohort, "completed", addDays(today, -200));
      const x = await w.consent(her, ASCEND);
      storage.put("documents", x.key, PDF, "application/pdf");
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [her]);

      await withGate("enabled", async () => {
        // Hold the form's row so the run stops between its two locks: hers taken, the form's awaited.
        holder = await connect();
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM consent_documents WHERE id = $1 FOR UPDATE`, [x.id]);
        const holderPid = (await holder.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid as number;
        const run = deleteDueOriginals(db, sa, [x.id], today);
        let runPid = 0;
        await until("the run waits on the form", async () => {
          const r = await c.query(`SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [holderPid]);
          runPid = (r.rows[0]?.pid as number) ?? 0;
          return runPid > 0;
        });

        // She is enrolled again from another connection: the insert waits for the run's lock on her.
        enroller = await connect();
        const enrollerPid = (await enroller.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid as number;
        const enrolment = enroller.query(
          `INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status) VALUES ($1, $2, $3, 'active') RETURNING id`,
          [ASCEND, later, her],
        );
        await until("the re-enrolment waits on the run", async () => {
          const r = await c.query(`SELECT pg_blocking_pids($1) AS blockers`, [enrollerPid]);
          return (r.rows[0].blockers as number[]).includes(runPid);
        });

        // Let the run go on: its check under lock does not see the waiting enrolment, so it deletes.
        await holder.query("COMMIT");
        assert.deepEqual(await run, { ok: true, deleted: [x.id], skipped: [] });
        assert.ok((await enrolment).rows[0].id, "the re-enrolment then goes in");
        assert.ok((await c.query(`SELECT original_deleted_at FROM consent_documents WHERE id = $1`, [x.id])).rows[0].original_deleted_at);

        // Enrolled before the next run looks: nothing of hers is deleted.
        const y = await w.consent(her, ASCEND, "superseded");
        assert.deepEqual(await deleteDueOriginals(db, sa, [y.id], today), { ok: false, error: "none" });
      });
    } finally {
      await (holder as Client | null)?.query("ROLLBACK").catch(() => undefined);
      await (holder as Client | null)?.end().catch(() => undefined);
      await (enroller as Client | null)?.end().catch(() => undefined);
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
});

test("a form still waiting for review whose original was deleted is not verified or rejected any more, and the queue offers neither", { skip }, async () => {
  const { deleteDueOriginals } = await lib();
  const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
  const queue = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/page.tsx");
  await withClient(async (c) => {
    const t = tag("retain-review");
    const f = fixture(c, t);
    const w = world(f, t);
    const storage = await startFakeStorage();
    const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const sa = { id: await f.user("super_admin", "sa"), role: "super_admin" };
      const pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const today = await todayIst();
      const her = await w.person("Unreviewed");
      await w.enrol(her, await w.cohort("u"), "completed", addDays(today, -200));
      const x = await w.consent(her, ASCEND, "received");
      storage.put("documents", x.key, PDF, "application/pdf");
      await withGate("enabled", async () => {
        assert.deepEqual(await deleteDueOriginals(db, sa, [x.id], today), { ok: true, deleted: [x.id], skipped: [] });
      });

      // Nobody saw it and nobody can now: no verification without the form, and no new note where the note went.
      assert.deepEqual(await changeConsent(pa, x.id, "verified", null), { ok: false, error: "state" });
      assert.deepEqual(await changeConsent(pa, x.id, "rejected", "Unsigned"), { ok: false, error: "state" });
      const row = (await c.query(`SELECT status, reviewed_at, reviewed_by_user_id, review_note FROM consent_documents WHERE id = $1`, [x.id])).rows[0];
      assert.deepEqual(row, { status: "received", reviewed_at: null, reviewed_by_user_id: null, review_note: null });
      const reviews = await c.query(`SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action IN ('consent.verified', 'consent.rejected')`, [x.id]);
      assert.equal(Number(reviews.rows[0].count), 0);

      signIn(pa);
      const q = String(((await outcome(async () => render(withAppRouter(await queue.default({ searchParams: Promise.resolve({}) }))))) as { value: unknown }).value);
      const at = q.indexOf(`data-consent-id="${x.id}"`);
      assert.ok(at >= 0, "the row stays on the queue");
      const li = q.slice(at, q.indexOf("</li>", at));
      assert.doesNotMatch(li, /value="(verified|rejected)"/, "no Verify or Reject for it");
      assert.match(li, /value="withdrawn"/, "a withdrawal can still be recorded");
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
});

test("an admin's replacement upload during a run takes her row first, as the run does, so one waits for the other instead of deadlocking", { skip }, async () => {
  const { deleteDueOriginals } = await lib();
  const { storeConsent } = await import("../../apps/web/src/lib/documents.ts");
  await withClient(async (c) => {
    const t = tag("retain-upload");
    const f = fixture(c, t);
    const w = world(f, t);
    const storage = await startFakeStorage();
    const db = (webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db }).db;
    let holder: Client | null = null;
    /** The backends waiting on `pid`. */
    const blockedBy = async (pid: number) =>
      (await c.query(`SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [pid])).rows.map((r) => r.pid as number);
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const sa = { id: await f.user("super_admin", "sa"), role: "super_admin" };
      const pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const today = await todayIst();
      const her = await w.person("Replaced");
      await w.enrol(her, await w.cohort("p"), "completed", addDays(today, -200));
      const x = await w.consent(her, ASCEND);
      storage.put("documents", x.key, PDF, "application/pdf");
      // The replacement storeConsent makes: its row goes first, then its file.
      f.defer(`DELETE FROM files WHERE object_key LIKE $1`, [`consent/${her}/%`]);
      f.defer(`DELETE FROM consent_documents WHERE participant_id = $1 AND supersedes_id IS NOT NULL`, [her]);

      await withGate("enabled", async () => {
        // Hold her form, so the upload queues on it first and the run starts behind it.
        holder = await connect();
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM consent_documents WHERE id = $1 FOR UPDATE`, [x.id]);
        const holderPid = (await holder.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid as number;
        const upload = storeConsent({ actor: pa, participantId: her, programmeId: ASCEND, bytes: PDF, filename: "replacement.pdf" });
        let uploadPid = 0;
        await until("the upload waits on her form", async () => {
          uploadPid = (await blockedBy(holderPid))[0] ?? 0;
          return uploadPid > 0;
        });
        const run = deleteDueOriginals(db, sa, [x.id], today);
        await until("the run waits too", async () => [...(await blockedBy(holderPid)), ...(await blockedBy(uploadPid))].some((pid) => pid !== uploadPid));

        // Both finish: the upload replaces her form, then the run deletes the replaced original.
        await holder.query("COMMIT");
        const [stored, deleted] = await Promise.allSettled([upload, run]);
        assert.equal(stored.status, "fulfilled", `the upload: ${stored.status === "rejected" ? String(stored.reason) : ""}`);
        assert.equal(deleted.status, "fulfilled", `the run: ${deleted.status === "rejected" ? String(deleted.reason) : ""}`);
        const fresh = (stored as PromiseFulfilledResult<Awaited<typeof upload>>).value;
        assert.equal(fresh.ok, true);
        assert.deepEqual((deleted as PromiseFulfilledResult<Awaited<typeof run>>).value, { ok: true, deleted: [x.id], skipped: [] });
        const rows = (await c.query(`SELECT id, status, original_deleted_at FROM consent_documents WHERE participant_id = $1 ORDER BY created_at`, [her])).rows;
        assert.deepEqual(
          rows.map((r) => [r.id, r.status, r.original_deleted_at !== null]),
          [
            [x.id, "superseded", true],
            [fresh.ok ? fresh.consentId : "", "received", false],
          ],
        );
      });
    } finally {
      await (holder as Client | null)?.query("ROLLBACK").catch(() => undefined);
      await (holder as Client | null)?.end().catch(() => undefined);
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
});
