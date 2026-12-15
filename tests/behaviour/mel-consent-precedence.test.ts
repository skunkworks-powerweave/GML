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
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb } from "./_server-actions.js";
import { appDb } from "./_review-world.js";
import { melWorld, type Person } from "./_mel-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const ASCEND = "00000000-0000-0000-0000-000000000102";
const survey = () => import("../../apps/web/src/lib/mel/survey.ts");
const dash = () => import("../../apps/web/src/lib/mel/dashboard.ts");
const progress = () => import("../../apps/web/src/lib/programmes/progress.ts");
const consentLib = () => import("../../apps/web/src/lib/mel/consent.ts");
const BASE = Date.parse("2026-11-01T10:00:00Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();
const NO_FILTER = { cohortId: null, districtId: null, zoneId: null, consent: null, baseline: null, endline: null };

type Given = { status: "received" | "verified" | "withdrawn" | "erased"; programme: string | null; created: number; ended?: number };

/** Give `p` the consent rows in `rows`, oldest first, with the stated times. */
async function give(x: Awaited<ReturnType<typeof melWorld>>, p: Person, rows: Given[]) {
  for (const r of rows) {
    const id = await x.consent(p, r.status === "erased" ? "received" : r.status, r.programme);
    await x.c.query(`UPDATE consent_documents SET created_at = $2, reviewed_at = CASE WHEN status = 'verified' THEN $2 ELSE reviewed_at END WHERE id = $1`, [id, at(r.created)]);
    if (r.status === "withdrawn") await x.c.query(`UPDATE consent_documents SET withdrawn_at = $2 WHERE id = $1`, [id, at(r.ended ?? r.created + 1)]);
    if (r.status === "erased") await x.c.query(`UPDATE consent_documents SET status = 'erased', erased_at = $2 WHERE id = $1`, [id, at(r.ended ?? r.created + 1)]);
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
