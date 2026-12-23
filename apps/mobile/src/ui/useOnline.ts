// Screens that ask the server when they open and when the network comes back.
// What `useOnline` gets lives in the screen's state and nowhere else.

import { useEffect, useState } from "react";
import { online, type Got } from "../core/ascend";
import type { Fetched } from "../core/rtt";
import type { Key } from "../i18n";
import { emit, type Open } from "../native/app";

/** A failed second fetch leaves what is on the screen, and what she has typed with it. */
export function useOnline<T>(open: Open | null, connected: boolean, path: string, field: keyof T & string) {
  const [state, set] = useState<{ path: string; got: Got<T> } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    if (open)
      void online<T>(open.account.api, path, field).then((got) => {
        if (current) set((was) => ("out" in got && (got.out === "offline" || got.out === "later") && was?.path === path && "body" in was.got ? was : { path, got }));
      });
    return () => {
      current = false;
    };
  }, [path, connected, round, open?.account]);
  const got = state?.path === path ? state.got : null;
  return { body: got && "body" in got ? got.body : null, got, again: () => setRound((n) => n + 1) };
}

/** Why there is nothing, or nothing new, to show. */
export const whyNot = (out: Fetched | null): Key =>
  out === null
    ? "sync.busy"
    : out === "offline"
      ? "online.needed"
      : out === "signin"
        ? "signIn.ended"
        : out === "locked"
          ? "locked.account"
          : out === "password"
            ? "password.banner"
            : out === "update"
              ? "update.banner"
              : out === "gone"
                ? "online.gone"
                : "error.unavailable";

/** Fetches a kept copy again when its screen opens. null: not answered yet. */
export function useFetched(open: Open | null, connected: boolean, fetch: (open: Open) => Promise<Fetched>): Fetched | null {
  const [got, set] = useState<Fetched | null>(null);
  useEffect(() => {
    let current = true;
    if (open)
      void fetch(open).then((out) => {
        emit();
        if (current) set(out);
      });
    return () => {
      current = false;
    };
  }, [connected, open?.account]);
  return got;
}
