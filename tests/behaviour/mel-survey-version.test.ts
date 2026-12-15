// MEL finding F4: a draft begun on an older questionnaire version is refused,
// with a message the participant sees, and nothing is written.
//
// This release keeps ONE version of the questionnaire (a restart path for an old
// draft is deferred, see the plan). Until it exists the refusal itself is the
// behaviour to pin: it must not silently mix versions into one response, and the
// message that tells her to contact the programme team must exist in every
// language.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient } from "./_harness.js";
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb } from "./_server-actions.js";
import { appDb } from "./_review-world.js";
import { allAnswers, melWorld } from "./_mel-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const survey = () => import("../../apps/web/src/lib/mel/survey.ts");
const ASCEND = "00000000-0000-0000-0000-000000000102";

test("a draft on an older questionnaire version cannot be saved or submitted, and nothing is written", { skip }, async () => {
  const s = await survey();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-v1");
    let oldInstrument = "";
    try {
      const me = await x.person("a");
      await x.consent(me, "verified");
      await x.openWindow(x.cohort, "baseline");
      const actor = { id: me.user, role: "member" };
      // An earlier version of the questionnaire, and her draft begun on it (straight SQL, as the world's respond does).
      oldInstrument = (
        await c.query(`INSERT INTO mel_instruments (kind, version, content_sha256, content) VALUES ('questionnaire', $1, $2, '{}'::jsonb) RETURNING id`, [`old-${x.t}`, "0".repeat(64)])
      ).rows[0].id as string;
      const draft = (await c.query(`INSERT INTO ascend_survey_responses (programme_id, enrolment_id, kind, instrument_id) VALUES ($1, $2, 'baseline', $3) RETURNING id`, [ASCEND, me.enrolment, oldInstrument])).rows[0].id as string;
      await c.query(`INSERT INTO ascend_survey_answers (response_id, question_id, value) VALUES ($1, 'Q1', 3)`, [draft]);
      const answers = async () => Number((await c.query(`SELECT count(*) FROM ascend_survey_answers WHERE response_id = $1`, [draft])).rows[0].count);

      assert.deepEqual(await s.saveDraft(appDb(), actor, "baseline", { Q2: 4 }), { ok: false, error: "version_changed" });
      assert.deepEqual(await s.submitSurvey(appDb(), actor, "baseline", allAnswers(4)), { ok: false, error: "version_changed" });
      assert.equal(await answers(), 1, "the refused calls wrote nothing into the old draft");
      assert.equal((await c.query(`SELECT status FROM ascend_survey_responses WHERE id = $1`, [draft])).rows[0].status, "draft", "and did not submit it");
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ascend_survey_responses WHERE enrolment_id = $1`, [me.enrolment])).rows[0].n, 1, "no second response was made beside it");

      // The message she is shown exists in every language and is not the key.
      for (const locale of ["en", "hi", "bo"] as const) {
        const m = (await loadMessages(locale)) as { mel?: { client?: { survey?: { errors?: Record<string, string> } } } };
        const text = m.mel?.client?.survey?.errors?.version_changed;
        assert.ok(text && text.length > 10 && !text.includes("version_changed"), `${locale}: ${text}`);
      }
    } finally {
      await x.finish();
      // The instrument is evidence: the database refuses its delete unless this connection skips triggers.
      if (oldInstrument) {
        await c.query("SET session_replication_role = replica");
        await c.query(`DELETE FROM mel_instruments WHERE id = $1`, [oldInstrument]);
        await c.query("RESET session_replication_role");
      }
    }
  });
});
