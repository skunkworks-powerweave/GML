// The website's attempt form when another device changed the draft (WP 7.3,
// D-62): her words stay, the other version is shown beside them, and nothing she
// has not seen is written over or sent. The real action and form against
// Postgres. All text is invented.

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, resetRequest, mount, hostElements, textOf } from "./_ui.js";
import { signIn as signInAs, outcome, closeAppDb, form, type TestUser } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signInAs(null);
});

const ASCEND = "00000000-0000-0000-0000-000000000102";
const PAGES = "../../apps/web/src/app/(authenticated)/programmes/assignments";

type Her = { user: TestUser; id: string; q: (sql: string, v?: unknown[]) => Promise<Record<string, any>[]> };

/** A participant with one draft at a task that needs no review. */
async function withDraft(run: (her: Her) => Promise<void>) {
  await withClient(async (c) => {
    const t = tag("draft-web");
    const f = fixture(c, t);
    const user = { id: await f.user("member", "her"), role: "member" };
    const person = await f.row("ascend_participants", { user_id: user.id, full_name: `Invented ${t}`, institution_kind: "na" });
    const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `w${t}`.slice(0, 24), label: `Cohort ${t}` });
    const enrolment = await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: person, status: "active" });
    const task = await f.row("assignments", { programme_id: ASCEND, cohort_id: cohort, title: `Task ${t}`, kind: "reflection", requires_review: false });
    const id = await f.row("assignment_submissions", { assignment_id: task, programme_id: ASCEND, enrolment_id: enrolment, attempt: 1 });
    f.defer(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [enrolment]);
    try {
      signInAs(user);
      await run({ user, id, q: async (sql, v) => (await c.query(sql, v)).rows });
    } finally {
      signInAs(null);
      await c.query(`SET session_replication_role = replica`);
      try {
        await f.cleanup();
      } finally {
        await c.query(`SET session_replication_role = origin`);
      }
    }
  });
}

const stored = async (her: Her) => (await her.q("SELECT status, body FROM assignment_submissions WHERE id = $1", [her.id]))[0]!;

test("another device wrote: hers is kept in the answer, nothing is written; then she keeps either", { skip }, async () => {
  await withDraft(async (her) => {
    const { keepAttemptAction } = await import(`${PAGES}/actions.ts`);
    const { draftMark } = await import("../../apps/web/src/lib/assignments.ts");
    const post = (state: object, body: string, intent = "save", files: string[] = []) => keepAttemptAction(files, state, form({ submissionId: her.id, intent, body, linkUrl: "" }));

    const first = await post({ seen: draftMark(1, null, null) }, "First words");
    assert.deepEqual([first.saved, first.seen, (await stored(her)).body], [true, draftMark(1, "First words", null), "First words"]);

    await her.q("UPDATE assignment_submissions SET body = 'Words of the other device' WHERE id = $1", [her.id]);
    const clash = await post(first, "Mine, typed here");
    assert.deepEqual([clash.saved, clash.mine.body, clash.other.body, (await stored(her)).body], [undefined, "Mine, typed here", "Words of the other device", "Words of the other device"]);
    // Also on Send: nothing she did not see goes.
    const early = await post({ seen: first.seen }, "Mine, typed here", "submit");
    assert.equal(early.other.body, "Words of the other device");
    assert.equal((await stored(her)).status, "draft");

    // She has seen it now, and saving keeps what is in her box.
    const kept = await post(clash, "Mine, typed here");
    assert.deepEqual([kept.saved, (await stored(her)).body], [true, "Mine, typed here"]);

    // A file that came from elsewhere since her page was drawn holds the sending back, too.
    const [file] = await her.q(
      "INSERT INTO files (bucket, object_key, mime_type, size_bytes, checksum_sha256, kind, status, owner_user_id) VALUES ('documents', $1, 'application/pdf', 1, repeat('0', 64), 'attachment', 'stored', $2) RETURNING id",
      [`test/${her.id}`, her.user.id],
    );
    await her.q("INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)", [her.id, file!.id]);
    const unseen = await post(kept, "Mine, typed here", "submit");
    assert.equal(unseen.other.body, "Mine, typed here");
    assert.equal((await stored(her)).status, "draft");
    const sent = await outcome(() => post(unseen, "Mine, typed here", "submit", [file!.id as string]));
    assert.equal((sent as { location: string }).location, `/programmes/assignments/${her.id}?sent=1`);
    assert.equal((await stored(her)).status, "submitted");
    // Sent from her phone while this page was open: what she typed here stays in the boxes.
    const late = await post(kept, "Typed after it was sent");
    assert.deepEqual([late.error, late.mine.body, (await stored(her)).body], ["not_draft", "Typed after it was sent", "Mine, typed here"]);
    await her.q("DELETE FROM assignment_submission_files WHERE file_id = $1", [file!.id]).catch(() => {});
    await her.q("SET session_replication_role = replica");
    await her.q("DELETE FROM assignment_submission_files WHERE file_id = $1", [file!.id]);
    await her.q("DELETE FROM files WHERE id = $1", [file!.id]);
    await her.q("SET session_replication_role = origin");
  });
});

test("the form keeps her words in the boxes and shows the other version beside them", { skip }, async () => {
  const { DraftForm } = await import(`${PAGES}/[submissionId]/draft-form.tsx`);
  const words = { answer: "Answer", answerHelp: "", counter: "[count] of [max] characters", linkLabel: "Link", linkHelp: "", submitHelp: "", save: "Save", submit: "Send", saved: "Saved", changed: "Changed elsewhere", other: "The other version", useOther: "Use the other version", noAnswer: "None", errors: {} };
  const props = { id: "11111111-1111-4111-8111-111111111111", seen: 1, body: "As the page was", linkUrl: "", files: [], words };
  const view = mount(DraftForm, props, { actionState: { seen: 2, mine: { body: "Typed here", linkUrl: "" }, other: { body: "From the other device", linkUrl: null } } });
  const of = (type: string) => hostElements(view.tree).filter((e) => e.type === type);
  assert.equal(of("textarea")[0]!.props.value, "Typed here");
  assert.ok(textOf(of("div")[0]).includes("From the other device"));
  const count = () => textOf(of("p").find((e) => e.props.id === "answer-count"));
  assert.equal(count(), "10 of 20000 characters");
  const use = of("button").find((b) => textOf(b) === "Use the other version")!;
  assert.equal(use.props.type, "button");
  (use.props.onClick as () => void)();
  view.rerender();
  assert.equal(of("textarea")[0]!.props.value, "From the other device");
  // Joined by hand: the box is hers to change.
  (of("textarea")[0]!.props.onChange as (e: unknown) => void)({ target: { value: "Both together" } });
  view.rerender();
  assert.equal(of("textarea")[0]!.props.value, "Both together");
});
