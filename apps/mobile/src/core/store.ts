// What one account keeps on the phone, and every rule about it (plan F6 to F8;
// the rules for the phone's side are in the head of
// packages/shared/src/api-contracts/app/sync.ts).
//
//   records   what the server said: activities with her work, notes, saved copies
//   outbox    what she did and the server has not decided, and what it refused
//   content_versions, media_files   the material, only what may be kept
//
// An edit and its queue entry are one transaction. A change that has been in a
// message is never edited. Text is only let go when the server has it, or she
// takes it back herself.

import type { Change, SyncRequest, SyncResponse } from "@gml/shared/api-contracts/app/sync";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { contact, tick, type Clock, type Moment } from "./offline";
import { transaction, type Sql } from "./sql";

export type ActivityRecord = SyncResponse["activities"][number];
export type Note = SyncResponse["notes"][number];
export type Copy = SyncResponse["copies"][number];
export type MediaInfo = NonNullable<SyncResponse["media"]>[number];
export type Enrolment = NonNullable<SyncResponse["enrolments"]>[number];
export type Value = string | string[];
/** One of her enrolments and an activity of it. */
export type Place = { enrolment: string; activity: string };
/** `practice`: her picks, by block and item. Her own, never scored, and not an answer. */
export type Resume = { part?: string; video?: Record<string, number>; practice?: Record<string, Record<string, string>> };
export type Queued = { seq: number; change: Change; title: ActivityRecord["title"] | null; sent: boolean; refused: string | null };
export type MediaFile = { mediaId: string; bytes: number; sha256: string; done: boolean; paused: boolean; error: string | null };

type Of<K extends Change["kind"]> = Extract<Change, { kind: K }>;
export type NoteShown = { id: string; body: string; revision: number; last?: Queued };

export const MAX_CHANGES = 50;
/** Of the server's 1 MB, leaving room for the cursor. */
export const MAX_MESSAGE_BYTES = 900_000;
/** A refusal of these is kept and shown to her; a position or a settled copy is not her writing. */
const KEPT = new Set<Change["kind"]>(["answers", "note", "noteDelete", "finish", "submit"]);

export const emptyValue = (v: Value | undefined) => v === undefined || v.length === 0;
const inOrder = (v: Value) => JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
export const sameValue = (a: Value | undefined, b: Value | undefined) => (emptyValue(a) ? emptyValue(b) : !emptyValue(b) && inOrder(a!) === inOrder(b!));
/** What the server can store: no NUL, no half of a surrogate pair. */
const storable = (s: string) => s.replace(/[\u0000\ud800-\udfff]/gu, "");
const at = (c: Change, p: Place) => c.enrolmentId === p.enrolment && "activityId" in c && c.activityId === p.activity;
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
    let out: T;
    try {
      out = transaction(this.db, work);
    } finally {
      this.writing = false;
    }
    for (const listener of this.listeners) listener();
    return out;
  }

  // ── small things ─────────────────────────────────────────────────────────

  setting<T>(name: string): T | undefined {
    const row = this.db.all<{ v: string }>("SELECT v FROM meta WHERE k = ?", name)[0];
    return row && (JSON.parse(row.v) as T);
  }
  set(name: string, value: unknown): void {
    this.db.run("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", name, JSON.stringify(value));
  }
  /** Made once for this person on this phone. */
  deviceId(): string {
    let id = this.setting<string>("deviceId");
    if (!id) this.set("deviceId", (id = this.newId()));
    return id;
  }
  cursor = () => this.setting<string>("cursor") ?? null;
  enrolments = () => this.setting<Enrolment[]>("enrolments") ?? [];
  media = () => this.setting<MediaInfo[]>("media") ?? [];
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

  // ── the queue ────────────────────────────────────────────────────────────

  private rows(where = ""): Queued[] {
    return this.db
      .all<{ seq: number; change: string; about: string; sent: number; refused: string | null }>(`SELECT seq, change, about, sent, refused FROM outbox ${where} ORDER BY seq`)
      .map((r) => ({ seq: r.seq, change: JSON.parse(r.change) as Change, title: JSON.parse(r.about) as Queued["title"], sent: r.sent === 1, refused: r.refused }));
  }
  /** Not yet decided, in the order she made them. */
  waiting = () => this.rows("WHERE refused IS NULL");
  /** Refused: the server has not kept these, so the phone does. */
  kept = () => this.rows("WHERE refused IS NOT NULL");
  /** How many things she did that have not reached GML. A place in a video is not one. */
  unsent = () => this.rows().filter((r) => KEPT.has(r.change.kind) || r.change.kind === "parts").length;

  private add<C extends Change>(change: C, p: Place | null): C {
    const title = p ? (this.activity(p)?.title ?? null) : null;
    this.db.run("INSERT INTO outbox (id, change, about) VALUES (?, ?, ?)", change.id, JSON.stringify(change), JSON.stringify(title));
    return change;
  }
  private update<C extends Change>(row: Queued, change: C): C {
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
  shownNote(p: Place, blockId: string): NoteShown | null {
    const held = this.notes().find((n) => n.enrolmentId === p.enrolment && n.activityId === p.activity && n.blockId === blockId);
    let now: NoteShown | null = held ? { id: held.id, body: held.body, revision: held.revision } : null;
    for (const row of this.waiting()) {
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
    return first && "versionId" in first ? first.versionId : a.version.id;
  }
  private on = (p: Place) => ({ id: this.newId(), enrolmentId: p.enrolment, activityId: p.activity, versionId: this.versionFor(p)! });

  // ── what she does ────────────────────────────────────────────────────────
  // The screens allow these only on work that is open; the server decides.

  /** Returns the change that now holds the text, or null when nothing changed. */
  type(p: Place, question: string, value: Value): Change | null {
    return this.write(() => {
      const version = this.versionFor(p);
      const next = typeof value === "string" ? storable(value) : value;
      const was = this.shown(p, question);
      if (!version || sameValue(was, next)) return null;
      // Sending was asked for text that is no longer on the screen: she submits again.
      const submit = this.last("submit", p);
      if (submit && !submit.sent) this.drop(submit);
      const row = this.last("answers", p);
      if (row && !row.sent && row.change.versionId === version && Object.keys(row.change.answers).join() === question && !this.dependedOn(row.change.id)) {
        return this.update(row, { ...row.change, answers: { [question]: next } });
      }
      return this.add({ ...this.on(p), kind: "answers", answers: { [question]: next }, base: was === undefined ? {} : { [question]: was }, dependsOn: row?.change.id }, p);
    });
  }

  note(p: Place, blockId: string, body: string): Change | null {
    return this.write(() => {
      const next = storable(body);
      const was = this.shownNote(p, blockId);
      if (!this.versionFor(p) || (was?.body ?? "") === next) return null;
      const row = was?.last as (Queued & { change: Of<"note"> }) | undefined;
      if (row && !row.sent && !this.dependedOn(row.change.id)) return this.update(row, { ...row.change, body: next });
      return this.add({ ...this.on(p), kind: "note", noteId: was?.id ?? this.newId(), blockId, body: next, base: was?.revision ?? 0, dependsOn: row?.change.id }, p);
    });
  }

  deleteNote(p: Place, blockId: string): void {
    this.write(() => {
      const was = this.shownNote(p, blockId);
      if (!was) return;
      const row = was.last as (Queued & { change: Of<"note"> }) | undefined;
      // Written on this phone and never sent: there is nothing to delete anywhere else.
      if (row && !row.sent && row.change.base === 0 && !row.change.dependsOn && !this.dependedOn(row.change.id)) return this.drop(row);
      this.add({ id: this.newId(), enrolmentId: p.enrolment, kind: "noteDelete", noteId: was.id, base: was.revision, dependsOn: row?.change.id }, p);
    });
  }

  tick(p: Place, ...ids: string[]): void {
    this.write(() => {
      const had = this.done(p);
      const fresh = ids.filter((x) => !had.includes(x));
      if (!this.versionFor(p) || !fresh.length) return;
      const row = this.last("parts", p);
      if (row && !row.sent) this.update(row, { ...row.change, parts: [...row.change.parts, ...fresh] });
      else this.add({ ...this.on(p), kind: "parts", parts: fresh }, p);
    });
  }

  /** Where she is. The first one for an activity is how Start is told. */
  position(p: Place, resume: Resume): void {
    this.write(() => {
      if (!this.versionFor(p)) return;
      const started = this.activity(p)?.work?.startedAt || this.waiting().some((r) => at(r.change, p));
      const now = this.resume(p);
      if (started && JSON.stringify(over(now, resume)) === JSON.stringify(now)) return;
      const row = this.last("resume", p);
      if (row && !row.sent) this.update(row, { ...row.change, resume: over(row.change.resume, resume) });
      else this.add({ ...this.on(p), kind: "resume", resume }, p);
    });
  }

  finish(p: Place): void {
    this.write(() => {
      if (!this.versionFor(p) || this.last("finish", p)) return;
      for (const r of this.kept()) if (r.change.kind === "finish" && at(r.change, p)) this.drop(r);
      this.add({ ...this.on(p), kind: "finish" }, p);
    });
  }

  /** `answers`, `files`: her answers and the ids of her files as the check page showed them. The server sends nothing else. */
  submit(p: Place, answers: Record<string, Value>, files: string[] = []): Change | null {
    return this.write(() => {
      if (!this.versionFor(p) || this.submitState(p)) return null;
      for (const r of this.kept()) if (r.change.kind === "submit" && at(r.change, p)) this.drop(r);
      const dependsOn = this.last("answers", p)?.change.id;
      const work = this.activity(p)!.work;
      const shown = Object.fromEntries(Object.entries(answers).filter(([, v]) => !emptyValue(v)));
      return this.add(
        { ...this.on(p), kind: "submit", answers: shown, files, ...(dependsOn ? { dependsOn } : { base: { attempt: work?.attempt ?? 0, revision: work?.revision ?? 0 } }) },
        p,
      );
    });
  }

  /** `used`: the change that put the copy's words back into her work; it is settled only if that one is taken. */
  settle(copy: Pick<Copy, "id" | "enrolmentId">, erase = false, used?: string): void {
    this.write(() => void this.add({ id: this.newId(), enrolmentId: copy.enrolmentId, kind: "copyResolve", copyId: copy.id, erase, dependsOn: used }, null));
  }

  /** Put an earlier copy back: instead of what is there, or after it. */
  useCopy(copy: Copy, how: "instead" | "both"): void {
    this.write(() => {
      const p = { enrolment: copy.enrolmentId, activity: copy.activityId };
      const joined = (now: unknown, old: string) => (how === "both" && typeof now === "string" && now ? `${now}\n\n${old}` : old);
      let used: string | undefined;
      if (copy.kind === "note" && copy.blockId) used = this.note(p, copy.blockId, joined(this.shownNote(p, copy.blockId)?.body, String(copy.payload.body ?? "")))?.id;
      else
        for (const [question, v] of Object.entries(copy.payload as Record<string, Value>)) {
          used = this.type(p, question, typeof v === "string" ? joined(this.shown(p, question), v) : v)?.id ?? used;
        }
      this.settle(copy, false, used);
    });
  }

  /** She has seen a refused change and no longer wants it kept. */
  dismiss(changeId: string): void {
    this.write(() => this.db.run("DELETE FROM outbox WHERE id = ? AND refused IS NOT NULL", changeId));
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

  /** What is waiting and is not held back, nor rests on one that is. */
  free(held: ReadonlySet<string>): Queued[] {
    const stopped = new Set(held);
    return this.waiting().filter(({ change: c }) => {
      if (!stopped.has(c.id) && !(c.dependsOn && stopped.has(c.dependsOn))) return true;
      stopped.add(c.id);
      return false;
    });
  }

  /** An answer that reached the phone, kept with its cursor in one step. */
  take(r: SyncResponse, now: Moment): void {
    this.write(() => {
      for (const { id, result, error } of r.results) {
        if (result === "wait" || error === "too_old") continue;
        const row = this.waiting().find((x) => x.change.id === id);
        if (!row) continue;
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
    if (KEPT.has(row.change.kind)) this.refuse(row, error);
    else this.drop(row);
    for (const next of this.waiting()) {
      if (next.change.dependsOn !== row.change.id) continue;
      if (next.change.kind === "submit") this.giveUp(next, "depends_failed");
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
      if (c.kind === "submit") {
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
