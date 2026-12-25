// Baseline and endline averages against subtraction (Cycle 1, plan 13.4 and
// test 24): an average is hidden as soon as one of its parts has 1 to 4 people.
// The parts are the cohorts, and in each cohort those who answered both
// questionnaires, only the baseline or only the endline. Averages are given for
// all cohorts and for one whole cohort; any other filter gives counts only.
// Invented people only.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient } from "./_harness.js";
import { stubSupabaseServer, render, withAppRouter, decodeEntities, openingTags, attr } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { melWorld } from "./_mel-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const dash = () => import("../../apps/web/src/lib/mel/dashboard.ts");
const page = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/mel/page.tsx");
const Q = Array.from({ length: 15 }, (_, i) => `Q${i + 1}`);
const NONE = { cohortId: null, districtId: null, zoneId: null, consent: null, baseline: null, endline: null };

/** `n` invented people of `cohortId`, each with a submitted baseline, endline or both. */
const people = (cohortId: string, group: string, n: number, kinds: Array<"baseline" | "endline">) =>
  Array.from({ length: n }, (_, i) => `${cohortId}-${group}-${i}`).flatMap((enrolmentId) =>
    kinds.flatMap((kind) => Q.map((question) => ({ enrolmentId, cohortId, kind, version: "ascend-confidence-v1", question, value: 3 }))),
  );
const both = (c: string, n: number) => people(c, "both", n, ["baseline", "endline"]);
const before = (c: string, n: number) => people(c, "before", n, ["baseline"]);
const later = (c: string, n: number) => people(c, "later", n, ["endline"]);

/** Which of the three averages are given: baseline, endline, the comparison. */
const given = async (answers: ReturnType<typeof people>) => {
  const a = (await dash()).analyse(answers);
  const out = [a.summary.baseline, a.summary.endline, a.matched];
  for (const s of out) assert.equal(s.shown, s.withheld === null);
  assert.equal(a.summary.baseline.shown, a.summary.baseline.means.overall !== null);
  assert.equal(a.matched.shown, a.matched.baseline.overall !== null);
  return out.map((s) => s.withheld ?? "shown");
};

test("a part of one to four people hides every average it is in", async () => {
  // Kargil has 3 answers: its own average is hidden, and so is the one over all cohorts ("all minus Leh").
  const leh = [...both("leh", 33), ...before("leh", 2)];
  assert.deepEqual(await given(both("kargil", 3)), ["few", "few", "few"]);
  assert.deepEqual(await given([...leh, ...both("kargil", 3)]), ["part", "part", "part"]);
  // Leh: 33 answered both and 2 only the baseline. The comparison of the 33, no average of all 35 baselines
  // ("baseline minus both" would be the 2). The 33 endlines have no small part.
  assert.deepEqual(await given(leh), ["part", "shown", "shown"]);
  assert.deepEqual(await given([...both("a", 10), ...before("a", 5)]), ["shown", "shown", "shown"], "a part of 5 is not small");
  // The two combined: one late endline in one cohort hides the endline over all, not the baseline or the comparison.
  assert.deepEqual(await given([...both("a", 10), ...both("b", 7), ...later("b", 1)]), ["shown", "part", "shown"]);
  // All minus one cohort.
  assert.deepEqual(await given([...both("a", 20), ...both("b", 4)]), ["part", "part", "part"]);
  assert.deepEqual(await given(both("a", 20)), ["shown", "shown", "shown"]);
  // A large group of single answers cannot carry a small group of pairs through.
  assert.deepEqual(await given([...both("a", 4), ...before("a", 6), ...later("a", 6)]), ["part", "part", "few"]);
  assert.deepEqual(await given([]), ["few", "few", "few"]);
});

test("the page gives averages for all cohorts or one whole cohort, counts only under any other filter, and says why", { skip }, async () => {
  const d = await dash();
  const { default: Page } = await page();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-sub");
    try {
      const place = await x.place();
      const other = await x.newCohort("other");
      const put = async (name: string, cohortId: string, kinds: Array<"baseline" | "endline">) => {
        const p = await x.person(name, { cohortId, profile: place.at(place.zone1) });
        await x.consent(p, "received");
        for (const kind of kinds) await x.respond(p, kind, 4);
      };
      for (let i = 0; i < 5; i++) await put(`big${i}`, x.cohort, ["baseline", "endline"]);
      for (let i = 0; i < 3; i++) await put(`small${i}`, other, ["baseline"]);
      signIn({ id: await x.f.user("programme_admin", "pa"), role: "programme_admin" });
      const html = async (query: Record<string, string>) =>
        String(((await outcome(async () => render(withAppRouter(await Page({ searchParams: Promise.resolve(query) }))))) as { value: unknown }).value);
      const results = (out: string) => decodeEntities(out.slice(out.indexOf("data-results"), out.indexOf("data-export")).replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
      const shown = (out: string) => [/data-kind-results="baseline" data-shown="true"/.test(out), /data-matched[^>]*data-shown="true"/.test(out)];

      const whole = await html({ cohort: x.cohort });
      assert.deepEqual(shown(whole), [true, true]);
      assert.match(results(whole), /4\.00/);
      const small = await html({ cohort: other });
      assert.deepEqual(shown(small), [false, false]);
      assert.doesNotMatch(results(small), /\d\.\d\d/);

      const why = /only for all cohorts together or for one whole cohort/;
      const filters: Array<Record<string, string>> = [
        { cohort: x.cohort, zone: place.zone1 },
        { district: place.district },
        { cohort: x.cohort, consent: "received" },
        { cohort: x.cohort, baseline: "submitted" },
        { cohort: x.cohort, endline: "submitted" },
      ];
      for (const query of filters) {
        const out = await html(query);
        assert.deepEqual(shown(out), [false, false], JSON.stringify(query));
        assert.doesNotMatch(results(out), /\d\.\d\d/, JSON.stringify(query));
        assert.match(results(out), why, JSON.stringify(query));
        assert.match(results(out), /submitted/, "the counts stay");
      }
      assert.doesNotMatch(results(whole), why);
      assert.equal(d.wholeCohorts(d.melFilter({ cohort: x.cohort })), true);
      assert.equal(d.wholeCohorts(NONE), true);

      // The file with each answer by name is what it was, and is now labelled.
      const link = openingTags(whole, "a").find((t) => attr(t, "data-export-link") === "responses")!;
      assert.ok(link);
      assert.match(decodeEntities(whole.replace(/<!-- -->/g, "")), /names, restricted/);
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});
