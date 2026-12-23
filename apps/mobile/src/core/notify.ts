// Notifications on this phone (plan F12). Nothing is asked and nothing is sent
// before she switches them on. Two things then happen: the phone reminds her by
// itself that work waits, and GML is told where to reach her, if this build can
// be reached at all. A notification never says what the work is.

import { quietUntil } from "@gml/shared/api-contracts/app/devices";
import type { Api } from "./api";
import type { Store } from "./store";

export const REMIND_AFTER_MS = 3 * 24 * 3_600_000;

/** What the phone's system does. */
export type Notices = {
  /** `ask`: the system may put its question to her. */
  allowed(ask: boolean): Promise<boolean>;
  /** Where GML's notifications reach this phone. null: this build has no project to ask, and nobody is asked. */
  token: (() => Promise<string>) | null;
  /** The one reminder of this phone; the last call counts. null: none, and what is on the screen goes too. */
  remind(at: Date | null): Promise<void>;
  platform: "android" | "ios";
  appVersion: string;
};

/**
 * When the phone says that work waits to be sent: three days after it began to
 * wait, and every three days as long as it does. null: nothing waits.
 */
export function remindAt(store: Store, now: Date): Date | null {
  if (!store.unsent()) {
    if (store.setting("waitingSince")) store.set("waitingSince", null);
    return null;
  }
  let since = store.setting<number | null>("waitingSince");
  // A start in the future: the phone's clock was turned back.
  if (!since || since > now.getTime()) store.set("waitingSince", (since = now.getTime()));
  const times = Math.floor((now.getTime() - since) / REMIND_AFTER_MS) + 1;
  const at = new Date(since + times * REMIND_AFTER_MS);
  return quietUntil(at) ?? at;
}

export class Notify {
  constructor(
    private store: Store,
    private api: Api,
    private phone: Notices,
  ) {}

  /** false: this build only reminds her of work that waits here. */
  get reachable(): boolean {
    return this.phone.token !== null;
  }
  get on(): boolean {
    return this.store.setting<boolean>("notify") === true;
  }

  /** Switched on, but the phone's own settings do not allow it (any more). */
  async forbidden(): Promise<boolean> {
    return this.on && !(await this.phone.allowed(false));
  }

  /** false: the phone's own settings do not allow it. */
  async switchOn(now = new Date()): Promise<boolean> {
    if (!(await this.phone.allowed(true))) return false;
    this.store.set("notify", true);
    await this.plan(now);
    await this.tell();
    return true;
  }

  /** The phone is quiet at once; GML hears of it now or at the next start. */
  async switchOff(): Promise<void> {
    this.store.set("notify", false);
    await this.phone.remind(null);
    await this.tell();
  }

  /** Puts the phone's own reminder where it belongs now: before the app goes to sleep, and after each exchange. */
  async plan(now = new Date()): Promise<void> {
    if (this.on) await this.phone.remind(remindAt(this.store, now));
  }

  /**
   * Tells GML where this phone is, or that it is to be left alone. At every start of the app: the system may have
   * given it a new address, and she may have forbidden notifications in the phone's settings.
   */
  async tell(): Promise<void> {
    const { token, platform, appVersion } = this.phone;
    if (!token) return;
    const deviceId = this.store.deviceId();
    try {
      if (this.on && (await this.phone.allowed(false))) {
        const pushToken = await token();
        if (this.on && (await this.api.call("POST", "devices", { deviceId, platform, appVersion, pushToken })).status === 204) this.store.set("told", true);
      } else if (this.store.setting("told")) {
        if ((await this.api.call("DELETE", "devices", { deviceId })).status === 204) this.store.set("told", false);
      }
    } catch {
      // No network, the service does not answer, or she has left in the meantime: again at the next start.
    }
  }
}
