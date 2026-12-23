// RTT on the phone (plan F16, R1 to R3; api-contracts/app/rtt.ts): reading only.
// Kept in the account's encrypted database as `meta` rows named "rtt:...": the
// list of subjects, and the subjects and lessons she has opened. None of it is
// her writing. Only an answer of the server takes something away.

import type { RttHomeResponse, RttLessonResponse, RttSubjectResponse } from "@gml/shared/api-contracts/app/rtt";
import type { RttMedia } from "@gml/shared/api-contracts/app/rtt-media";
import { errorOf, type Api, type Blocked } from "./api";
import { transaction, type Sql } from "./sql";

/** What a lesson says. Its place, previous and next, and the tick come from the subject, which changes without it. */
export type KeptLesson = Pick<RttLessonResponse, "subjectId" | "hash" | "body" | "video">;
/** done: as the server has it now. gone: not hers. offline, later: what is kept stands. */
export type Fetched = "done" | "gone" | "offline" | "later" | Blocked;

/** As much of the contracts as tells an answer of ours from anything else. */
const isHome = (b: unknown): b is RttHomeResponse => Array.isArray((b as RttHomeResponse | null)?.subjects);
const isSubject = (b: unknown): b is RttSubjectResponse => {
  const s = b as RttSubjectResponse | null;
  return Boolean(s && typeof s.id === "string" && Array.isArray(s.modules) && s.modules.every((m) => Array.isArray(m.lessons)) && [s.readings, s.assessments, s.scorm, s.sessions].every(Array.isArray));
};
const isLesson = (b: unknown): b is RttLessonResponse => {
  const l = b as RttLessonResponse | null;
  return Boolean(l && typeof l.id === "string" && typeof l.subjectId === "string" && typeof l.hash === "string" && (l.body === null || typeof l.body === "string"));
};

const listed = (s: RttSubjectResponse | null) => s?.modules.flatMap((module) => module.lessons.map((lesson) => ({ module, lesson }))) ?? [];

/** The server took her tick: the subjects kept here say so at once, until they are fetched again. */
export function keptTick(db: Sql, item: "lesson" | "reading", itemId: string, done: boolean): void {
  for (const { k, v } of db.all<{ k: string; v: string }>("SELECT k, v FROM meta WHERE k LIKE ?", "rtt:subject:%")) {
    const subject = JSON.parse(v) as RttSubjectResponse;
    const found = (item === "lesson" ? listed(subject).map((x) => x.lesson) : subject.readings).find((x) => x.id === itemId);
    if (!found || found.done === done) continue;
    found.done = done;
    db.run("UPDATE meta SET v = ? WHERE k = ?", JSON.stringify(subject), k);
  }
}

/** The server took her place in a lesson video: the kept list says so at once, until it is fetched again. */
export function keptPlace(db: Sql, lessonId: string, seconds: number): void {
  const row = db.all<{ v: string }>("SELECT v FROM meta WHERE k = ?", "rtt:media")[0];
  if (!row) return;
  const items = JSON.parse(row.v) as RttMedia[];
  for (const m of items) if (m.itemId === lessonId && seconds > (m.seconds ?? 0)) m.seconds = seconds;
  db.run("UPDATE meta SET v = ? WHERE k = ?", JSON.stringify(items), "rtt:media");
}

/**
 * "Continue" comes from the server. When the lesson it names has been ticked on this phone since, the next one in the
 * subject held here that is not; with none left, the subject. `ticks`: what is not yet at the server.
 */
export function goOn(next: RttHomeResponse["next"], subject: RttSubjectResponse | null, ticks: ReadonlyMap<string, boolean>): RttHomeResponse["next"] {
  if (!next || next === "done" || next.kind !== "lesson" || subject?.id !== next.subjectId) return next;
  const all = listed(subject).map((x) => x.lesson);
  const done = (l: (typeof all)[number]) => ticks.get(l.id) ?? l.done;
  const i = all.findIndex((l) => l.id === next.ref);
  if (i < 0 || !done(all[i]!)) return next;
  const after = [...all.slice(i + 1), ...all.slice(0, i)].find((l) => !done(l));
  return after ? { ...next, ref: after.id, title: after.title } : { ...next, ref: null, title: subject.name };
}

export class Rtt {
  private stopped = false;

  constructor(
    private db: Sql,
    private api: Pick<Api, "call">,
  ) {}

  /** She left this phone: what is still on its way is thrown away. */
  stop(): void {
    this.stopped = true;
  }

  private read<T>(name: string): T | null {
    const row = this.db.all<{ v: string }>("SELECT v FROM meta WHERE k = ?", `rtt:${name}`)[0];
    return row ? (JSON.parse(row.v) as T) : null;
  }
  private write(name: string, value: unknown): void {
    this.db.run("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", `rtt:${name}`, JSON.stringify(value));
  }
  private drop(name: string): void {
    this.db.run("DELETE FROM meta WHERE k = ?", `rtt:${name}`);
  }
  /** The ids of what is kept of one sort. */
  private ids(sort: "subject" | "lesson"): string[] {
    return this.db.all<{ k: string }>("SELECT k FROM meta WHERE k LIKE ?", `rtt:${sort}:%`).map((r) => r.k.slice(`rtt:${sort}:`.length));
  }
  /** A subject's lessons that are not among `keep`. */
  private dropLessons(subjectId: string, keep: ReadonlySet<string> = new Set()): void {
    for (const id of this.ids("lesson")) if (!keep.has(id) && this.read<KeptLesson>(`lesson:${id}`)!.subjectId === subjectId) this.drop(`lesson:${id}`);
  }

  home = () => this.read<RttHomeResponse>("home");
  subject = (id: string) => this.read<RttSubjectResponse>(`subject:${id}`);
  onPhone = (lessonId: string) => this.read(`lesson:${lessonId}`) !== null;

  /** One lesson as her screen shows it, or null while its subject is not on the phone or no longer lists it. `kept`: null while its text is not. */
  lesson(subjectId: string, lessonId: string) {
    const subject = this.subject(subjectId);
    const all = listed(subject);
    const i = all.findIndex((x) => x.lesson.id === lessonId);
    if (i < 0) return null;
    const { module, lesson } = all[i]!;
    return {
      subjectName: subject!.name,
      moduleSequence: module.sequence,
      moduleTitle: module.title,
      title: lesson.title,
      position: i + 1,
      total: all.length,
      previousId: all[i - 1]?.lesson.id ?? null,
      nextId: all[i + 1]?.lesson.id ?? null,
      done: lesson.done,
      kept: this.read<KeptLesson>(`lesson:${lessonId}`),
    };
  }

  private async get<T>(path: string, is: (body: unknown) => body is T): Promise<{ body: T } | { out: Exclude<Fetched, "done">; forbidden?: boolean }> {
    const r = await this.api.call("GET", path);
    if (this.stopped) return { out: "later" };
    if (r.auth) return { out: r.auth };
    if (r.status === 200 && is(r.body)) return { body: r.body };
    if (r.status === 0) return { out: "offline" };
    const forbidden = r.status === 403 && errorOf(r.body) === "forbidden";
    return { out: forbidden || r.status === 404 ? "gone" : "later", forbidden };
  }

  /** The list, at each contact: a subject that is not in it leaves the phone (F14 row 11). */
  async refresh(): Promise<Fetched> {
    const r = await this.get("rtt", isHome);
    // "forbidden": this login has no RTT. A 404 here is the app's routes switched off, and nothing goes.
    if ("out" in r && !r.forbidden) return r.out === "gone" ? "later" : r.out;
    transaction(this.db, () => {
      const shown = new Set("body" in r ? r.body.subjects.map((s) => s.id) : []);
      for (const id of this.ids("subject")) {
        if (shown.has(id)) continue;
        this.drop(`subject:${id}`);
        this.dropLessons(id);
      }
      if ("body" in r) this.write("home", r.body);
      else this.drop("home");
    });
    return "done";
  }

  async openSubject(id: string): Promise<Fetched> {
    const r = await this.get(`rtt/subjects/${id}`, isSubject);
    if ("out" in r) {
      // The list decides what leaves the phone.
      if (r.out === "gone") await this.refresh();
      return r.out;
    }
    if (r.body.id !== id) return "later";
    transaction(this.db, () => {
      this.write(`subject:${id}`, r.body);
      this.dropLessons(id, new Set(listed(r.body).map((x) => x.lesson.id)));
    });
    return "done";
  }

  /** The subject first: it says whether the lesson she holds is still the lesson. */
  async openLesson(subjectId: string, lessonId: string): Promise<Fetched> {
    const subject = await this.openSubject(subjectId);
    if (subject !== "done") return subject;
    const now = listed(this.subject(subjectId)).find((x) => x.lesson.id === lessonId);
    if (!now) return "gone";
    if (this.read<KeptLesson>(`lesson:${lessonId}`)?.hash === now.lesson.hash) return "done";
    const r = await this.get(`rtt/lessons/${lessonId}`, isLesson);
    if ("out" in r) return r.out;
    const { id, hash, body, video } = r.body;
    if (id !== lessonId || r.body.subjectId !== subjectId) return "later";
    this.write(`lesson:${id}`, { subjectId, hash, body, video } satisfies KeptLesson);
    return "done";
  }
}

export type Programme = "ascend" | "rtt";
/** The switch is only for a person in both; `chosen`: what she last picked. */
export function programmeShown(enrolments: readonly { workbook: unknown }[], home: { subjects: readonly unknown[] } | null, chosen: Programme | undefined): { programme: Programme; both: boolean } {
  const ascend = enrolments.some((e) => e.workbook);
  const rtt = Boolean(home?.subjects.length);
  const both = ascend && rtt;
  return { programme: both ? (chosen ?? "ascend") : rtt ? "rtt" : "ascend", both };
}

/** Where "Continue" goes. A reading, quiz or interactive module is on its subject's screen. */
export function continueTo(next: RttHomeResponse["next"]) {
  if (!next || next === "done") return null;
  return next.kind === "lesson" && next.ref
    ? { pathname: "/lesson/[subject]/[lesson]" as const, params: { subject: next.subjectId, lesson: next.ref } }
    : { pathname: "/subject/[subject]" as const, params: { subject: next.subjectId } };
}

/** The site of a web address she may open, or null: no other kind of address is handed to the phone. */
export const webHost = (url: string | null): string | null => (url ? (/^https?:\/\/([^\s/?#@\\]+)(?:[/?#]\S*)?$/i.exec(url)?.[1] ?? null) : null);
