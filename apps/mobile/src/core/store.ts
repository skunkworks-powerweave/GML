// What one account keeps on the phone, and every rule about it (plan F6 to F8;
// the rules for the phone's side are in the head of
// packages/shared/src/api-contracts/app/sync.ts).
//
//   records   what the server said: activities with her work, notes, saved copies
//   outbox    what she did and the server has not decided, and what it refused
//   content_versions, media_files   the material, only what may be kept
//   meta "quiz:..."   her picks in a quiz attempt she has not sent (core/quiz.ts)
//
// An edit and its queue entry are one transaction. A change that has been in a
// message is never edited. Text is only let go when the server has it, or she
// takes it back herself.

import type { MyTask } from "@gml/shared/api-contracts/app/bootstrap";
import type { RttMedia } from "@gml/shared/api-contracts/app/rtt-media";
import type { Change, SyncRequest, SyncResponse } from "@gml/shared/api-contracts/app/sync";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { contact, tick, type Clock, type Moment } from "./offline";
import { keptPlace, keptTick } from "./rtt";
import { transaction, type Sql } from "./sql";

export type ActivityRecord = SyncResponse["activities"][number];
export type Note = SyncResponse["notes"][number];
export type Copy = SyncResponse["copies"][number];
/** `item`: of RTT, which is fetched by its reading or lesson. */
export type MediaInfo = NonNullable<SyncResponse["media"]>[number] & { item?: RttMedia["item"]; itemId?: string };
export type Enrolment = NonNullable<SyncResponse["enrolments"]>[number];
export type Value = string | string[];
/** One of her enrolments and an activity of it. */
export type Place = { enrolment: string; activity: string };
/** `practice`: her picks, by block and item. Her own, never scored, and not an answer. */
export type Resume = { part?: string; video?: Record<string, number>; practice?: Record<string, Record<string, string>> };
/** An ordinary task of one of her enrolments. */
export type TaskSpot = { enrolment: string; task: string };
/** Where her words and files go. */
export type Spot = Place | TaskSpot;
/** A file she added or took off. It goes by its own road (api-contracts/app/files.ts), never in a message. */
export type FileStep = ({ activityId: string; versionId: string; assignmentId?: undefined } | { assignmentId: string; activityId?: undefined; versionId?: undefined }) & {
  id: string;
  enrolmentId: string;
  kind: "file" | "fileRemove";
  fileId: string;
  name: string | null;
  type: string;
  size: number;
  dependsOn?: undefined;
};
export type Attached = { id: string; name: string | null; type: string; size: number | null; pending: boolean };
export type Queued = { seq: number; change: Change | FileStep; title: ActivityRecord["title"] | null; sent: boolean; refused: string | null };
export type MediaFile = { mediaId: string; bytes: number; sha256: string; done: boolean; paused: boolean; error: string | null };
/**
 * Her picks in one quiz attempt, by question: never anything about which are right. `sent`: the answers have left the
 * phone and GML may have them. `until`: by the phone's clock, when a timed attempt can take nothing more. `subject`:
 * of an RTT quiz.
 */
export type KeptQuiz = { attemptId: string; title: string; picks: Record<string, number | number[]>; sent?: boolean; until?: number; subject?: string };

type Of<K extends Change["kind"]> = Extract<Change, { kind: K }>;
type Latest = NonNullable<MyTask["latest"]>;
/** A task as its screen shows it. */
export type TaskShown = {
  task: MyTask;
  /** What stands in the boxes: hers while GML has not taken it, else what GML holds. */
  body: string;
  linkUrl: string;
  files: Attached[];
  /** "queued": not sent yet, an edit takes it back. "sent": GML may have it. */
  sending: "queued" | "sent" | null;
  editable: boolean;
  /** What GML did not take. */
  refused: Queued[];
  /** It was changed elsewhere and she has not yet said which words stand: nothing is sent before that. */
  choose: boolean;
};
/** Where a video begins: where she was, and after its end from the start again (the website's player does the same). */
export const fromHere = (at: number, duration: number | null) => (duration && at >= duration - 5 ? 0 : at);
export type NoteShown = { id: string; body: string; revision: number; last?: Queued };

export const MAX_CHANGES = 50;
/** Of the server's 1 MB, leaving room for the cursor. */
export const MAX_MESSAGE_BYTES = 900_000;
/** A refusal of these is kept and shown to her; a position or a settled copy is not her writing. */
const KEPT = new Set<Queued["change"]["kind"]>(["answers", "note", "noteDelete", "finish", "submit", "file", "fileRemove", "rttTick", "task", "taskSubmit"]);
const isSubmit = (c: Queued["change"]) => c.kind === "submit" || c.kind === "taskSubmit";
/** The place of a change that has files or is sent: an activity or a task. */
const spotOf = (c: FileStep | Of<"task" | "taskSubmit">): Spot =>
  c.assignmentId !== undefined ? { enrolment: c.enrolmentId, task: c.assignmentId } : { enrolment: c.enrolmentId, activity: c.activityId! };
const isFile = (c: Queued["change"]): c is FileStep => c.kind === "file" || c.kind === "fileRemove";
/** A change of nothing: it only asks the server what the draft is now, for a submission made after a file. */
export const isMarker = (c: Queued["change"]) => c.kind === "answers" && !Object.keys(c.answers).length;

export const emptyValue = (v: Value | undefined) => v === undefined || v.length === 0;
const inOrder = (v: Value) => JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
export const sameValue = (a: Value | undefined, b: Value | undefined) => (emptyValue(a) ? emptyValue(b) : !emptyValue(b) && inOrder(a!) === inOrder(b!));
/** What the server can store: no NUL, no half of a surrogate pair. */
const storable = (s: string) => s.replace(/[\u0000\ud800-\udfff]/gu, "");
const at = (c: Queued["change"], p: Spot) =>
  "enrolmentId" in c && c.enrolmentId === p.enrolment && ("task" in p ? "assignmentId" in c && c.assignmentId === p.task : "activityId" in c && c.activityId === p.activity);
const key = (p: Place) => `${p.enrolment}/${p.activity}`;

/**
 * A reading or a video that may not be kept is shown while online and is never
 * written to the phone (plan F5, F6): its text, captions and transcript are left
 * out. `now` is the latest list of media; what it does not allow goes, also from
 * what was stored before.
 */
export function forKeeping(v: VersionResponse, now: MediaInfo[]): VersionResponse {
  const keep = new Set(v.media.flatMap((m) => (m.available && m.offlineAllowed && now.find((n) => n.id === m.id)?.offlineAllowed ? [m.id] : [])));
  return {
    ...v,
    media: v.media.map((m) => (!m.available || keep.has(m.id) ? m : { ...m, offlineAllowed: false, captions: null, chapters: null, transcript: null })),
    definition: {
      ...v.definition,
      parts: v.definition.parts.map((part) => ({
        ...part,
        blocks: part.blocks.map((b) => (b.type === "reading" && b.mediaId && !keep.has(b.mediaId) ? { ...b, sections: [] } : b)),
      })),
    },
  };
}

export class Store {
  private listeners = new Set<() => void>();
  private writing = false;
  /** The phone could not keep the last thing it was given: no room, or its storage failed. Every screen says so. */
  full = false;

  constructor(
    private db: Sql,
    private newId: () => string,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private write<T>(work: () => T): T {
    if (this.writing) return work();
    this.writing = true;
    this.full = true; // until it has worked
    try {
      const out = transaction(this.db, work);
      this.full = false;
      return out;
    } finally {
      this.writing = false;
      for (const listener of this.listeners) listener();
    }
  }

  /** What she does on a screen. When the phone cannot keep it nothing of it has happened: the screen shows what is there, and `full` why. */
  private act<T>(work: () => T, otherwise: T): T {
    if (this.writing) return work();
    try {
      return this.write(work);
    } catch {
      return otherwise;
    }
  }

  // ── small things ─────────────────────────────────────────────────────────

  setting<T>(name: string): T | undefined {
    const row = this.db.all<{ v: string }>("SELECT v FROM meta WHERE k = ?", name)[0];
    return row && (JSON.parse(row.v) as T);
  }
  /** Part of a write it fails with it. Alone it is a small thing (a choice, the clock): it must not stop her reading. */
  set(name: string, value: unknown): void {
    const alone = !this.writing;
    try {
      this.db.run("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", name, JSON.stringify(value));
      if (alone) this.full = false;
    } catch (err) {
      if (!alone) throw err;
      this.full = true;
    }
  }
  /** Made once for this person on this phone. */
  deviceId(): string {
    let id = this.setting<string>("deviceId");
    if (!id) this.set("deviceId", (id = this.newId()));
    return id;
  }
  cursor = () => this.setting<string>("cursor") ?? null;
  enrolments = () => this.setting<Enrolment[]>("enrolments") ?? [];
  /** RTT's media she may keep, as GET rtt/media last said (core/downloads.ts asks). */
  rttMedia = () => this.setting<RttMedia[]>("rtt:media") ?? [];
  /** What may be kept, of the workbook and of RTT. One rights record can be material of both: a no counts, then the entry with a file to fetch. */
  media(): MediaInfo[] {
    const all = new Map((this.setting<MediaInfo[]>("media") ?? []).map((m) => [m.id, m]));
    for (const m of this.rttMedia()) {
      const own = all.get(m.id);
      if (!own || (own.offlineAllowed && !own.download)) all.set(m.id, m);
    }
    return [...all.values()];
  }
  lastContact = () => this.setting<string>("serverTime") ?? null;

  /** The offline clock as of now, or null before the first contact. */
  clock(now: Moment): Clock | null {
    const was = this.setting<Clock>("clock");
    if (!was) return null;
    const next = tick(was, now);
    this.set("clock", next);
    return next;
  }

  // ── what the server said ─────────────────────────────────────────────────

  private one<T>(kind: string, id: string): T | undefined {
    const row = this.db.all<{ json: string }>("SELECT json FROM records WHERE kind = ? AND id = ?", kind, id)[0];
    return row && (JSON.parse(row.json) as T);
  }
  private every<T>(kind: string): T[] {
    return this.db.all<{ json: string }>("SELECT json FROM records WHERE kind = ? ORDER BY id", kind).map((r) => JSON.parse(r.json) as T);
  }
  private put(kind: string, id: string, value: unknown): void {
    this.db.run("INSERT INTO records (kind, id, json) VALUES (?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET json = excluded.json", kind, id, JSON.stringify(value));
  }
  private prune(kind: string, named: Set<string>): void {
    for (const { id } of this.db.all<{ id: string }>("SELECT id FROM records WHERE kind = ?", kind)) if (!named.has(id)) this.db.run("DELETE FROM records WHERE kind = ? AND id = ?", kind, id);
  }

  activity = (p: Place) => this.one<ActivityRecord>("activity", key(p));
  activities = () => this.every<ActivityRecord>("activity");
  notes = () => this.every<Note>("note");
  /** Her saved copies, less those she has just dealt with. */
  copies(): Copy[] {
    const done = new Set(this.waiting().flatMap((r) => (r.change.kind === "copyResolve" ? [r.change.copyId] : [])));
    return this.every<Copy>("copy").filter((c) => !done.has(c.id));
  }

  /** Words this phone sent that did not become her work: the conflict screen says which of two texts is this phone's. */
  lost = (p: Place) => this.setting<[string, Value][]>(`lost:${key(p)}`) ?? [];
  private noteLost(c: Queued["change"]): void {
    if (c.kind !== "answers" && c.kind !== "note") return;
    const words: [string, Value][] = c.kind === "note" ? [[c.blockId, c.body]] : Object.entries(c.answers);
    const p = { enrolment: c.enrolmentId, activity: c.activityId };
    this.set(`lost:${key(p)}`, [...this.lost(p), ...words].slice(-50));
  }
  /** Her words do not stay longer than the copy or the note they are in. */
  private forgetLost(p: Place, gone: (question: string, words: Value) => boolean): void {
    const had = this.lost(p);
    const left = had.filter(([question, words]) => !gone(question, words));
    if (left.length < had.length) this.set(`lost:${key(p)}`, left);
  }

  // ── the queue ────────────────────────────────────────────────────────────

  private rows(where = ""): Queued[] {
    return this.db
      .all<{ seq: number; change: string; about: string; sent: number; refused: string | null }>(`SELECT seq, change, about, sent, refused FROM outbox ${where} ORDER BY seq`)
      .map((r) => ({ seq: r.seq, change: JSON.parse(r.change) as Queued["change"], title: JSON.parse(r.about) as Queued["title"], sent: r.sent === 1, refused: r.refused }));
  }
  /** Not yet decided, in the order she made them. */
  waiting = () => this.rows("WHERE refused IS NULL");
  /** Refused: the server has not kept these, so the phone does. */
  kept = () => this.rows("WHERE refused IS NOT NULL");
  /** How many things she did that have not reached GML. A place in a video is not one. */
  unsent = () => this.rows().filter((r) => (KEPT.has(r.change.kind) || r.change.kind === "parts") && !isMarker(r.change)).length + this.quizzesWaiting().length;

  // ── quizzes that count ───────────────────────────────────────────────────
  // Not in the queue: a quiz is sent by her, while online (core/quiz.ts).

  quiz = (slug: string) => this.setting<KeptQuiz>(`quiz:${slug}`) ?? null;
  keepQuiz(slug: string, kept: KeptQuiz): void {
    this.act(() => this.set(`quiz:${slug}`, kept), undefined);
  }
  /** Only that attempt's: an answer that comes late takes no newer attempt's picks with it. */
  dropQuiz(slug: string, attemptId: string): void {
    this.act(() => {
      if (this.quiz(slug)?.attemptId === attemptId) this.db.run("DELETE FROM meta WHERE k = ?", `quiz:${slug}`);
    }, undefined);
  }
  /** Picks GML has not answered for, while it can still take them: signing out would lose them. */
  quizzesWaiting(): (KeptQuiz & { slug: string })[] {
    return this.db
      .all<{ k: string; v: string }>("SELECT k, v FROM meta WHERE k LIKE ?", "quiz:%")
      .map(({ k, v }) => ({ slug: k.slice("quiz:".length), ...(JSON.parse(v) as KeptQuiz) }))
      .filter((q) => Object.keys(q.picks).length > 0 && (q.until === undefined || q.until > Date.now()));
  }

  private add<C extends Queued["change"]>(change: C, p: Place | null, title: Queued["title"] = p ? (this.activity(p)?.title ?? null) : null): C {
    this.db.run("INSERT INTO outbox (id, change, about) VALUES (?, ?, ?)", change.id, JSON.stringify(change), JSON.stringify(title));
    return change;
  }
  private update<C extends Queued["change"]>(row: Queued, change: C): C {
    this.db.run("UPDATE outbox SET change = ? WHERE seq = ?", JSON.stringify(change), row.seq);
    return change;
  }
  private drop(row: Queued): void {
    this.db.run("DELETE FROM outbox WHERE seq = ?", row.seq);
  }
  private refuse(row: Queued, error: string): void {
    this.db.run("UPDATE outbox SET refused = ? WHERE seq = ?", error, row.seq);
  }
  private dependedOn = (id: string) => this.waiting().some((r) => r.change.dependsOn === id);
  private last<K extends Change["kind"]>(kind: K, p: Place): (Queued & { change: Of<K> }) | undefined {
    return this.waiting().findLast((r) => r.change.kind === kind && at(r.change, p)) as (Queued & { change: Of<K> }) | undefined;
  }
  /** What she asked to send is no longer what she sees: a submission not yet sent goes, with the change it rested on. */
  private unask(p: Spot): void {
    for (const r of this.waiting()) if (!r.sent && at(r.change, p) && (isSubmit(r.change) || isMarker(r.change))) this.drop(r);
  }

  // ── what she sees ────────────────────────────────────────────────────────

  /** All her answers: the server's under her own changes that are still on their way. Empty ones are left out. */
  screen(p: Place): Record<string, Value> {
    const all: Record<string, Value> = { ...this.activity(p)?.work?.answers };
    for (const { change: c } of this.waiting()) if (c.kind === "answers" && at(c, p)) Object.assign(all, c.answers);
    return Object.fromEntries(Object.entries(all).filter(([, v]) => !emptyValue(v)));
  }
  shown(p: Place, question: string): Value | undefined {
    const all = this.screen(p);
    return Object.hasOwn(all, question) ? all[question] : undefined;
  }
  /** `notes`, `waiting`: read before, by who asks for many. */
  shownNote(p: Place, blockId: string, notes = this.notes(), waiting = this.waiting()): NoteShown | null {
    const held = notes.find((n) => n.enrolmentId === p.enrolment && n.activityId === p.activity && n.blockId === blockId);
    let now: NoteShown | null = held ? { id: held.id, body: held.body, revision: held.revision } : null;
    for (const row of waiting) {
      const c = row.change;
      if (c.kind === "note" && at(c, p) && c.blockId === blockId) now = { id: c.noteId, body: c.body, revision: c.base, last: row };
      if (c.kind === "noteDelete" && now?.id === c.noteId) now = null;
    }
    return now;
  }
  /** Parts she passed and boxes she ticked. */
  done(p: Place): string[] {
    const all = new Set(this.activity(p)?.work?.parts);
    for (const { change: c } of this.waiting()) if (c.kind === "parts" && at(c, p)) c.parts.forEach((x) => all.add(x));
    return [...all];
  }
  resume(p: Place): Resume {
    let now: Resume = this.activity(p)?.work?.resume ?? {};
    for (const { change: c } of this.waiting()) if (c.kind === "resume" && at(c, p)) now = over(now, c.resume);
    return now;
  }
  /** "queued": not sent yet, an edit takes it back. "sent": GML may have it; only the answer will tell. */
  submitState(p: Place): "queued" | "sent" | null {
    const row = this.last("submit", p);
    return row ? (row.sent ? "sent" : "queued") : null;
  }
  /**
   * The version her screen shows. Until the server has started her work, what
   * she does carries the version she did it on, also when a newer one has come.
   */
  versionFor(p: Place): string | null {
    const a = this.activity(p);
    if (!a?.version) return null;
    if (a.work?.startedAt || a.work?.attempt) return a.version.id;
    const first = this.waiting().find((r) => at(r.change, p) && "versionId" in r.change)?.change;
    return (first && "versionId" in first && first.versionId) || a.version.id;
  }
  private on = (p: Place) => ({ id: this.newId(), enrolmentId: p.enrolment, activityId: p.activity, versionId: this.versionFor(p)! });

  // ── what she does ────────────────────────────────────────────────────────
  // The screens allow these only on work that is open; the server decides.

  /** Returns the change that now holds the text, or null when nothing changed. */
  type(p: Place, question: string, value: Value): Change | null {
    return this.act(() => {
      const version = this.versionFor(p);
      const next = typeof value === "string" ? storable(value) : value;
      const was = this.shown(p, question);
      if (!version || sameValue(was, next)) return null;
      // Sending was asked for text that is no longer on the screen: she submits again.
      this.unask(p);
      const row = this.waiting().findLast((r) => r.change.kind === "answers" && at(r.change, p) && !isMarker(r.change)) as (Queued & { change: Of<"answers"> }) | undefined;
      if (row && !row.sent && row.change.versionId === version && Object.keys(row.change.answers).join() === question && !this.dependedOn(row.change.id)) {
        return this.update(row, { ...row.change, answers: { [question]: next } });
      }
      return this.add({ ...this.on(p), kind: "answers", answers: { [question]: next }, base: was === undefined ? {} : { [question]: was }, dependsOn: row?.change.id }, p);
    }, null);
  }

  note(p: Place, blockId: string, body: string): Change | null {
    return this.act(() => {
      const next = storable(body);
      const was = this.shownNote(p, blockId);
      if (!this.versionFor(p) || (was?.body ?? "") === next) return null;
      const row = was?.last as (Queued & { change: Of<"note"> }) | undefined;
      if (row && !row.sent && !this.dependedOn(row.change.id)) return this.update(row, { ...row.change, body: next });
      return this.add({ ...this.on(p), kind: "note", noteId: was?.id ?? this.newId(), blockId, body: next, base: was?.revision ?? 0, dependsOn: row?.change.id }, p);
    }, null);
  }

  deleteNote(p: Place, blockId: string): void {
    this.act(() => {
      const was = this.shownNote(p, blockId);
      if (!was) return;
      this.forgetLost(p, (question) => question === blockId);
      const row = was.last as (Queued & { change: Of<"note"> }) | undefined;
      // Written on this phone and never sent: there is nothing to delete anywhere else.
      if (row && !row.sent && row.change.base === 0 && !row.change.dependsOn && !this.dependedOn(row.change.id)) return this.drop(row);
      this.add({ id: this.newId(), enrolmentId: p.enrolment, kind: "noteDelete", noteId: was.id, base: was.revision, dependsOn: row?.change.id }, p);
    }, undefined);
  }

  tick(p: Place, ...ids: string[]): void {
    this.act(() => {
      const had = this.done(p);
      const fresh = ids.filter((x) => !had.includes(x));
      if (!this.versionFor(p) || !fresh.length) return;
      const row = this.last("parts", p);
      if (row && !row.sent) this.update(row, { ...row.change, parts: [...row.change.parts, ...fresh] });
      else this.add({ ...this.on(p), kind: "parts", parts: fresh }, p);
    }, undefined);
  }

  /** Where she is. The first one for an activity is how Start is told. */
  position(p: Place, resume: Resume): void {
    this.act(() => {
      if (!this.versionFor(p)) return;
      const started = this.activity(p)?.work?.startedAt || this.waiting().some((r) => at(r.change, p));
      const now = this.resume(p);
      if (started && JSON.stringify(over(now, resume)) === JSON.stringify(now)) return;
      const row = this.last("resume", p);
      if (row && !row.sent) this.update(row, { ...row.change, resume: over(row.change.resume, resume) });
      else this.add({ ...this.on(p), kind: "resume", resume }, p);
    }, undefined);
  }

  finish(p: Place): void {
    this.act(() => {
      if (!this.versionFor(p) || this.last("finish", p)) return;
      for (const r of this.kept()) if (r.change.kind === "finish" && at(r.change, p)) this.drop(r);
      this.add({ ...this.on(p), kind: "finish" }, p);
    }, undefined);
  }

  /** `answers`, `files`: her answers and the ids of her files as the check page showed them. The server sends nothing else. */
  submit(p: Place, answers: Record<string, Value>, files: string[] = []): Change | null {
    return this.act(() => {
      if (!this.versionFor(p) || this.submitState(p)) return null;
      for (const r of this.kept()) if (r.change.kind === "submit" && at(r.change, p)) this.drop(r);
      let dependsOn = this.last("answers", p)?.change.id;
      // A file makes a new revision of the draft. So while one is on its way, a change of nothing goes behind it all and
      // the submission rests on that one; the message holds both back until the files are there. (Messages go before
      // files, so no answer from before a file is still awaited once the file is there.)
      if (this.waiting().some((r) => isFile(r.change) && at(r.change, p))) {
        dependsOn = this.add({ ...this.on(p), kind: "answers", answers: {}, base: {}, dependsOn }, p).id;
      }
      const work = this.activity(p)!.work;
      const shown = Object.fromEntries(Object.entries(answers).filter(([, v]) => !emptyValue(v)));
      return this.add(
        { ...this.on(p), kind: "submit", answers: shown, files, ...(dependsOn ? { dependsOn } : { base: { attempt: work?.attempt ?? 0, revision: work?.revision ?? 0 } }) },
        p,
      );
    }, null);
  }

  // ── RTT: where she is in a lesson video ──────────────────────────────────

  /** Kept at once and sent when there is a network. The furthest counts, as at the server. */
  placeRtt(lessonId: string, seconds: number): void {
    const at = Math.floor(seconds);
    // A value the message's contract refuses would hold back everything behind it.
    if (!(at >= 0 && at <= 86_400)) return;
    this.act(() => {
      const row = this.waiting().findLast((r) => r.change.kind === "rttPlace" && r.change.lessonId === lessonId) as (Queued & { change: Of<"rttPlace"> }) | undefined;
      if (row && at <= row.change.seconds) return;
      if (row && !row.sent) this.update(row, { ...row.change, seconds: at });
      else this.add({ id: this.newId(), kind: "rttPlace", lessonId, seconds: at }, null, null);
    }, undefined);
  }

  /** Where a lesson video begins: the furthest of what the server said and what is not sent yet. */
  placeOf(lessonId: string, server: number | null, duration: number | null): number {
    const queued = this.waiting().flatMap((r) => (r.change.kind === "rttPlace" && r.change.lessonId === lessonId ? [r.change.seconds] : []));
    return fromHere(Math.max(0, server ?? 0, ...queued), duration);
  }

  // ── RTT ticks ────────────────────────────────────────────────────────────

  /** A lesson or reading ticked or unticked, off the network too. `title`: what the list of unsent work calls it. */
  tickRtt(item: "lesson" | "reading", itemId: string, done: boolean, title: string): void {
    this.act(() => {
      const mine = (r: Queued) => r.change.kind === "rttTick" && r.change.itemId === itemId;
      for (const r of this.kept()) if (mine(r)) this.drop(r);
      const row = this.waiting().findLast(mine) as (Queued & { change: Of<"rttTick"> }) | undefined;
      if (row && !row.sent) this.update(row, { ...row.change, done });
      // After one that is on its way it waits for it: the last one the server takes is what stays.
      else this.add({ id: this.newId(), kind: "rttTick", item, itemId, done, dependsOn: row?.change.id }, null, { en: title });
    }, undefined);
  }

  /** What she ticked and GML has not answered yet, by lesson or reading. */
  rttTicks(): Map<string, boolean> {
    return new Map(this.waiting().flatMap((r) => (r.change.kind === "rttTick" ? [[r.change.itemId, r.change.done] as const] : [])));
  }

  // ── ordinary tasks ───────────────────────────────────────────────────────

  /** Her tasks as bootstrap last said (core/ascend.ts), with what GML has taken since. */
  tasks = () => this.setting<MyTask[]>("asc:tasks") ?? [];
  task = (p: TaskSpot) => this.tasks().find((t) => t.enrolmentId === p.enrolment && t.id === p.task);

  private words(rows: Queued[], p: TaskSpot) {
    return rows.filter((r) => at(r.change, p) && (r.change.kind === "task" || r.change.kind === "taskSubmit")) as (Queued & { change: Of<"task"> | Of<"taskSubmit"> })[];
  }

  taskShown(p: TaskSpot): TaskShown | null {
    const task = this.task(p);
    if (!task) return null;
    const waiting = this.words(this.waiting(), p);
    const refused = this.words(this.kept(), p);
    const submit = waiting.findLast((r) => r.change.kind === "taskSubmit");
    const sending = submit ? (submit.sent ? ("sent" as const) : ("queued" as const)) : null;
    // Sent back: the next attempt starts empty, as on the website.
    const held = task.latest?.status === "changes_requested" ? null : task.latest;
    const editable = task.open && sending !== "sent" && (task.latest?.status === "draft" || task.canStart);
    const own = (waiting.at(-1) ?? (editable ? refused.at(-1) : undefined))?.change;
    const server = editable ? held : task.latest;
    const choose = editable && !waiting.length && refused.some((r) => r.refused === "changed_elsewhere");
    return { task, body: own ? own.body : (server?.body ?? ""), linkUrl: (own ? own.linkUrl : server?.linkUrl) ?? "", files: this.attached(p), sending, editable, refused, choose };
  }

  /**
   * Her text and link as they stand now: kept at once, sent when it can be. While GML holds another version she has yet
   * to choose, typing only changes her kept words; `chosen`: she says that these go over the other ones.
   */
  taskDraft(p: TaskSpot, body: string, linkUrl: string, chosen = false): void {
    this.act(() => {
      const shown = this.taskShown(p);
      if (!shown?.editable) return;
      const words = { body: storable(body), linkUrl: storable(linkUrl) || null };
      // After a refusal the same words again are a new change: "keep my words".
      if (!shown.refused.length && words.body === shown.body && (words.linkUrl ?? "") === shown.linkUrl) return;
      if (shown.choose && !chosen) {
        const last = shown.refused.at(-1)!;
        return void this.update(last, { ...last.change, ...words });
      }
      this.unask(p);
      const row = this.words(this.waiting(), p).findLast((r) => r.change.kind === "task");
      if (row && !row.sent && !this.dependedOn(row.change.id)) return void this.update(row, { ...row.change, ...words });
      // `seen`: what GML holds as far as her screen knows. After a change still on its way, GML compares with that one.
      this.add({ id: this.newId(), kind: "task", enrolmentId: p.enrolment, assignmentId: p.task, ...words, seen: shown.task.seen, dependsOn: row?.change.id }, null, { en: shown.task.title });
    }, undefined);
  }

  /** Send what the screen shows: these words and these files, or GML sends nothing. */
  taskSend(p: TaskSpot): void {
    this.act(() => {
      const shown = this.taskShown(p);
      if (!shown?.editable || shown.sending || shown.choose) return;
      for (const r of this.words(this.kept(), p)) if (r.change.kind === "taskSubmit") this.drop(r);
      const before = this.words(this.waiting(), p).findLast((r) => r.change.kind === "task");
      this.add(
        { id: this.newId(), kind: "taskSubmit", enrolmentId: p.enrolment, assignmentId: p.task, body: shown.body, linkUrl: shown.linkUrl || null, files: shown.files.map((f) => f.id), ...(before ? { dependsOn: before.change.id } : { seen: shown.task.seen }) },
        null,
        { en: shown.task.title },
      );
    }, undefined);
  }

  /** GML has taken something of this attempt: the kept task says so at once. */
  private patchTask(p: TaskSpot, attempt: number, change: (had: Latest) => Partial<Latest>, more: Partial<MyTask> = {}): void {
    this.set(
      "asc:tasks",
      this.tasks().map((t) => {
        if (t.enrolmentId !== p.enrolment || t.id !== p.task || (t.latest?.attempt ?? 0) > attempt) return t;
        // An answer that comes late does not undo what GML has said since: sent, or decided.
        if (t.latest?.attempt === attempt && t.latest.status !== "draft") return t;
        const had: Latest = t.latest?.attempt === attempt ? t.latest : { attempt, status: "draft", feedback: null, body: null, linkUrl: null, files: [] };
        return { ...t, ...more, latest: { ...had, ...change(had) } };
      }),
    );
  }

  private taskTaken(c: Of<"task"> | Of<"taskSubmit">, attempt: number, seen: number | undefined): void {
    const p = { enrolment: c.enrolmentId, task: c.assignmentId };
    const status = c.kind === "task" ? "draft" : "submitted";
    this.patchTask(p, attempt, () => ({ status, body: c.body || null, linkUrl: c.linkUrl }), { canStart: false, ...(seen === undefined ? {} : { seen }) });
    // She has written since GML refused, and that is taken: the refused words are settled.
    for (const r of this.words(this.kept(), p)) this.drop(r);
  }

  // ── her files ────────────────────────────────────────────────────────────

  private held(p: Spot): { id: string; name: string | null; type: string; size: number | null }[] {
    if (!("task" in p)) return this.activity(p)?.work?.files ?? [];
    const latest = this.task(p)?.latest;
    return latest && latest.status !== "changes_requested" ? latest.files : [];
  }
  private has = (p: Spot) => ("task" in p ? this.task(p) !== undefined : this.versionFor(p) !== null);
  private onSpot = (p: Spot) => ("task" in p ? { id: this.newId(), enrolmentId: p.enrolment, assignmentId: p.task } : this.on(p));
  private titleOf = (p: Spot): Queued["title"] => ("task" in p ? { en: this.task(p)!.title } : (this.activity(p)?.title ?? null));

  /** Her files as the check page lists them: the server's, less what she took off, then what is on its way. */
  attached(p: Spot): Attached[] {
    const all = new Map<string, Attached>(this.held(p).map((f) => [f.id, { ...f, pending: false }]));
    for (const { change: c } of this.waiting()) {
      if (!at(c, p)) continue;
      if (c.kind === "file") all.set(c.fileId, { id: c.fileId, name: c.name, type: c.type, size: c.size, pending: true });
      if (c.kind === "fileRemove") all.delete(c.fileId);
    }
    return [...all.values()];
  }

  /** She works on a new attempt after one that was sent back: the files stay with the earlier one. */
  again(p: Spot): boolean {
    const last = "task" in p ? this.task(p)?.latest : this.activity(p)?.work;
    return Boolean(last && (last.attempt > 1 || last.status === "changes_requested"));
  }

  /** `fileId`: made on the phone, and the file's id from then on. */
  addFile(p: Spot, file: { fileId: string; name: string; type: string; size: number }): boolean {
    return this.act(() => {
      if (!this.has(p)) return false;
      this.unask(p);
      this.add({ ...this.onSpot(p), ...file, id: file.fileId, kind: "file" as const }, null, this.titleOf(p));
      return true;
    }, false);
  }

  /** True: the phone needs the bytes no longer, because they were never sent or were refused. */
  removeFile(p: Spot, fileId: string): boolean {
    return this.act(() => {
      const adding = this.rows().find((r) => r.change.kind === "file" && r.change.fileId === fileId);
      if (adding && (adding.refused || !adding.sent)) {
        this.drop(adding);
        if (!adding.refused) this.unask(p);
        return true;
      }
      // Once sent the server may have it: the removal goes after it, and the file is sent first if need be.
      const had = this.attached(p).find((f) => f.id === fileId);
      if (!had || !this.has(p)) return false;
      this.unask(p);
      this.add({ ...this.onSpot(p), kind: "fileRemove", fileId, name: had.name, type: had.type, size: had.size ?? 0 }, null, this.titleOf(p));
      return false;
    }, false);
  }

  /** Before the request: from now on the server may have it. False: she has taken it back meanwhile. */
  sendingFile(changeId: string): boolean {
    return this.write(() => {
      if (!this.waiting().some((r) => r.change.id === changeId)) return false;
      this.db.run("UPDATE outbox SET sent = 1 WHERE id = ?", changeId);
      return true;
    });
  }

  /**
   * The server has done it. `draft`: her draft after it, so that a submission made before the next sync names the right
   * one. `fileId`: the server's, which for the same bytes added twice is the first one's.
   */
  fileDone(changeId: string, draft: { attempt: number; revision: number } | null, fileId?: string): void {
    this.write(() => {
      const row = this.waiting().find((r) => r.change.id === changeId);
      if (!row || !isFile(row.change)) return;
      const c = row.change;
      const p = spotOf(c);
      const id = fileId ?? c.fileId;
      this.drop(row);
      if (id !== c.fileId) {
        // Two of hers are one there. It goes only when she took off both.
        const removals = this.waiting().filter((r) => r.change.kind === "fileRemove");
        const second = removals.filter((r) => (r.change as FileStep).fileId === c.fileId);
        for (const r of second.length ? second : removals.filter((r) => (r.change as FileStep).fileId === id)) this.drop(r);
        for (const r of this.waiting()) {
          const other = r.change;
          if ((other.kind === "submit" || other.kind === "taskSubmit") && !r.sent && at(other, p)) this.update(r, { ...other, files: [...new Set((other.files ?? []).map((f) => (f === c.fileId ? id : f)))] });
        }
      }
      if ("task" in p) {
        if (!draft) return;
        return this.patchTask(p, draft.attempt, (had) => ({
          files: c.kind === "fileRemove" ? had.files.filter((f) => f.id !== id) : had.files.some((f) => f.id === id) ? had.files : [...had.files, { id, name: c.name, type: c.type, size: c.size }],
        }));
      }
      const record = this.activity(p);
      const work = record?.work;
      // Only forward: an answer that comes late must not put an older draft over what a sync brought.
      if (!work || !draft?.revision || draft.attempt < work.attempt || (draft.attempt === work.attempt && draft.revision <= work.revision)) return;
      const had = draft.attempt === work.attempt ? work.files : [];
      const files =
        c.kind === "fileRemove" ? had.filter((f) => f.id !== id) : had.some((f) => f.id === id) ? had : [...had, { id, name: c.name, type: c.type, size: c.size }];
      const state = record.state === "not_started" || record.state === "changes_requested" ? "in_progress" : record.state;
      this.put("activity", key(p), { ...record, state, work: { ...work, attempt: draft.attempt, revision: draft.revision, status: "draft", files } });
    });
  }

  /**
   * The server did not do it: she keeps it and is told, and a submission that listed it does not go without it. True:
   * it was a file she has since taken off, so nothing is left to tell and its bytes can go.
   */
  fileRefused(changeId: string, error: string): boolean {
    return this.write(() => {
      const row = this.waiting().find((r) => r.change.id === changeId);
      if (!row || !isFile(row.change)) return false;
      const c = row.change;
      const takenOff = this.waiting().filter((r) => c.kind === "file" && r.change.kind === "fileRemove" && r.change.fileId === c.fileId);
      if (takenOff.length) {
        [row, ...takenOff].forEach((r) => this.drop(r));
        return true;
      }
      this.refuse(row, error);
      const p = spotOf(c);
      const submit = this.waiting().findLast((r) => isSubmit(r.change) && at(r.change, p));
      if (submit && !submit.sent) this.giveUp(submit, "depends_failed");
      this.unask(p);
      return false;
    });
  }

  /** `used`: the change that put the copy's words back into her work; it is settled only if that one is taken. */
  settle(copy: Copy, erase = false, used?: string): void {
    this.act(() => {
      const words = Object.entries(copy.kind === "note" ? { [copy.blockId ?? ""]: copy.payload.body } : copy.payload) as [string, Value][];
      this.forgetLost({ enrolment: copy.enrolmentId, activity: copy.activityId }, (question, had) => words.some(([k, v]) => k === question && sameValue(v, had)));
      this.add({ id: this.newId(), enrolmentId: copy.enrolmentId, kind: "copyResolve", copyId: copy.id, erase, dependsOn: used }, null);
    }, undefined);
  }

  /** Put an earlier copy back: instead of what is there, or after it. */
  useCopy(copy: Copy, how: "instead" | "both"): void {
    this.act(() => {
      const p = { enrolment: copy.enrolmentId, activity: copy.activityId };
      const joined = (now: unknown, old: string) => (how === "both" && typeof now === "string" && now ? `${now}\n\n${old}` : old);
      let used: string | undefined;
      if (copy.kind === "note" && copy.blockId) used = this.note(p, copy.blockId, joined(this.shownNote(p, copy.blockId)?.body, String(copy.payload.body ?? "")))?.id;
      else
        for (const [question, v] of Object.entries(copy.payload as Record<string, Value>)) {
          used = this.type(p, question, typeof v === "string" ? joined(this.shown(p, question), v) : v)?.id ?? used;
        }
      this.settle(copy, false, used);
    }, undefined);
  }

  /** She has seen a refused change and no longer wants it kept. False: the phone could not write that down. */
  dismiss(changeId: string): boolean {
    return this.act(() => (this.db.run("DELETE FROM outbox WHERE id = ? AND refused IS NOT NULL", changeId), true), false);
  }

  // ── what goes over the network ───────────────────────────────────────────

  /** The next message. What is in it is from now on never edited. `held`: left out, with what rests on it. */
  message(sentAt: Date, limit = MAX_CHANGES, held: ReadonlySet<string> = new Set()): SyncRequest {
    return this.write(() => {
      const changes: Change[] = [];
      let size = 0;
      for (const row of this.free(held)) {
        const bytes = JSON.stringify(row.change).length * 3; // at most, in UTF-8
        if (changes.length && (changes.length >= limit || size + bytes > MAX_MESSAGE_BYTES)) break;
        this.db.run("UPDATE outbox SET sent = 1 WHERE seq = ?", row.seq);
        changes.push(row.change);
        size += bytes;
      }
      return { deviceId: this.deviceId(), sentAt: sentAt.toISOString(), cursor: this.cursor(), changes };
    });
  }

  /**
   * What may go into a message now: not a file (those go by their own road), nothing held back, nothing that rests on
   * one that is. A submission and its change of nothing wait until the files of their activity are there.
   */
  free(held: ReadonlySet<string>): (Queued & { change: Change })[] {
    const stopped = new Set(held);
    const rows = this.waiting();
    const files = new Set(rows.flatMap((r) => (isFile(r.change) ? [`${r.change.enrolmentId}/${r.change.assignmentId ?? r.change.activityId}`] : [])));
    return rows.filter((row): row is Queued & { change: Change } => {
      const c = row.change;
      if (isFile(c)) return false;
      const of = c.kind === "taskSubmit" ? c.assignmentId : (c.kind === "submit" || isMarker(c)) && "activityId" in c ? c.activityId : null;
      const behind = !row.sent && of !== null && "enrolmentId" in c && files.has(`${c.enrolmentId}/${of}`);
      if (!behind && !stopped.has(c.id) && !(c.dependsOn && stopped.has(c.dependsOn))) return true;
      stopped.add(c.id);
      return false;
    });
  }

  /** An answer that reached the phone, kept with its cursor in one step. */
  take(r: SyncResponse, now: Moment): void {
    this.write(() => {
      for (const { id, result, error, attempt, revision } of r.results) {
        if (result === "wait" || error === "too_old") continue;
        const row = this.waiting().find((x) => x.change.id === id);
        if (!row) continue;
        if (result === "conflict") this.noteLost(row.change);
        if (result === "accepted" && row.change.kind === "rttTick") keptTick(this.db, row.change.item, row.change.itemId, row.change.done);
        if (result === "accepted" && row.change.kind === "rttPlace") keptPlace(this.db, row.change.lessonId, row.change.seconds);
        if (result === "accepted" && (row.change.kind === "task" || row.change.kind === "taskSubmit")) this.taskTaken(row.change, attempt!, revision);
        if (result === "refused") this.giveUp(row, error ?? "refused");
        else this.drop(row);
      }
      if (r.full) this.db.run("DELETE FROM records");
      for (const a of r.activities) this.put("activity", `${a.enrolmentId}/${a.id}`, a);
      for (const n of r.notes) this.put("note", n.id, n);
      for (const c of r.copies) this.put("copy", c.id, c);
      if (r.enrolments) {
        this.set("enrolments", r.enrolments);
        this.prune("activity", new Set(r.enrolments.flatMap((e) => (e.workbook?.modules ?? []).flatMap((m) => m.activities.map((a) => `${e.id}/${a}`)))));
      }
      if (r.noteIds) this.prune("note", new Set(r.noteIds));
      if (r.copyIds) this.prune("copy", new Set(r.copyIds));
      if (r.media) this.set("media", r.media);
      this.set("cursor", r.cursor);
      this.set("serverTime", r.serverTime);
      this.set("clock", contact(r.serverTime, r.offlineUntil, now));
      if (r.results.some((x) => x.error === "too_old")) this.compare();
      this.tidy();
    });
  }

  private giveUp(row: Queued, error: string): void {
    if (KEPT.has(row.change.kind) && !isMarker(row.change)) this.refuse(row, error);
    else this.drop(row);
    for (const next of this.waiting()) {
      if (next.change.dependsOn !== row.change.id) continue;
      if (isSubmit(next.change)) this.giveUp(next, "depends_failed");
      // What was to put the copy back was not taken: the copy stays.
      else if (next.change.kind === "copyResolve") this.drop(next);
      else this.update(next, { ...next.change, dependsOn: undefined });
    }
  }

  /**
   * The server no longer knows whether her changes were carried out long ago
   * (`too_old`). What it already has is dropped, a submission is asked of her
   * again, the rest is sent once more. An answer is only dropped when no
   * earlier change that stays writes the same question.
   */
  private compare(): void {
    const stays = new Set<string>();
    const gone = new Set<string>();
    for (const row of this.waiting()) {
      const c = row.change;
      if (isSubmit(c)) {
        this.refuse(row, "too_old");
        gone.add(c.id);
      } else if (c.kind === "answers") {
        const now: Record<string, Value> = this.activity({ enrolment: c.enrolmentId, activity: c.activityId })?.work?.answers ?? {};
        const written = Object.entries(c.answers).map(([q, v]) => ({ at: `${c.enrolmentId}/${c.activityId}/${q}`, there: emptyValue(v) || sameValue(now[q], v) }));
        if (written.every((w) => w.there && !stays.has(w.at))) {
          this.drop(row);
          gone.add(c.id);
        } else written.forEach((w) => stays.add(w.at));
      }
    }
    for (const row of this.waiting()) if (row.change.dependsOn && gone.has(row.change.dependsOn)) this.update(row, { ...row.change, dependsOn: undefined });
  }

  // ── the material ─────────────────────────────────────────────────────────

  // Kept by version and hash: two versions with the same content have the same hash, and one version is given
  // differently to an enrolment that has ended.
  private contents = () => this.db.all<{ hash: string; version_id: string; json: string }>("SELECT hash, version_id, json FROM content_versions");

  /** Kept only as the last sync named it; otherwise the next sync brings the new one and it is fetched again. */
  putContent(v: VersionResponse): void {
    this.write(() => {
      if (!this.activities().some((a) => a.version?.id === v.id && a.version.hash === v.hash)) return;
      this.db.run(
        "INSERT INTO content_versions (version_id, hash, json) VALUES (?, ?, ?) ON CONFLICT(version_id, hash) DO UPDATE SET json = excluded.json",
        v.id,
        v.hash,
        JSON.stringify(forKeeping(v, this.media())),
      );
      this.tidy();
    });
  }

  /** The activity as it is kept for her screen, or null while it is not on the phone. */
  content(p: Place): VersionResponse | null {
    const version = this.versionFor(p);
    if (!version) return null;
    const { hash } = this.activity(p)!.version!;
    // Only this one is read: a list of activities asks for each.
    const rows = this.db.all<{ hash: string; json: string }>("SELECT hash, json FROM content_versions WHERE version_id = ?", version);
    const row = rows.find((r) => r.hash === hash) ?? rows[0];
    return row ? (JSON.parse(row.json) as VersionResponse) : null;
  }

  missingContent(): { versionId: string; enrolmentId: string }[] {
    const have = new Set(this.contents().map((r) => `${r.version_id}/${r.hash}`));
    return this.activities().flatMap((a) => (a.version && !have.has(`${a.version.id}/${a.version.hash}`) ? [{ versionId: a.version.id, enrolmentId: a.enrolmentId }] : []));
  }

  /** Remove what nothing refers to, and take out of the rest what may no longer be kept. */
  private tidy(): void {
    const activities = this.activities();
    const written = new Set(this.rows().flatMap((r) => ("versionId" in r.change ? [r.change.versionId] : [])));
    const rows = this.contents();
    const media = this.media();
    for (const row of rows) {
      const mine = activities.filter((a) => a.version?.id === row.version_id);
      const keep =
        mine.some((a) => a.version!.hash === row.hash) ||
        (mine.length === 0
          ? written.has(row.version_id) // an older version that work of hers was written on
          : // A newer state is named and not fetched yet: the old copy serves, unless only her own work is left to her.
            mine.every((a) => a.mode !== "own") && !rows.some((o) => o.version_id === row.version_id && mine.some((a) => a.version!.hash === o.hash)));
      if (!keep) this.db.run("DELETE FROM content_versions WHERE version_id = ? AND hash = ?", row.version_id, row.hash);
      else {
        const json = JSON.stringify(forKeeping(JSON.parse(row.json) as VersionResponse, media));
        if (json !== row.json) this.db.run("UPDATE content_versions SET json = ? WHERE version_id = ? AND hash = ?", json, row.version_id, row.hash);
      }
    }
  }

  /** The title of each medium and of the activity that has it, from what is kept. */
  mediaTitles(): Map<string, { title: string; activity: ActivityRecord["title"] }> {
    const activities = this.activities();
    return new Map(
      this.contents().flatMap((row) => {
        const of = activities.find((a) => a.version?.id === row.version_id);
        return of ? (JSON.parse(row.json) as VersionResponse).media.map((m) => [m.id, { title: m.title, activity: of.title }] as const) : [];
      }),
    );
  }

  // ── downloaded files ─────────────────────────────────────────────────────

  files(): MediaFile[] {
    return this.db
      .all<{ media_id: string; bytes: number; sha256: string; done: number; paused: number; error: string | null }>("SELECT * FROM media_files ORDER BY rowid" /* the order she asked for them */)
      .map((r) => ({ mediaId: r.media_id, bytes: r.bytes, sha256: r.sha256, done: r.done === 1, paused: r.paused === 1, error: r.error }));
  }
  file = (mediaId: string) => this.files().find((f) => f.mediaId === mediaId);
  putFile(f: MediaFile): void {
    this.write(() =>
      this.db.run(
        `INSERT INTO media_files (media_id, bytes, sha256, done, paused, error) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(media_id) DO UPDATE SET bytes = excluded.bytes, sha256 = excluded.sha256, done = excluded.done, paused = excluded.paused, error = excluded.error`,
        f.mediaId,
        f.bytes,
        f.sha256,
        f.done ? 1 : 0,
        f.paused ? 1 : 0,
        f.error,
      ),
    );
  }
  dropFile(mediaId: string): void {
    this.write(() => this.db.run("DELETE FROM media_files WHERE media_id = ?", mediaId));
  }
}

/** `top` over `under`: of a video and of a practice item the later one stands. */
function over(under: Resume, top: Resume): Resume {
  const out = { ...under, ...top };
  if (under.video || top.video) out.video = { ...under.video, ...top.video };
  if (under.practice || top.practice) {
    out.practice = { ...under.practice };
    for (const [block, picks] of Object.entries(top.practice ?? {})) out.practice[block] = { ...out.practice[block], ...picks };
  }
  return out;
}
