// What a pairing counts as a meeting (spec 172 review: RTT-1, RTT-6) -- executed
// through the real server actions and the real pairing page.
//
// A cancelled meeting stays on the record, and so does a missed one, but
// neither is a meeting the pairing had. The pairing page counted every row
// (so a removed meeting still read "3 meetings" beside the list page's 2), and
// marking a meeting missed left meetings_count and last_meeting_at as they
// were. A meeting logged in advance also kept its "Scheduled" chip for good
// once its time had passed.
//
// UAT M4 (MEN-D1, WT-08, MEN-D4): the pairing cards on /mentorship and
// /repo/mentor/[id] read "1 meetings · last 4 Nov" on 29 October -- "last" was
// the latest meeting booked or held, so next week's booking, and the count had
// no singular.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { buildWorld, closeAppPool, describe, formData, outcome, signIn, type Person, type World } from "./_mentorship.js";
import { request } from "./_ui.js";
import { needsDatabase } from "./_harness.js";

const skip = needsDatabase();
after(closeAppPool);

const DAY_MS = 24 * 60 * 60 * 1000;

async function withWorld(body: (w: World) => Promise<void>) {
  const w = await buildWorld("meetcnt");
  try {
    await w.grant(w.mentor.id);
    await body(w);
  } finally {
    signIn(null);
    await w.cleanup();
  }
}

const actions = () => import("../../apps/web/src/app/(authenticated)/mentorship/[pairingId]/actions.ts");

async function as<T>(who: Person, fn: () => Promise<T>) {
  signIn(who);
  return outcome(fn);
}

/** Meetings held `daysAgo` days ago, logged through the action, oldest first; returns their ids. */
async function logPast(w: World, daysAgo: number[]): Promise<string[]> {
  const { logMeetingAction } = await actions();
  for (const d of daysAgo) {
    const r = await as(w.mentor, () =>
      logMeetingAction(formData({ pairingId: w.pairingA, scheduledAt: new Date(Date.now() - d * DAY_MS).toISOString() })),
    );
    assert.equal(r.kind, "redirect", describe(r));
  }
  const rows = await w.q<{ id: string }>(`SELECT id FROM mentor_meetings WHERE pairing_id = $1 ORDER BY scheduled_at`, [w.pairingA]);
  return rows.map((r) => r.id);
}

const counters = async (w: World) =>
  (await w.q<{ meetings_count: number; last_meeting_at: Date | null }>(`SELECT meetings_count, last_meeting_at FROM mentor_pairings WHERE id = $1`, [w.pairingA]))[0]!;

async function pairingHtml(w: World): Promise<string> {
  const { render, decodeEntities } = await import("./_ui.js");
  const { default: PairingDetailPage } = await import("../../apps/web/src/app/(authenticated)/mentorship/[pairingId]/page.tsx");
  signIn(w.mentor);
  const r = await outcome(() => PairingDetailPage({ params: Promise.resolve({ pairingId: w.pairingA }), searchParams: Promise.resolve({}) }));
  assert.equal(r.kind, "value", describe(r));
  return decodeEntities(await render((r as { value: unknown }).value));
}

test("RTT-1: a removed meeting stays listed as cancelled but is not in the headline, the chip or the counters", { skip }, async () => {
  await withWorld(async (w) => {
    const [, middle] = await logPast(w, [3, 2, 1]);
    const { cancelMeetingAction } = await actions();
    const r = await as(w.mentor, () => cancelMeetingAction(formData({ pairingId: w.pairingA, meetingId: middle!, confirm: "1" })));
    assert.deepEqual(r, { kind: "redirect", to: `/mentorship/${w.pairingA}` });

    assert.equal((await counters(w)).meetings_count, 2);
    const html = await pairingHtml(w);
    assert.match(html, /· 2 meetings/, "the headline agrees with meetings_count");
    assert.match(html, /<span class="chip">2<\/span>/, "so does the Meetings chip");
    assert.equal(html.match(/data-meeting-status=/g)?.length, 3, "all three are still listed");
    assert.match(html, /data-meeting-status="cancelled"/);
  });
});

test("RTT-6: a missed meeting leaves meetings_count and last_meeting_at, and held brings it back", { skip }, async () => {
  await withWorld(async (w) => {
    const [first, latest] = await logPast(w, [3, 1]);
    const firstAt = (await w.q<{ s: Date }>(`SELECT scheduled_at AS s FROM mentor_meetings WHERE id = $1`, [first!]))[0]!.s;
    const latestAt = (await w.q<{ s: Date }>(`SELECT scheduled_at AS s FROM mentor_meetings WHERE id = $1`, [latest!]))[0]!.s;
    const before = await counters(w);
    assert.equal(before.meetings_count, 2);
    assert.equal(new Date(before.last_meeting_at!).getTime(), new Date(latestAt).getTime());

    const { setMeetingOutcomeAction } = await actions();
    const missed = await as(w.mentor, () => setMeetingOutcomeAction(formData({ pairingId: w.pairingA, meetingId: latest!, outcome: "missed" })));
    assert.deepEqual(missed, { kind: "redirect", to: `/mentorship/${w.pairingA}` });
    const after1 = await counters(w);
    assert.equal(after1.meetings_count, 1, "a missed meeting is not counted");
    assert.equal(new Date(after1.last_meeting_at!).getTime(), new Date(firstAt).getTime(), "last meeting falls back to the one before");
    const html = await pairingHtml(w);
    assert.match(html, /· 1 meeting(?!s)/, "the headline follows");
    assert.match(html, /<span class="chip">1<\/span>/, "and the chip");
    assert.match(html, /data-meeting-status="missed"/, "the missed meeting is still listed");

    const held = await as(w.mentor, () => setMeetingOutcomeAction(formData({ pairingId: w.pairingA, meetingId: latest!, outcome: "held" })));
    assert.equal(held.kind, "redirect", describe(held));
    const after2 = await counters(w);
    assert.equal(after2.meetings_count, 2);
    assert.equal(new Date(after2.last_meeting_at!).getTime(), new Date(latestAt).getTime());
  });
});

test("RTT-6: a meeting logged in advance reads Held once its time has passed, never Scheduled; an upcoming one has no chip", { skip }, async () => {
  await withWorld(async (w) => {
    await w.q(
      `INSERT INTO mentor_meetings (pairing_id, scheduled_at, status)
       VALUES ($1, now() - interval '2 hours', 'scheduled'), ($1, now() + interval '2 days', 'scheduled')`,
      [w.pairingA],
    );
    const html = await pairingHtml(w);
    assert.equal(html.match(/data-meeting-status="held"/g)?.length, 1, "the past one reads Held");
    assert.doesNotMatch(html, /data-meeting-status="scheduled"/, "nothing past is still Scheduled");
    assert.equal(html.match(/data-meeting-status=/g)?.length, 1, "the upcoming one carries no status chip");

    // Marking the passed meeting missed works from 'scheduled' and takes it out of the counters.
    const [past] = await w.q<{ id: string }>(`SELECT id FROM mentor_meetings WHERE pairing_id = $1 AND scheduled_at < now()`, [w.pairingA]);
    const { setMeetingOutcomeAction } = await actions();
    const r = await as(w.mentor, () => setMeetingOutcomeAction(formData({ pairingId: w.pairingA, meetingId: past!.id, outcome: "missed" })));
    assert.equal(r.kind, "redirect", describe(r));
    assert.equal((await counters(w)).meetings_count, 1, "only the upcoming meeting is left");
  });
});

/** "26 Oct", as the cards print a date: in India time. */
const dayMonth = (d: Date) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** The text of pairing A's card on the mentor's /mentorship list or on her /repo/mentor/[id] roster. */
async function cardText(w: World, page: "list" | "repo"): Promise<string> {
  const { render, decodeEntities } = await import("./_ui.js");
  signIn(w.mentor);
  const r = await outcome(async () =>
    page === "list"
      ? (await import("../../apps/web/src/app/(authenticated)/mentorship/page.tsx")).default({ searchParams: Promise.resolve({}) })
      : (await import("../../apps/web/src/app/(authenticated)/repo/mentor/[id]/page.tsx")).default({ params: Promise.resolve({ id: w.mentorId }) }),
  );
  assert.equal(r.kind, "value", describe(r));
  const html = decodeEntities(await render((r as { value: unknown }).value));
  const card = new RegExp(`href="/mentorship/${w.pairingA}"[^>]*>([\\s\\S]*?)</a>`).exec(html)?.[1];
  assert.ok(card, `${page}: pairing A's card is there`);
  return card.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

async function bookNextWeek(w: World): Promise<string> {
  const { logMeetingAction } = await actions();
  const r = await as(w.mentor, () =>
    logMeetingAction(formData({ pairingId: w.pairingA, scheduledAt: new Date(Date.now() + 6 * DAY_MS).toISOString() })),
  );
  assert.equal(r.kind, "redirect", describe(r));
  return (await w.q<{ id: string }>(`SELECT id FROM mentor_meetings WHERE pairing_id = $1 AND scheduled_at > now()`, [w.pairingA]))[0]!.id;
}

test("M4 (MEN-D1, WT-08): the card's last meeting is the latest one that has taken place, never next week's booking", { skip }, async () => {
  await withWorld(async (w) => {
    const booked = await bookNextWeek(w);
    await logPast(w, [3]);
    const [{ s: heldAt }] = await w.q<{ s: Date }>(`SELECT scheduled_at AS s FROM mentor_meetings WHERE pairing_id = $1 AND status = 'held'`, [w.pairingA]);
    for (const page of ["list", "repo"] as const) {
      const card = await cardText(w, page);
      assert.match(card, new RegExp(`(^|\\s)2 meetings · last ${dayMonth(heldAt!)}(?![0-9])`),`${page}: the meeting three days ago, not next week's: "${card}"`);
    }
    assert.equal(new Date((await counters(w)).last_meeting_at!).getTime(), new Date(heldAt!).getTime(), "the stored counter agrees");

    // Time passes: the booking's time is now behind us. Nothing writes the pairing, and it is the last meeting.
    const [{ s: passedAt }] = await w.q<{ s: Date }>(
      `UPDATE mentor_meetings SET scheduled_at = now() - interval '1 minute' WHERE id = $1 RETURNING scheduled_at AS s`,
      [booked],
    );
    const card = await cardText(w, "list");
    assert.match(card, new RegExp(`(^|\\s)2 meetings · last ${dayMonth(passedAt!)}(?![0-9])`),`the booking, once held: "${card}"`);
  });
});

test("M4 (MEN-D4): one booked meeting reads '1 meeting', singular in English and Hindi, and has no last date yet", { skip }, async () => {
  await withWorld(async (w) => {
    await bookNextWeek(w);
    for (const page of ["list", "repo"] as const) {
      const card = await cardText(w, page);
      assert.match(card, /(^|\s)1 meeting(?!s)/, `${page}: "${card}"`);
      assert.doesNotMatch(card, /· last/, `${page}: nothing has been held yet: "${card}"`);
    }
    request.locale = "hi";
    try {
      const card = await cardText(w, "list");
      assert.match(card, /(^|\s)1 बैठक(?!ें)/, `hi: "${card}"`);
    } finally {
      request.locale = "en";
    }
  });
});
