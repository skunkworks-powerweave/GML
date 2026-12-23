// A model of the phone app for the sync tests: what it keeps, what it shows and
// what it sends, by the rules written in
// packages/shared/src/api-contracts/app/sync.ts and no others. The app itself is
// WP 3.3. The network is the test's: `message` gives what would be sent, and
// `take` is what the phone does with an answer that reached it.

import { randomUUID } from "node:crypto";
import { phone as api } from "./_app-api.ts";
import type { Change, SyncRequest, SyncResponse } from "../../packages/shared/src/api-contracts/app/sync.ts";

type Activity = SyncResponse["activities"][number];
type Note = SyncResponse["notes"][number];
type Copy = SyncResponse["copies"][number];
export type Value = string | string[];
/** Where she is: one of her enrolments and an activity of it. */
export type Place = { enrolment: string; activity: string };

export const emptyValue = (v: Value | undefined) => v === undefined || v.length === 0;

export class Phone {
  readonly deviceId = randomUUID();
  cursor: string | null = null;
  /** In the order she made them; one leaves with its result. */
  outbox: Change[] = [];
  /** Refused: the server has not kept these, so the phone does. */
  kept: { change: Change; error: string }[] = [];
  enrolments: SyncResponse["enrolments"] & object = [];
  media: SyncResponse["media"] & object = [];
  activities = new Map<string, Activity>();
  notes = new Map<string, Note>();
  copies = new Map<string, Copy>();

  constructor(readonly token: string) {}

  static at = (p: Place) => `${p.enrolment}/${p.activity}`;
  record = (p: Place) => this.activities.get(Phone.at(p));

  /** What the screen shows for a question: the server's answer under her own changes that are still to be sent. */
  shown(p: Place, question: string): Value | undefined {
    let v: Value | undefined = this.record(p)?.work?.answers[question];
    for (const c of this.outbox) if (c.kind === "answers" && c.enrolmentId === p.enrolment && c.activityId === p.activity && question in c.answers) v = c.answers[question];
    return emptyValue(v) ? undefined : v;
  }
  /** All her answers as the check page shows them. */
  screen(p: Place): Record<string, Value> {
    const all: Record<string, Value> = { ...this.record(p)?.work?.answers };
    for (const c of this.outbox) if (c.kind === "answers" && c.enrolmentId === p.enrolment && c.activityId === p.activity) Object.assign(all, c.answers);
    return Object.fromEntries(Object.entries(all).filter(([, v]) => !emptyValue(v)));
  }
  /** Her note at a question as the screen shows it. */
  shownNote(p: Place, blockId: string): { id: string; body: string; revision: number; last?: Change } | null {
    const held = [...this.notes.values()].find((n) => n.enrolmentId === p.enrolment && n.activityId === p.activity && n.blockId === blockId);
    let now: { id: string; body: string; revision: number; last?: Change } | null = held ? { id: held.id, body: held.body, revision: held.revision } : null;
    for (const c of this.outbox) {
      if (c.kind === "note" && c.enrolmentId === p.enrolment && c.activityId === p.activity && c.blockId === blockId) now = { id: c.noteId, body: c.body, revision: c.base, last: c };
      if (c.kind === "noteDelete" && now?.id === c.noteId) now = null;
    }
    return now;
  }

  // ── what she does ─────────────────────────────────────────────────────────

  private lastAnswers = (p: Place) => this.outbox.findLast((c) => c.kind === "answers" && c.enrolmentId === p.enrolment && c.activityId === p.activity)?.id;
  private on = (p: Place) => ({ id: randomUUID(), enrolmentId: p.enrolment, activityId: p.activity, versionId: this.record(p)!.version!.id });
  private add<C extends Change>(c: C): C {
    this.outbox.push(c);
    return c;
  }

  type(p: Place, question: string, value: Value) {
    const was = this.shown(p, question);
    return this.add({ ...this.on(p), kind: "answers", answers: { [question]: value }, base: was === undefined ? {} : { [question]: was }, dependsOn: this.lastAnswers(p) });
  }
  tick = (p: Place, ...parts: string[]) => this.add({ ...this.on(p), kind: "parts", parts });
  begin = (p: Place, part = "start") => this.add({ ...this.on(p), kind: "resume", resume: { part } });
  finish = (p: Place) => this.add({ ...this.on(p), kind: "finish" });
  submit(p: Place, files?: string[]) {
    const dependsOn = this.lastAnswers(p);
    const { attempt, revision } = this.record(p)?.work ?? { attempt: 0, revision: 0 };
    return this.add({ ...this.on(p), kind: "submit", answers: this.screen(p), ...(files ? { files } : {}), ...(dependsOn ? { dependsOn } : { base: { attempt, revision } }) });
  }
  note(p: Place, blockId: string, body: string) {
    const was = this.shownNote(p, blockId);
    return this.add({ ...this.on(p), kind: "note", noteId: was?.id ?? randomUUID(), blockId, body, base: was?.revision ?? 0, dependsOn: was?.last?.id });
  }
  deleteNote(p: Place, blockId: string) {
    const was = this.shownNote(p, blockId)!;
    return this.add({ id: randomUUID(), enrolmentId: p.enrolment, kind: "noteDelete", noteId: was.id, base: was.revision, dependsOn: was.last?.id });
  }
  /** `used`: the change that put its words back into her work. */
  settle = (c: Copy, erase = false, used?: Change) => this.add({ id: randomUUID(), enrolmentId: c.enrolmentId, kind: "copyResolve", copyId: c.id, erase, dependsOn: used?.id });

  // ── what goes over the network ────────────────────────────────────────────

  message = (changes: { id: string }[] = this.outbox.slice(0, 50)): SyncRequest => structuredClone({ deviceId: this.deviceId, sentAt: new Date().toISOString(), cursor: this.cursor, changes });

  take(r: SyncResponse) {
    for (const { id, result, error } of r.results) {
      const c = this.outbox.find((x) => x.id === id);
      if (!c || result === "wait") continue;
      if (error === "too_old") continue;
      this.outbox = this.outbox.filter((x) => x !== c);
      if (result === "refused") this.giveUp(c, error!);
    }
    if (r.full) for (const m of [this.activities, this.notes, this.copies]) m.clear();
    for (const a of r.activities) this.activities.set(`${a.enrolmentId}/${a.id}`, a);
    for (const n of r.notes) this.notes.set(n.id, n);
    for (const c of r.copies) this.copies.set(c.id, c);
    if (r.enrolments) {
      this.enrolments = r.enrolments;
      const named = new Set(r.enrolments.flatMap((e) => (e.workbook?.modules ?? []).flatMap((m) => m.activities.map((a) => `${e.id}/${a}`))));
      for (const k of this.activities.keys()) if (!named.has(k)) this.activities.delete(k);
    }
    if (r.noteIds) for (const k of this.notes.keys()) if (!r.noteIds.includes(k)) this.notes.delete(k);
    if (r.copyIds) for (const k of this.copies.keys()) if (!r.copyIds.includes(k)) this.copies.delete(k);
    if (r.media) this.media = r.media;
    this.cursor = r.cursor;
    // Nobody knows whether these were carried out long ago.
    if (r.results.some((x) => x.error === "too_old")) this.compare();
  }
  private giveUp(c: Change, error: string) {
    this.kept.push({ change: c, error });
    for (const next of this.outbox.filter((x) => x.dependsOn === c.id)) {
      if (next.kind === "submit" || next.kind === "copyResolve") {
        this.outbox = this.outbox.filter((x) => x !== next);
        this.giveUp(next, "depends_failed");
      } else delete next.dependsOn;
    }
  }
  private compare() {
    const there = (c: Change) => {
      if (c.kind !== "answers") return false;
      const now = this.activities.get(`${c.enrolmentId}/${c.activityId}`)?.work?.answers ?? {};
      return Object.entries(c.answers).every(([k, v]) => emptyValue(v) || JSON.stringify(now[k]) === JSON.stringify(v));
    };
    const gone = new Set(this.outbox.filter((c) => c.kind === "submit" || there(c)).map((c) => c.id));
    this.kept.push(...this.outbox.filter((c) => c.kind === "submit").map((change) => ({ change, error: "too_old" })));
    this.outbox = this.outbox.filter((c) => !gone.has(c.id));
    for (const c of this.outbox) if (c.dependsOn && gone.has(c.dependsOn)) delete c.dependsOn;
  }

  /** One exchange with nothing in the way. */
  async sync(changes?: { id: string }[]): Promise<SyncResponse> {
    const r = await api.sync(this.token, this.message(changes));
    if (r.status !== 200) throw new Error(`sync answered ${r.status} ${r.error}`);
    this.take(r.body);
    return r.body;
  }

  /** All it holds, in a form that can be compared: with another phone, or with what the server says to a new one. */
  held() {
    const sorted = <T>(m: Map<string, T>) => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)));
    return { enrolments: this.enrolments, media: this.media, activities: sorted(this.activities), notes: sorted(this.notes), copies: sorted(this.copies) };
  }
}
