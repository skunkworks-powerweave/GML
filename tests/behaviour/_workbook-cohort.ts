// One invented cohort in which every state of plan E7 occurs, for the tests that
// count it by hand and that compare the places where it is shown. All text is
// invented. The people:
//   one    everything she can          five   handed in, then finished her programme; also in a second cohort
//   two    exempt, a draft, waiting    six    withdrawn, with work
//   three  sent back, a new draft      seven  rejected
//   four   paused, three attempts

import type { Client } from "pg";
import { ASCEND, daysFromNow, definition, type DonePolicy, type Person, type Workbook, type workbookWorld } from "./_workbook-world.js";

type World = Awaited<ReturnType<typeof workbookWorld>>;
export const ist = (days: number) => new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

/** C confirm, S submit, P approve; F opens later; X is stopped. */
export type Built = { C: Workbook; S: Workbook; P: Workbook; F: Workbook; X: Workbook; cohort: string; second: string; p: Record<string, Person>; place: Awaited<ReturnType<World["place"]>> };

export async function cohortWorld(x: World, c: Client): Promise<Built> {
  const cohort = await x.newCohort("counted");
  const second = await x.newCohort("second");
  const make = async (policy: DonePolicy, opts: Parameters<World["release"]>[3] = {}): Promise<Workbook> => {
    const activity = await x.activity(policy);
    const version = await x.version(activity, { definition: definition([], `Invented ${policy} activity`) });
    return { activity, version, cohort, policy, ...(await x.release(activity, version, policy, { cohort, ...opts })) };
  };
  const past = { opensAt: daysFromNow(-10), dueOn: ist(-2) };
  const C = await make("confirm", past);
  const S = await make("submit", past);
  const P = await make("approve", past);
  const F = await make("submit", { opensAt: daysFromNow(5), dueOn: ist(20) });
  const X = await make("submit", past);

  const place = await x.place();
  const names = ["one", "two", "three", "four", "five", "six", "seven"];
  const p: Record<string, Person> = {};
  for (const [i, n] of names.entries()) p[n] = await x.person(n, { cohortId: cohort, profile: place.at(i < 3 ? place.zone1 : place.zone2) });
  const { one, two, three, four, five, six, seven } = p as Record<string, Person>;

  const done = (who: Person, w: Workbook) => x.start(who, w, { done_at: daysFromNow(0) });
  const exempt = (who: Person, w: Workbook) =>
    x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: who.enrolment, activity_id: w.activity, exempt_at: daysFromNow(0), exempt_reason: "Invented reason", exempt_by_user_id: x.admin });
  const sent = async (who: Person, w: Workbook, attempt = 1) => {
    const id = await x.draft(who, w, undefined, { attempt });
    await x.submit(who, id);
    return id;
  };
  const decide = (id: string, status: "approved" | "changes_requested" | "rejected") =>
    c.query(`UPDATE assignment_submissions SET status = $2, decided_at = now(), decided_by_user_id = $3 WHERE id = $1`, [id, status, x.admin]);

  // one: everything she can
  await done(one, C);
  await sent(one, S);
  await decide(await sent(one, P), "approved");
  // two: exempt on C, a draft on S, P waiting
  await exempt(two, C);
  await x.draft(two, S);
  await sent(two, P);
  // three: P sent back, a new draft since
  await decide(await sent(three, P), "changes_requested");
  await x.draft(three, P, undefined, { attempt: 2 });
  // four: paused; C started only; three attempts at P count once
  await x.start(four, C);
  await decide(await sent(four, P, 1), "changes_requested");
  await decide(await sent(four, P, 2), "changes_requested");
  await sent(four, P, 3);
  await x.setStatus(four, "paused");
  // five: handed in S and finished her programme today; also in the second cohort
  await sent(five, S);
  await x.setStatus(five, "completed");
  await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: second, ascend_participant_id: five.participant });
  // six: withdrawn, with work
  await sent(six, S);
  await x.setStatus(six, "withdrawn");
  // seven: rejected on P
  await decide(await sent(seven, P), "rejected");
  // The second cohort has one release.
  const C2v = await x.version(C.activity, { definition: definition([], "Invented confirm activity") });
  await x.release(C.activity, C2v, "confirm", { cohort: second, opensAt: daysFromNow(-1) });

  // X is stopped: only two (who submitted) keeps it in her count.
  await sent(two, X);
  await x.start(three, X);
  await x.stop(X);
  return { C, S, P, F, X, cohort, second, p, place };
}
