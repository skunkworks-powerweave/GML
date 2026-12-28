import { useEffect, useState } from "react";
import type { Fetched, Rtt } from "../core/rtt";
import { emit, type Open } from "../native/app";

/** Fetches what the screen shows, when it opens and when the network comes back. null: not answered yet. */
export function useOpened(open: Open | null, online: boolean, key: string, fetch: (rtt: Rtt) => Promise<Fetched>): Fetched | null {
  const [got, setGot] = useState<{ key: string; out: Fetched } | null>(null);
  useEffect(() => {
    let current = true;
    if (open)
      void fetch(open.account.rtt).then((out) => {
        emit();
        if (current) setGot({ key, out });
      });
    return () => {
      current = false;
    };
  }, [key, online]);
  return got?.key === key ? got.out : null;
}

/** Why there is nothing to show. */
export const missing = (got: Fetched | null, gone: "rtt.gone" | "rtt.lessonGone") =>
  got === null ? "sync.busy" : got === "gone" || got === "done" ? gone : got === "later" ? "error.unavailable" : "rtt.notOnPhone";
