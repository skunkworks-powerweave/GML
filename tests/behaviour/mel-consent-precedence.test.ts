// Consent precedence (MEL finding F1): one rule for the questionnaire gate, the
// dashboard, the export, the participant's task and the digital form.
//
// A received or verified consent (hers for ASCEND, or a general one) counts
// unless an ASCEND or general consent was withdrawn or erased at or after the
// moment it was created. Before this rule every reader said "any verified
// consent wins", so an older verified GENERAL consent kept a participant's
// answers in the averages and the export, and kept the questionnaire open,
// after she withdrew from ASCEND.
//
// Timestamps are set explicitly (minutes from a fixed base) so the order of the
// rows never depends on the clock of the test process against the database's.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient } from "./_harness.js";
import { createRequire } from "node:module";
import { stubSupabaseServer, request } from "./_ui.js";
import { startFakeStorage } from "./_storage.js";
import { closeAppDb } from "./_server-actions.js";
import { appDb } from "./_review-world.js";
import { melWorld, type Person } from "./_mel-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const ASCEND = "00000000-0000-0000-0000-000000000102";
const survey = () => import("../../apps/web/src/lib/mel/survey.ts");
const dash = () => import("../../apps/web/src/lib/mel/dashboard.ts");
const progress = () => import("../../apps/web/src/lib/programmes/progress.ts");
const consentLib = () => import("../../apps/web/src/lib/mel/consent.ts");
const BASE = Date.parse("2026-11-01T10:00:00Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();
const NO_FILTER = { cohortId: null, districtId: null, zoneId: null, consent: null, baseline: null, endline: null };

type Given = {
  status: "received" | "verified" | "rejected" | "superseded" | "withdrawn" | "erased";
  programme: string | null;
  created: number;
  ended?: number;
  /** For "erased": the status it was erased FROM; changeConsent stamps withdrawn_at only for received and verified. */
  from?: "received" | "verified" | "rejected" | "superseded";
  /**
   * For "erased": a row as release rc.2 left it, erased with NO withdrawn_at. "audited" (and every erased row without this
   * flag) also has the consent.erased audit row changeConsent writes beside it (metadata.from); "unaudited" has none.
   */
  legacy?: "audited" | "unaudited";
};

/** Give `p` the consent rows in `rows`, oldest first, with the stated times. */
async function give(x: Awaited<ReturnType<typeof melWorld>>, p: Person, rows: Given[]) {
  for (const r of rows) {
    const id = await x.consent(p, r.status === "erased" ? "received" : r.status === "superseded" ? "received" : r.status, r.programme);
    await x.c.query(`UPDATE consent_documents SET created_at = $2, reviewed_at = CASE WHEN status = 'verified' THEN $2 ELSE reviewed_at END WHERE id = $1`, [id, at(r.created)]);
    if (r.status === "withdrawn") await x.c.query(`UPDATE consent_documents SET withdrawn_at = $2 WHERE id = $1`, [id, at(r.ended ?? r.created + 1)]);
    if (r.status === "superseded") await x.c.query(`UPDATE consent_documents SET status = 'superseded' WHERE id = $1`, [id]);
    if (r.status === "erased") {
      const from = r.from ?? "verified";
      // Erased as changeConsent leaves it: withdrawn_at is stamped when the form was received or verified.
      const stamp = !r.legacy && (from === "received" || from === "verified") ? at(r.ended ?? r.created + 1) : null;
      await x.c.query(`UPDATE consent_documents SET status = 'erased', erased_at = $2, withdrawn_at = $3 WHERE id = $1`, [id, at(r.ended ?? r.created + 1), stamp]);
      // changeConsent writes this audit row in the same transaction as the erasure; the rule reads it for a row with no withdrawn_at.
      if (r.legacy !== "unaudited") {
        await x.c.query(`INSERT INTO audit_log (action, entity_type, entity_id, metadata) VALUES ('consent.erased', 'consent_document', $1, jsonb_build_object('from', $2::text))`, [id, from]);
      }
    }
  }
}

/** What every reader says about `p`, with a baseline already submitted and an endline window open. */
async function readers(p: Person, x: Awaited<ReturnType<typeof melWorld>>) {
  const s = await survey();
  const d = await dash();
  const pr = await progress();
  const view = await s.surveyView(appDb(), p.user, "endline");
  const rows = await d.trackingRows(appDb(), NO_FILTER);
  const state = rows.find((r) => r.enrolmentId === p.enrolment)!.consent;
  const counted = (await d.submittedAnswers(appDb(), NO_FILTER)).some((a) => a.enrolmentId === p.enrolment);
  const exported = (await d.responseExport(appDb(), NO_FILTER)).some((r) => r.ref === p.enrolment);
  const task = (await pr.consentFor(appDb(), p.participant, ASCEND)).state;
  void x;
  return { gate: view.state === "open" ? "open" : (view as { reason?: string }).reason ?? view.state, state, counted, exported, task };
}

const COUNTS = { gate: "open", counted: true, exported: true } as const;
const EXCLUDED = { counted: false, exported: false, gate: "consent_needed" } as const;

test("one rule everywhere: a withdrawal or erasure of ASCEND consent, hers or general, outranks an older received or verified consent; a newer one counts again", { skip }, async () => {
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-cp1");
    try {
      await x.openWindow(x.cohort, "endline");
      const cases: Array<{ name: string; rows: Given[]; want: Record<string, unknown> }> = [
        // The reported defect: an older verified GENERAL consent, then she withdrew her ASCEND one.
        { name: "general verified, ASCEND withdrawn later", rows: [{ status: "verified", programme: null, created: 0 }, { status: "withdrawn", programme: ASCEND, created: 10, ended: 20 }], want: { ...EXCLUDED, state: "withdrawn", task: "none" } },
        // The same with the withdrawal recorded on the general consent itself.
        { name: "general withdrawn, ASCEND verified earlier", rows: [{ status: "verified", programme: ASCEND, created: 0 }, { status: "withdrawn", programme: null, created: 5, ended: 20 }], want: { ...EXCLUDED, state: "withdrawn", task: "none" } },
        // Erasure is a withdrawal too.
        { name: "general verified, ASCEND erased later", rows: [{ status: "verified", programme: null, created: 0 }, { status: "erased", programme: ASCEND, created: 10, ended: 20 }], want: { ...EXCLUDED, state: "erased", task: "none" } },
        // She consented again after the withdrawal: the newer consent counts.
        { name: "ASCEND withdrawn, then received anew", rows: [{ status: "verified", programme: null, created: 0 }, { status: "withdrawn", programme: ASCEND, created: 10, ended: 20 }, { status: "received", programme: ASCEND, created: 30 }], want: { ...COUNTS, state: "received", task: "received" } },
        { name: "ASCEND withdrawn, then verified anew", rows: [{ status: "withdrawn", programme: ASCEND, created: 10, ended: 20 }, { status: "verified", programme: ASCEND, created: 30 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        // A general consent given after an ASCEND withdrawal also counts (it is newer than it).
        { name: "ASCEND withdrawn, then a general one", rows: [{ status: "withdrawn", programme: ASCEND, created: 10, ended: 20 }, { status: "verified", programme: null, created: 30 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        // The tie goes to the withdrawal.
        { name: "withdrawn at the very moment the consent was created", rows: [{ status: "verified", programme: null, created: 20 }, { status: "withdrawn", programme: ASCEND, created: 5, ended: 20 }], want: { ...EXCLUDED, state: "withdrawn", task: "none" } },
        // Erasing a form that was only ever rejected or superseded is housekeeping: her newer consent stands.
        { name: "newer consent, older rejected form erased later", rows: [{ status: "verified", programme: ASCEND, created: 10 }, { status: "erased", from: "rejected", programme: null, created: 0, ended: 40 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        { name: "newer consent, older superseded form erased later", rows: [{ status: "erased", from: "superseded", programme: ASCEND, created: 0, ended: 40 }, { status: "verified", programme: ASCEND, created: 10 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        // Rows as release rc.2 left them: erased with no withdrawn_at (consent-rule.ts, LEGACY ROWS).
        { name: "legacy: general verified, ASCEND erased from verified", rows: [{ status: "verified", programme: null, created: 0 }, { status: "erased", from: "verified", legacy: "audited", programme: ASCEND, created: 10, ended: 20 }], want: { ...EXCLUDED, state: "erased", task: "none" } },
        { name: "legacy: erased from received, audited", rows: [{ status: "verified", programme: null, created: 0 }, { status: "erased", from: "received", legacy: "audited", programme: ASCEND, created: 10, ended: 20 }], want: { ...EXCLUDED, state: "erased", task: "none" } },
        { name: "legacy: erased with no audit row fails closed", rows: [{ status: "verified", programme: null, created: 0 }, { status: "erased", from: "verified", legacy: "unaudited", programme: ASCEND, created: 10, ended: 20 }], want: { ...EXCLUDED, state: "erased", task: "none" } },
        { name: "legacy: erased then consented anew", rows: [{ status: "verified", programme: null, created: 0 }, { status: "erased", from: "verified", legacy: "audited", programme: ASCEND, created: 10, ended: 20 }, { status: "verified", programme: ASCEND, created: 30 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        { name: "legacy: older rejected form erased, newer consent stands", rows: [{ status: "verified", programme: ASCEND, created: 10 }, { status: "erased", from: "rejected", legacy: "audited", programme: null, created: 0, ended: 40 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        { name: "legacy: older superseded form erased, newer consent stands", rows: [{ status: "erased", from: "superseded", legacy: "audited", programme: ASCEND, created: 0, ended: 40 }, { status: "verified", programme: ASCEND, created: 10 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        // Without the audit row a housekeeping erasure cannot be told from a withdrawal: closed, not open.
        { name: "legacy: unaudited erasure beside a newer consent fails closed", rows: [{ status: "erased", from: "superseded", legacy: "unaudited", programme: ASCEND, created: 0, ended: 40 }, { status: "verified", programme: ASCEND, created: 10 }], want: { ...EXCLUDED, state: "erased", task: "none" } },
        // Nothing withdrawn: the old behaviour stands.
        { name: "general verified only", rows: [{ status: "verified", programme: null, created: 0 }], want: { ...COUNTS, state: "verified", task: "verified" } },
        { name: "ASCEND received only", rows: [{ status: "received", programme: ASCEND, created: 0 }], want: { ...COUNTS, state: "received", task: "received" } },
        { name: "no consent at all", rows: [], want: { ...EXCLUDED, state: "none", task: "none" } },
      ];
      for (const k of cases) {
        const p = await x.person(k.name.replace(/[^a-z]/gi, "").slice(0, 14) + String(cases.indexOf(k)));
        await give(x, p, k.rows);
        await x.respond(p, "baseline", 3);
        const got = await readers(p, x);
        assert.deepEqual({ gate: got.gate, state: got.state, counted: got.counted, exported: got.exported, task: got.task }, k.want, k.name);
      }
    } finally {
      await x.finish();
    }
  });
});

test("after withdrawing from ASCEND with a general consent still on file, she may consent anew; with a live consent she may not", { skip }, async () => {
  const lib = await consentLib();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-cp2");
    try {
      const form = (name: string) => ({
        partA: {
          fullName: `Dolma ${name} ${x.t}`,
          designation: "Principal",
          zone: "Leh",
          institution: "GHS Leh",
          qualification: "M.Ed",
          totalExperienceYears: "20",
          timeInCurrent: { years: "3", months: "4" },
          previousTraining: { attended: false, details: "" },
          mobile: "+91 98765 43210",
          email: `dolma.${name}.${x.t}@example.test`,
        },
        commitments: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), true])),
        partC: true,
        declaration: true,
        signerName: `Dolma ${name} ${x.t}`,
        place: "Leh",
      });
      // Live general consent: a second one is refused, as before.
      const live = await x.person("live");
      await give(x, live, [{ status: "verified", programme: null, created: 0 }]);
      assert.deepEqual(await lib.submitDigitalConsent(appDb(), { id: live.user, role: "member" }, form("live")), { ok: false, error: "conflict" });

      // The general consent is older than her ASCEND withdrawal: nothing is in force, so she can consent anew.
      const back = await x.person("back");
      await give(x, back, [{ status: "verified", programme: null, created: 0 }, { status: "withdrawn", programme: ASCEND, created: 10, ended: 20 }]);
      const res = await lib.submitDigitalConsent(appDb(), { id: back.user, role: "member" }, form("back"));
      assert.equal((res as { ok?: boolean }).ok, true, JSON.stringify(res));
      // The new consent is newer than the withdrawal, so it is the one in force.
      await x.openWindow(x.cohort, "endline");
      const got = await readers(back, x);
      assert.equal(got.state, "received");
      assert.equal(got.gate, "open");
    } finally {
      await x.finish();
    }
  });
});

test("a consent a withdrawal has ended is retired, not blocking, when she consents again by form or by upload", { skip }, async () => {
  const lib = await consentLib();
  const { storeConsent } = await import("../../apps/web/src/lib/documents.ts");
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-cp3");
    const storage = await startFakeStorage();
    const participants: string[] = [];
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const statuses = async (p: Person) => (await c.query(`SELECT status, programme_id, supersedes_id, id FROM consent_documents WHERE participant_id = $1 ORDER BY created_at, id`, [p.participant])).rows;
      // Her ASCEND consent is dead: a general one was withdrawn after it. The ASCEND row still holds the one-current slot.
      const dead = async (name: string) => {
        const p = await x.person(name);
        participants.push(p.participant);
        await give(x, p, [{ status: "verified", programme: ASCEND, created: 0 }, { status: "withdrawn", programme: null, created: 5, ended: 20 }]);
        return p;
      };
      const formFor = (name: string) => ({
        partA: { fullName: `Dolma ${name} ${x.t}`, designation: "Principal", zone: "Leh", institution: "GHS Leh", qualification: "M.Ed", totalExperienceYears: "20", timeInCurrent: { years: "3", months: "4" }, previousTraining: { attended: false, details: "" }, mobile: "+91 98765 43210", email: `dolma.${name}.${x.t}@example.test` },
        commitments: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), true])),
        partC: true,
        declaration: true,
        signerName: `Dolma ${name} ${x.t}`,
        place: "Leh",
      });

      // By the digital form: accepted, the dead row is superseded and the new one points at it.
      const a = await dead("viaform");
      const res = await lib.submitDigitalConsent(appDb(), { id: a.user, role: "member" }, formFor("viaform"));
      assert.equal((res as { ok?: boolean }).ok, true, JSON.stringify(res));
      const rowsA = await statuses(a);
      const old = rowsA.find((r) => r.status === "superseded")!;
      const fresh = rowsA.find((r) => r.status === "received")!;
      assert.ok(old && fresh, JSON.stringify(rowsA.map((r) => r.status)));
      assert.equal(fresh.supersedes_id, old.id);
      assert.ok(rowsA.some((r) => r.status === "withdrawn"), "the withdrawal itself is untouched");

      // By her own upload (the paper path): the same.
      const b = await dead("viaupload");
      const up = await storeConsent({ actor: { id: b.user, role: "member" }, participantId: b.participant, programmeId: ASCEND, bytes: PDF, filename: "again.pdf" });
      assert.equal(up.ok, true, JSON.stringify(up));
      const rowsB = await statuses(b);
      assert.deepEqual(rowsB.map((r) => r.status).sort(), ["received", "superseded", "withdrawn"]);

      // A consent that IS in force still blocks both, as before.
      const live = await x.person("live");
      participants.push(live.participant);
      await give(x, live, [{ status: "verified", programme: ASCEND, created: 0 }]);
      assert.deepEqual(await lib.submitDigitalConsent(appDb(), { id: live.user, role: "member" }, formFor("live")), { ok: false, error: "conflict" });
      const upLive = await storeConsent({ actor: { id: live.user, role: "member" }, participantId: live.participant, programmeId: ASCEND, bytes: PDF, filename: "again.pdf" });
      assert.deepEqual(upLive, { ok: false, error: "conflict" });
      const general = await x.person("general");
      participants.push(general.participant);
      await give(x, general, [{ status: "verified", programme: null, created: 0 }]);
      assert.deepEqual(await storeConsent({ actor: { id: general.user, role: "member" }, participantId: general.participant, programmeId: ASCEND, bytes: PDF, filename: "again.pdf" }), { ok: false, error: "conflict" }, "a live general consent blocks her own ASCEND hand-in, as before");
    } finally {
      request.supabaseAdmin = undefined;
      await storage.close();
      await x.finish();
      for (const p of participants) await c.query(`DELETE FROM files WHERE object_key LIKE $1`, [`consent/${p}/%`]).catch(() => undefined);
    }
  });
});

test("erasing a consent that was received or verified stamps the withdrawal; erasing a rejected or superseded form does not", { skip }, async () => {
  const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-cp4");
    const storage = await startFakeStorage();
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const sa = { id: await x.f.user("super_admin", "sa"), role: "super_admin" };
      const p = await x.person("erased");
      const ids: Record<string, string> = {};
      for (const [k, status] of [["verified", "verified"], ["rejected", "rejected"], ["superseded", "superseded"], ["received", "received"]] as const) {
        // One consent per programme slot is enough for the check: use a distinct participant each time.
        const q = await x.person(`e-${k}`);
        ids[k] = await x.consent(q, status === "superseded" ? "received" : status, ASCEND);
        if (status === "superseded") await c.query(`UPDATE consent_documents SET status = 'superseded' WHERE id = $1`, [ids[k]]);
      }
      void p;
      for (const k of Object.keys(ids)) assert.deepEqual(await changeConsent(sa as never, ids[k]!, "erased", null), { ok: true }, k);
      const stamp = async (id: string) => (await c.query(`SELECT status, withdrawn_at IS NOT NULL AS withdrawn, erased_at IS NOT NULL AS erased FROM consent_documents WHERE id = $1`, [id])).rows[0];
      assert.deepEqual(await stamp(ids.verified!), { status: "erased", withdrawn: true, erased: true });
      assert.deepEqual(await stamp(ids.received!), { status: "erased", withdrawn: true, erased: true });
      assert.deepEqual(await stamp(ids.rejected!), { status: "erased", withdrawn: false, erased: true });
      assert.deepEqual(await stamp(ids.superseded!), { status: "erased", withdrawn: false, erased: true });
      // A withdrawn one that is later erased keeps its date.
      const w = await x.person("withdrawnthenerased");
      const wid = await x.consent(w, "withdrawn", ASCEND);
      const before = (await c.query(`SELECT withdrawn_at FROM consent_documents WHERE id = $1`, [wid])).rows[0].withdrawn_at as Date;
      assert.deepEqual(await changeConsent(sa as never, wid, "erased", null), { ok: true });
      assert.equal(((await c.query(`SELECT withdrawn_at FROM consent_documents WHERE id = $1`, [wid])).rows[0].withdrawn_at as Date).getTime(), before.getTime());
    } finally {
      request.supabaseAdmin = undefined;
      await storage.close();
      await x.finish();
    }
  });
});

test("through the real writer: erasing a verified consent ends participation; erasing an older superseded form does not", { skip }, async () => {
  const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-cp5");
    const storage = await startFakeStorage();
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      await x.openWindow(x.cohort, "endline");
      const sa = { id: await x.f.user("super_admin", "sa5"), role: "super_admin" };

      // Her only consent is verified, then a super admin erases it: nothing is in force.
      const a = await x.person("erasedlive");
      const live = await x.consent(a, "verified", ASCEND);
      await x.respond(a, "baseline", 3);
      assert.equal((await readers(a, x)).gate, "open");
      assert.deepEqual(await changeConsent(sa as never, live, "erased", null), { ok: true });
      assert.deepEqual(await readers(a, x), { ...EXCLUDED, state: "erased", task: "none" });

      // An older superseded form is erased as housekeeping, beside a newer verified consent: still in force.
      const b = await x.person("erasedold");
      const old = await x.consent(b, "received", ASCEND);
      await c.query(`UPDATE consent_documents SET status = 'superseded', created_at = created_at - interval '1 day' WHERE id = $1`, [old]);
      await x.consent(b, "verified", ASCEND);
      await x.respond(b, "baseline", 3);
      assert.deepEqual(await changeConsent(sa as never, old, "erased", null), { ok: true });
      assert.deepEqual(await readers(b, x), { ...COUNTS, state: "verified", task: "verified" });
    } finally {
      request.supabaseAdmin = undefined;
      await storage.close();
      await x.finish();
    }
  });
});
