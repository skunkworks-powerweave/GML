// The ASCEND screens on the phone (plan F4, F5, E6). Two kinds:
//   kept          sessions, My record, her assessments and notifications: the last copy, as `meta`
//                 rows "asc:..." of the account's encrypted database;
//   online only   consent, questionnaire, reviews, progress: `online` is given no
//                 database, so nothing of them can be written.

import type { NotificationsResponse } from "@gml/shared/api-contracts/app/ascend";
import type { BootstrapResponse } from "@gml/shared/api-contracts/app/bootstrap";
import { errorOf, type Api } from "./api";
import type { Fetched } from "./rtt";
import type { Sql } from "./sql";

/** `gone`: not hers, or not there. `later`: refused or no answer today; `error` is the server's code. */
export type Got<T> = { body: T } | { out: Exclude<Fetched, "done">; error?: string };

/** One request. `field`: what an answer of ours has, so that nothing else is taken for one. With `json` it is sent. */
export async function online<T>(api: Pick<Api, "call">, path: string, field: keyof T & string, json?: unknown): Promise<Got<T>> {
  const r = await api.call(json === undefined ? "GET" : "POST", path, json);
  if (r.auth) return { out: r.auth };
  if (r.status === 200 && r.body !== null && typeof r.body === "object" && field in r.body) return { body: r.body as T };
  if (r.status === 0) return { out: "offline" };
  const error = errorOf(r.body);
  return { out: r.status === 404 || error === "forbidden" ? "gone" : "later", error };
}

/** `assessments` is missing from a copy an earlier version of the app kept. */
export type Kept = Pick<BootstrapResponse, "sessions" | "record" | "reviewer"> & Partial<Pick<BootstrapResponse, "assessments">> & { participant: boolean; at: number };

export class Ascend {
  private stopped = false;

  constructor(
    private db: Sql,
    private api: Pick<Api, "call">,
  ) {}

  /** She left this phone: what is still on its way is thrown away. */
  stop(): void {
    this.stopped = true;
  }

  private raw = (name: string) => this.db.all<{ v: string }>("SELECT v FROM meta WHERE k = ?", `asc:${name}`)[0]?.v;
  private read_<T>(name: string): T | null {
    const v = this.raw(name);
    return v ? (JSON.parse(v) as T) : null;
  }
  private write(name: string, value: unknown): void {
    this.db.run("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", `asc:${name}`, JSON.stringify(value));
  }

  me = () => this.read_<Kept>("me");
  notices = () => this.read_<NotificationsResponse>("notices");

  private async keep<T>(path: string, field: keyof T & string, name: string, what: (body: T) => unknown): Promise<Fetched> {
    const r = await online<T>(this.api, path, field);
    if (this.stopped) return "later";
    if ("out" in r) return r.out;
    this.write(name, what(r.body));
    return "done";
  }

  /** Sessions, My record and assessments, from bootstrap. `maxAge`: a copy younger than this is left as it is. */
  async refresh(maxAge = 0): Promise<Fetched> {
    const kept = this.me();
    if (maxAge && kept && Date.now() - kept.at < maxAge) return "done";
    const tasks = this.raw("tasks");
    return this.keep<BootstrapResponse>("bootstrap", "record", "me", (b) => {
      // Her tasks are read and changed by the store (core/store.ts), under the same name. Where a change was
      // taken while this answer was on its way, what is kept is newer than what the answer says.
      if (this.raw("tasks") === tasks) this.write("tasks", b.myTasks ?? []);
      return { participant: b.participant !== null, reviewer: b.reviewer, sessions: b.sessions, record: b.record, assessments: b.assessments, at: Date.now() } satisfies Kept;
    });
  }

  refreshNotices(): Promise<Fetched> {
    return this.keep<NotificationsResponse>("notifications", "items", "notices", (b) => b);
  }

  /** Mark them read at the server (no ids: all), then fetch the list again. */
  async read(ids?: string[]): Promise<Fetched> {
    const r = await online<{ marked: number }>(this.api, "notifications/read", "marked", ids ? { ids } : {});
    return "out" in r ? r.out : this.refreshNotices();
  }
}
