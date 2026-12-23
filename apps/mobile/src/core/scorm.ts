// An interactive module (SCORM) from the phone (plan F16 R10; WP 7.5): with internet
// only. The server answers with an address that works once, for 60 seconds; the module
// runs in a browser window, and what it reports goes from that window to the server.
// Nothing of it is kept on the phone.

import type { ScormTicketResponse } from "@gml/shared/api-contracts/app/scorm";
import type { Key } from "../i18n";
import type { Api, Reply } from "./api";

export type Windows = {
  /** The browser window inside the app. iOS answers when she closes it; Android at once, with "opened". */
  inApp(url: string): Promise<{ type: string }>;
  /** The phone's own browser, for a phone that has no window to give. */
  browser(url: string): Promise<unknown>;
  /** `back` once, the next time the app is in front again after something covered it. Returns how to stop waiting. */
  onReturn(back: () => void): () => void;
};

/** "window" or "browser": where it opened. Otherwise the words that say why it did not. */
export type Opened = "window" | "browser" | Key;

const refused = (r: Reply): Key =>
  r.auth === "signin"
    ? "signIn.ended"
    : r.auth === "locked"
      ? "error.inactive"
      : r.auth === "password"
        ? "error.password_change_required"
        : r.auth === "update"
          ? "error.update_required"
          : r.status === 0
            ? "error.offline"
            : r.status === 404
              ? "rtt.lessonGone"
              : r.status === 429
                ? "error.rate_limited"
                : "error.unavailable";

/** `closed`: she is back from the module, so what the server says of it may be new. */
export async function openScorm(api: Pick<Api, "call">, server: string, id: string, windows: Windows, closed: () => void): Promise<Opened> {
  const r = await api.call("POST", `scorm/${id}/ticket`);
  if (r.status !== 200 || r.auth) return refused(r);
  const path = (r.body as ScormTicketResponse | null)?.path;
  // An address on our own server, and no other, is handed to the phone.
  if (typeof path !== "string" || !/^\/api\/scorm\/open\?ticket=[A-Za-z0-9_-]+$/.test(path)) return "error.unavailable";
  const url = server + path;
  // Waited for before the window covers the app, so that its closing is not missed.
  const stop = windows.onReturn(closed);
  try {
    const { type } = await windows.inApp(url);
    // Any other answer is the closing itself.
    if (type !== "opened") {
      stop();
      closed();
    }
    return "window";
  } catch {
    try {
      await windows.browser(url);
      return "browser";
    } catch {
      stop();
      return "rtt.scormFailed";
    }
  }
}

const STATES: Record<string, Key> = {
  "not attempted": "word.not_started",
  incomplete: "word.in_progress",
  completed: "word.completed",
  passed: "rtt.passed",
  failed: "word.failed",
  browsed: "word.browsed",
};
/** The words for what the module reports of itself. */
export const scormState = (status: string): Key => STATES[status] ?? "word.in_progress";
