// Puts the rules of src/core together with this phone, and tells the screens
// when something changed.

import { AppState } from "react-native";
import * as BackgroundTask from "expo-background-task";
import * as Crypto from "expo-crypto";
import * as TaskManager from "expo-task-manager";
import { Accounts, type Account } from "../core/account";
import { Downloads } from "../core/downloads";
import { Notify } from "../core/notify";
import type { Moment } from "../core/offline";
import { Runner } from "../core/runner";
import type { Spot } from "../core/store";
import { attach, detach, discard, type AttachError } from "../core/uploads";
import { serverUrl } from "../core/words";
import { LOCALES, translator, type Locale } from "../i18n";
import { leaveOutOfBackup } from "./backup";
import { local } from "./db";
import { filesOf, heldOf, pickEvidence } from "./files";
import { fetchRange, net, network, onWifi, watchNetwork } from "./network";
import { leave, noticesOf } from "./notify";
import { secrets } from "./secrets";

leaveOutOfBackup();
const run = Crypto.randomUUID();
export const moment = (): Moment => ({ wall: Date.now(), mono: performance.now(), run });

let version = 0;
let telling = false;
const listeners = new Set<() => void>();
/** Later, not now: a change may come while a screen is being drawn. */
export const emit = () => {
  if (telling) return;
  telling = true;
  setTimeout(() => {
    telling = false;
    version++;
    listeners.forEach((l) => l());
  }, 0);
};
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const snapshot = () => version;

/** null: this build has no usable server address, and nothing is sent anywhere. */
export const server = (() => {
  try {
    return serverUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__);
  } catch {
    return null;
  }
})();

export const accounts = new Accounts({ base: server ?? "", net, secrets, local, moment, newId: () => Crypto.randomUUID(), changed: emit, held: heldOf });

export type Open = { account: Account; runner: Runner; downloads: Downloads; notify: Notify };
const opened = new WeakMap<Account, Open>();

/** The person who is signed in, with what works for her. null also when her saved work cannot be opened. */
export function open(): Open | null {
  let account: Account | null = null;
  try {
    account = server ? accounts.current() : null;
  } catch {
    return null; // left as it is; signing in says so and offers to remove it
  }
  if (!account) return null;
  let o = opened.get(account);
  if (!o) {
    const { store, api, engine, user } = account;
    const downloads = new Downloads(store, api, filesOf(user.id), fetchRange, onWifi, emit);
    const notify = new Notify(store, api, noticesOf((key) => translator(locale())(key)));
    // Also when a photo could not go: what the messages brought is there, and what was taken away leaves.
    const ran = () => (downloads.reconcile(), void downloads.learn(), void notify.plan(), emit());
    const runner = new Runner(engine, store, () => network.online, ran, () => {
      void downloads.resume();
      void account.rtt.refresh().then(emit);
      // The last copy of sessions and record, a few times a day; the screens that show them fetch at once.
      void account.ascend.refresh(6 * 3_600_000).then(emit);
    });
    const off = store.subscribe(() => {
      if (store.waiting().some((r) => !r.sent)) runner.edited();
      emit();
    });
    account.onClose(() => {
      off();
      runner.stop();
      downloads.stop();
    });
    opened.set(account, (o = { account, runner, downloads, notify }));
    void runner.now();
    void notify.tell();
  }
  return o;
}

/** The picker, then the file with her answers (core/uploads.ts). null: added, or she chose nothing. */
export async function addFile(o: Open, place: Spot): Promise<AttachError | null> {
  try {
    const picked = await pickEvidence();
    if (!picked) return null;
    if (picked === "too_large") return picked;
    const r = attach(o.account.store, o.account.held!, () => Crypto.randomUUID(), place, picked);
    if (!r.ok) return r.error;
    void o.runner.now();
    return null;
  } catch {
    return "storage";
  }
}
export function removeFile(o: Open, place: Spot, fileId: string): void {
  detach(o.account.store, o.account.held!, place, fileId);
  void o.runner.now();
}
export const discardChange = (o: Open, changeId: string) => discard(o.account.store, o.account.held!, changeId);

export const locale = (): Locale => {
  const chosen = secrets.get("locale") as Locale | null;
  return chosen && LOCALES.includes(chosen) ? chosen : "en";
};
export const setLocale = (l: Locale) => {
  secrets.set("locale", l);
  emit();
};

// While the app is away the system may wake it for this, when it likes. Nothing
// depends on it: everything is sent and fetched when the app is open.
const TASK = "gml-sync";
TaskManager.defineTask(TASK, async () => {
  const out = await open()?.runner.now();
  return out === undefined || out === "done" ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed;
});
const inBackground = (on: boolean) =>
  void (on ? BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 }) : BackgroundTask.unregisterTaskAsync(TASK)).catch(() => {});

export async function signIn(email: string, password: string) {
  const r = await accounts.signIn(email, password);
  if (r.ok) {
    emit(); // the screens of whoever was here go now, not after the first sync
    await leave();
    await open()?.runner.now();
    inBackground(true);
  }
  emit();
  return r;
}

export async function signOut(remove: boolean) {
  await accounts.signOut(remove);
  await leave();
  inBackground(false);
  emit();
}

const now = () => void open()?.runner.now();
watchNetwork(now, emit);
AppState.addEventListener("change", (state) => {
  if (state === "active") now();
  if (state === "background") void open()?.notify.plan();
});
