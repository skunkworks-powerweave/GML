// Who is signed in on the phone (plan F10). Each person has her own encrypted
// database, key and folder; only the one signed in is ever opened, so another
// person sees nothing of her, not even that work of hers is waiting.
// Secure store names: current, user.<id>, rt.<id> (refresh token), key.<id>.

import type { SessionResponse } from "@gml/shared/api-contracts/app/session";
import { Api, errorOf, signIn, type Net } from "./api";
import { Ascend } from "./ascend";
import { Engine } from "./engine";
import type { Moment } from "./offline";
import { Rtt } from "./rtt";
import { migrate, type Sql } from "./sql";
import { Store } from "./store";
import { sweep, type Held } from "./uploads";

export type Secrets = { get(name: string): string | null; set(name: string, value: string): void; delete(name: string): void };
export type Local = {
  /** This person's database, opened with her key. */
  open(userId: string, key: string): Sql & { close(): void };
  /** Whether this phone has her database. */
  exists(userId: string): boolean;
  /** Her database and her folder of files. */
  destroy(userId: string): void;
  newKey(): string;
};
export type User = SessionResponse["user"];
export type Account = { user: User; store: Store; rtt: Rtt; ascend: Ascend; api: Api; engine: Engine; /** Her files that are still to be sent. */ held: Held | null; close(): void; /** Run when she leaves this phone. */ onClose(stop: () => void): void };
export type Deps = { base: string; net: Net; secrets: Secrets; local: Local; moment: () => Moment; newId: () => string; changed?: () => void; held?: (userId: string) => Held };

export type SignInResult = { ok: true } | { ok: false; error: string; retryAfterMs?: number; userId?: string };

export class Accounts {
  private opened: Account | null = null;

  constructor(private deps: Deps) {}

  /** The person signed in on this phone, or null. Throws when her saved work cannot be opened; it is left as it is. */
  current(): Account | null {
    if (this.opened) return this.opened;
    const id = this.deps.secrets.get("current");
    if (id && !this.deps.local.exists(id)) {
      // iOS keeps the secure store when an app is deleted: whoever installs it next is not her.
      for (const of of ["current", `rt.${id}`, `user.${id}`]) this.deps.secrets.delete(of);
      return null;
    }
    const user = id ? this.deps.secrets.get(`user.${id}`) : null;
    return user ? this.open(JSON.parse(user) as User, null) : null;
  }

  private open(user: User, access: string | null): Account {
    const { base, net, secrets, local, moment, newId, changed } = this.deps;
    let key = secrets.get(`key.${user.id}`);
    if (!key) secrets.set(`key.${user.id}`, (key = local.newKey()));
    const db = local.open(user.id, key);
    try {
      migrate(db);
    } catch (err) {
      db.close();
      throw err;
    }
    const store = new Store(db, newId);
    // A renewal that ends after she has left must not put a token back.
    let left = false;
    const tokens = { read: () => (left ? null : secrets.get(`rt.${user.id}`)), keep: (t: string) => void (left || secrets.set(`rt.${user.id}`, t)) };
    const api = new Api(base, net, tokens, access);
    const held = this.deps.held?.(user.id) ?? null;
    if (held) sweep(store, held);
    const engine = new Engine(store, api, moment, changed, held);
    const rtt = new Rtt(db, api);
    const ascend = new Ascend(db, api);
    const stops: (() => void)[] = [];
    this.opened = {
      user,
      store,
      api,
      engine,
      rtt,
      ascend,
      held,
      onClose: (stop) => void stops.push(stop),
      close: () => {
        left = true;
        engine.stop();
        rtt.stop();
        ascend.stop();
        stops.forEach((stop) => stop());
        db.close();
      },
    };
    return this.opened;
  }

  /** Whoever is open is locked on this phone: her session is forgotten, her work stays. */
  private leave(): void {
    if (!this.opened) return;
    const { id } = this.opened.user;
    this.opened.close();
    this.deps.secrets.delete(`rt.${id}`);
    this.opened = null;
  }

  async signIn(email: string, password: string): Promise<SignInResult> {
    const r = await signIn(this.deps.base, this.deps.net, email.trim(), password);
    if (!r.session) return { ok: false, error: r.status === 0 ? "offline" : (errorOf(r.body) ?? "unavailable"), retryAfterMs: (r.body as { retryAfterMs?: number } | null)?.retryAfterMs };
    const { user, accessToken, refreshToken } = r.session;
    const { secrets } = this.deps;
    this.leave();
    secrets.set(`rt.${user.id}`, refreshToken);
    secrets.set(`user.${user.id}`, JSON.stringify(user));
    secrets.set("current", user.id);
    try {
      this.open(user, accessToken);
    } catch {
      secrets.delete("current");
      secrets.delete(`rt.${user.id}`);
      return { ok: false, error: "storage", userId: user.id };
    }
    return { ok: true };
  }

  /**
   * `remove` deletes what is on the phone, unsent work with it; the screen has
   * asked twice. Without it her unsent work stays, locked. With nothing unsent
   * there is nothing to keep, and it is removed either way.
   */
  async signOut(remove: boolean): Promise<void> {
    const a = this.current();
    if (!a) return;
    a.engine.stop();
    // No more notifications here, and the session ends at the server. Without a network the phone signs out all the same.
    if ((await a.api.renew()).status === 200) {
      await a.api.call("DELETE", "devices", { deviceId: a.store.deviceId() });
      await a.api.call("DELETE", "session");
    }
    const nothingLeft = a.store.unsent() === 0;
    this.leave();
    this.deps.secrets.delete("current");
    if (remove || nothingLeft) this.forget(a.user.id);
  }

  /** Remove one person's saved work and key from this phone. */
  forget(userId: string): void {
    this.deps.local.destroy(userId);
    this.deps.secrets.delete(`key.${userId}`);
    this.deps.secrets.delete(`user.${userId}`);
  }
}
