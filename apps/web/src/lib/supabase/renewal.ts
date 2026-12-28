// Renewing a session while the sign-in service is busy.
//
// A pass (access token) is short-lived and is renewed with the refresh token.
// All renewals reach the service from one address, this server, and it takes only
// so many at once: when a hall goes on after a pause, some are refused for a
// moment with 429. auth-js took that for the end of the session and removed the
// cookie, so a participant in the middle of her work was sent to the sign-in page.
// A 5xx it repeated by itself for 30 seconds while the page stood still.
//
// Here a renewal refused because of load is tried again a few times, with short
// waits: 429, 5xx, no answer. Nothing else is. "This session has ended" and "this
// login is switched off" are the service's decision and stand at once. And nothing
// is accepted meanwhile: whose pass has run out has no session until it is renewed.
//
// No "server-only": lib/supabase/browser.ts renews during an upload.

/** Assumptions until they are measured under load (spec 175). Change them here only. */
export const RENEWAL = {
  /** The waits between tries, in ms; each up to half as long again by chance, so that a hall does not come back in step. */
  waitsMs: [300, 900, 2_000, 4_000],
  /** One try waits this long for an answer. */
  tryMs: 5_000,
  /** No new try after this. */
  totalMs: 12_000,
  /** The busy page asks for this, and up to as much again by chance. */
  retryAfterSeconds: 5,
};

/** `busy`: the last renewal was refused because of load. Then the session may well be good, so its cookie must not be removed. */
export type Renewal = { busy: boolean; fetch: typeof fetch };

const isRenewal = (input: RequestInfo | URL) => String(input instanceof Request ? input.url : input).includes("grant_type=refresh_token");

/** A fetch for one Supabase client: everything passes as it is, a renewal is tried after each of these waits (by default once, at once). */
export function renewal(waitsMs: readonly number[] = [0]): Renewal {
  const r: Renewal = {
    busy: false,
    fetch: async (input, init) => {
      if (!isRenewal(input)) return fetch(input, init);
      const until = Date.now() + RENEWAL.totalMs;
      let status = 0;
      for (const wait of waitsMs) {
        if (Date.now() + wait > until) break;
        if (wait) await new Promise((go) => setTimeout(go, wait * (1 + Math.random() / 2)));
        try {
          const answer = await fetch(input, { ...init, signal: AbortSignal.timeout?.(RENEWAL.tryMs) }); // ?.: an old browser has none
          status = answer.status;
          if (status !== 429 && status < 500) {
            r.busy = false;
            return answer;
          }
        } catch {
          status = 0; // no answer
        }
      }
      r.busy = true;
      // 599, because auth-js repeats 500 to 530 for half a minute by itself.
      return new Response(JSON.stringify({ code: "over_request_rate_limit" }), { status: status === 429 ? 429 : 599 });
    },
  };
  return r;
}

/**
 * What `ask` reads from the session, with a client of its own for each call (auth-js remembers a refused renewal for a
 * minute). First without waiting: a pass that still has time left is good whatever the service says. Only a pass that has
 * run out is waited for, unless `patient` is false. `busy`: it could not be renewed, and we do not know why it should end.
 */
export async function renewed<T>(ask: (r: Renewal) => Promise<T | null>, patient = true): Promise<{ value: T | null; busy: boolean }> {
  let r = renewal();
  let value = await ask(r);
  if (!value && r.busy && patient) {
    r = renewal(RENEWAL.waitsMs);
    value = await ask(r);
  }
  return { value, busy: !value && r.busy };
}
