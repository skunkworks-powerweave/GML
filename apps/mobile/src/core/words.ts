// What the screen says about her work (plan F9), and the server address of a build.
// "GML has not received it yet" stands until the server says it has.

import { isMarker, sameValue, type Copy, type Enrolment, type Place, type Queued, type Store, type TaskSpot, type Value } from "./store";

export type Status = "action" | "ready" | "sending" | "waiting" | "saved" | "received" | "synced";

export const isOf = (r: Queued, p: Place) => "activityId" in r.change && r.change.enrolmentId === p.enrolment && r.change.activityId === p.activity;

/** `blocked`: she has to sign in again, or change her password, before anything is sent. */
export function statusOf(store: Store, p: Place, now: { online: boolean; sending: boolean; blocked: boolean }): Status | null {
  if (store.kept().some((r) => isOf(r, p))) return "action";
  const waiting = store.waiting().filter((r) => isOf(r, p));
  if (waiting.length) {
    if (now.blocked) return "action";
    if (now.sending && waiting.some((r) => r.sent)) return "sending";
    if (waiting.some((r) => r.change.kind === "submit")) return "ready";
    return now.online ? "saved" : "waiting";
  }
  const work = store.activity(p)?.work;
  if (work?.submittedAt && work.status !== "draft" && work.status !== "changes_requested") return "received";
  return work?.startedAt || work?.revision ? "synced" : null;
}

/** The line of a task's screen (plan F9); null while nothing of hers is there. */
export function taskStatus(store: Store, p: TaskSpot, now: { online: boolean; sending: boolean; blocked: boolean }): Status | null {
  const shown = store.taskShown(p);
  if (!shown) return null;
  if (shown.refused.length) return "action";
  const waiting = store.waiting().filter((r) => "assignmentId" in r.change && r.change.enrolmentId === p.enrolment && r.change.assignmentId === p.task);
  if (waiting.length) {
    if (now.blocked) return "action";
    if (now.sending && waiting.some((r) => r.sent)) return "sending";
    if (shown.sending) return "ready";
    return now.online ? "saved" : "waiting";
  }
  return shown.task.latest ? "synced" : null;
}

const HANDED_IN = new Set(["submitted", "waiting", "done", "rejected"]);
/** The step after the last part, where she checks and submits (the website's name for it). */
export const CHECK = "check";

/** What the screen of one activity lets her do (the website's rules). The server decides everything again. */
export function may(store: Store, p: Place) {
  const record = store.activity(p);
  const queued = store.submitState(p);
  const writable = record?.mode === "work";
  // Start is a change of its own, also without a network.
  const notStarted = writable && record!.state === "not_started" && !store.waiting().some((r) => isOf(r, p));
  const open = writable && !notStarted && record!.state !== "closed";
  const editing = open && queued !== "sent" && (record!.state === "exempt" ? !record!.work?.submittedAt : !HANDED_IN.has(record!.state));
  return { queued, notStarted, editing, answering: editing && record!.donePolicy !== "confirm", noting: writable && !notStarted };
}

/**
 * What she wrote or did and GML has not taken, oldest refused first. `all`: also what is still waiting, for where it
 * cannot be read from the activity itself. A place in the text is not her writing.
 */
export function notReceived(store: Store, of: Place | null, all: boolean): Queued[] {
  return [...store.kept(), ...(all ? store.waiting() : [])].filter((r) => (!of || isOf(r, of)) && r.change.kind !== "resume" && r.change.kind !== "copyResolve" && !isMarker(r.change));
}

/** A refused submission whose answers all stand in the boxes of its own screen still: that screen does not repeat them. */
export function stillThere(store: Store, p: Place, { change }: Queued): boolean {
  const now = store.screen(p);
  return change.kind === "submit" && Object.entries(change.answers as Record<string, Value>).every(([question, v]) => sameValue(now[question], v));
}

/**
 * A saved copy beside what stands in her answer or note now (plan F8 case 5). `mine`: the copy is what this phone
 * wrote, so "the one from this phone" is the copy; else it is what stands there.
 */
export function besideCopy(store: Store, c: Copy): { mine: boolean; lines: { key: string; now: Value; other: Value }[] } {
  const p = { enrolment: c.enrolmentId, activity: c.activityId };
  const entries: [string, Value][] = c.kind === "note" ? [[c.blockId!, String(c.payload.body ?? "")]] : Object.entries(c.payload as Record<string, Value>);
  const lost = store.lost(p);
  return {
    mine: entries.every(([key, v]) => lost.some(([k, had]) => k === key && sameValue(had, v))),
    lines: entries.map(([key, other]) => ({ key, now: (c.kind === "note" ? store.shownNote(p, key)?.body : store.shown(p, key)) ?? "", other })),
  };
}

/**
 * Work sent back and nothing changed yet. The server begins her next attempt with a changed answer or with a file, so a
 * submission of the same answers alone would be refused. (The website has "Revise" for that.)
 */
export function changeFirst(store: Store, p: Place): boolean {
  const record = store.activity(p);
  if (record?.state !== "changes_requested" || store.attached(p).length) return false;
  const sent = record.work!.answers;
  const now = store.screen(p);
  return Object.keys({ ...sent, ...now }).every((question) => sameValue(sent[question], now[question]));
}

/**
 * Which of `steps` is on the screen. `chosen`: where Start, Next and Back took her. A refused submission opens the
 * check page again, with what is there now. Once it is sent there is no check step, and she stays at the end.
 */
export function stepOf(store: Store, p: Place, steps: readonly string[], chosen: string | null): number {
  const again = may(store, p).answering && store.kept().some((r) => r.change.kind === "submit" && isOf(r, p));
  const at = chosen ?? (again ? steps.at(-1) : store.resume(p).part);
  if (at === CHECK && !steps.includes(CHECK)) return steps.length - 1;
  return Math.max(0, steps.indexOf(at ?? ""));
}

type Module = NonNullable<Enrolment["workbook"]>["modules"][number];

/** Her modules with the media their activities name, each once, in the order she has them. A module without any is left out. */
export function moduleMedia(store: Store): { id: string; title: Module["title"]; reviewed: Module["reviewed"]; media: string[] }[] {
  const records = new Map(store.activities().map((a) => [`${a.enrolmentId}/${a.id}`, a]));
  return store.enrolments().flatMap((e) =>
    (e.workbook?.modules ?? []).flatMap((m) => {
      const media = [...new Set(m.activities.flatMap((a) => records.get(`${e.id}/${a}`)?.version?.media ?? []))];
      return media.length ? [{ id: `${e.id}/${m.id}`, title: m.title, reviewed: m.reviewed, media }] : [];
    }),
  );
}

/** What her downloads take, for each module that has one (plan F9). A file of two counts for the first. */
export function spaceByModule(store: Store): { id: string; title: Module["title"]; reviewed: Module["reviewed"]; bytes: number }[] {
  const modules = moduleMedia(store);
  const used = new Map<string, number>();
  for (const f of store.files()) {
    if (!f.done) continue;
    const unit = modules.find((m) => m.media.includes(f.mediaId));
    if (unit) used.set(unit.id, (used.get(unit.id) ?? 0) + f.bytes);
  }
  return modules.flatMap((m) => (used.has(m.id) ? [{ id: m.id, title: m.title, reviewed: m.reviewed, bytes: used.get(m.id)! }] : []));
}

/**
 * How much of an activity is on the phone: nothing yet, a part, or all of it (its words and every video, picture and PDF).
 * `has`: the file of a medium is here. A reading that may not be kept is never written down, so it is a part that is not.
 */
export function onPhone(store: Store, p: Place, has: (mediaId: string) => boolean): "none" | "part" | "all" {
  const content = store.content(p);
  if (!content) return "none";
  const lacks = content.definition.parts
    .flatMap((part) => part.blocks)
    .some((b) => {
      if (b.type !== "video" && b.type !== "image" && b.type !== "reading" && b.type !== "file") return false;
      const medium = content.media.find((m) => m.id === b.mediaId);
      if (!medium?.available) return false;
      return b.type === "reading" ? !medium.offlineAllowed : !has(medium.id);
    });
  return lacks ? "part" : "all";
}

/** Start: where she begins is what tells the server. */
export const start = (store: Store, p: Place, part: string) => store.position(p, { part });

/** "12 January, 4:10 pm", by the phone's time zone. `months`: the twelve names in her language. */
export function when(iso: string, months: readonly string[]): string {
  const d = new Date(iso);
  const hour = d.getHours();
  return `${d.getDate()} ${months[d.getMonth()]}, ${hour % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

/**
 * The address of the server is a setting of the build (EXPO_PUBLIC_API_URL). A
 * development build talks to this computer only: with a phone on USB, by
 * `adb reverse tcp:3000 tcp:3000`. A released one only over https.
 */
export function serverUrl(raw: string | undefined, dev: boolean): string {
  const url = (raw || (dev ? "http://localhost:3000" : "")).replace(/\/+$/, "");
  if ((dev ? /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d{1,5})?$/ : /^https:\/\/[^\s/?#@\\]+$/).test(url)) return url;
  throw new Error(dev ? "A development build talks to this computer only." : "This build has no https server address.");
}

/** What stands over every page of a PDF, as the website's viewer marks it: who reads it, and the day. */
export function stamp(user: { name: string | null; email: string | null }, now: Date, months: readonly string[]): string {
  return [user.name || user.email, `${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`, "OBS-CONFIDENTIAL"].filter(Boolean).join(" · ");
}
