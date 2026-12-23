// The phone's side of /api/app/v1 (packages/shared/src/api-contracts/app). The
// phone waits ten seconds and no longer. A refresh token works once, so there is
// one renewal at a time and the new token is kept before it is used.

import type { SessionResponse } from "@gml/shared/api-contracts/app/session";

export type Net = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;
/** The refresh token of one person, in the phone's secure store. */
export type TokenStore = { read(): string | null; keep(refreshToken: string): void };
/** signin: sign in again. locked: her account is off. password: to be changed on the website. */
export type Blocked = "signin" | "locked" | "password";
/** `status` 0: no answer in time, no network, or not ours. */
export type Reply = { status: number; body: unknown; auth?: Blocked };

export const TIMEOUT_MS = 10_000;

export const errorOf = (body: unknown): string | undefined => {
  const e = (body as { error?: unknown } | null)?.error;
  return typeof e === "string" ? e : undefined;
};

const isSession = (b: unknown): b is SessionResponse => {
  const s = b as SessionResponse | null;
  return Boolean(s && typeof s.accessToken === "string" && typeof s.refreshToken === "string" && typeof s.user?.id === "string");
};

function blocked(r: Reply): Reply {
  const code = errorOf(r.body);
  if (r.status === 403 && (code === "inactive" || code === "email_not_confirmed")) return { ...r, auth: "locked" };
  if (r.status === 403 && code === "password_change_required") return { ...r, auth: "password" };
  return r;
}

/** One request. What arrives after the time is up is not looked at. */
export async function send(base: string, net: Net, method: string, path: string, json: unknown, token: string | null, timeout = TIMEOUT_MS): Promise<Reply> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const headers: Record<string, string> = { accept: "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (json !== undefined) headers["content-type"] = "application/json";
  const answer = async (): Promise<Reply> => {
    const res = await net(`${base}/api/app/v1/${path}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json), signal: abort.signal });
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
  };
  try {
    return await Promise.race([
      answer(),
      new Promise<Reply>((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve({ status: 0, body: null });
        }, timeout);
      }),
    ]);
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function signIn(base: string, net: Net, email: string, password: string, timeout = TIMEOUT_MS): Promise<Reply & { session?: SessionResponse }> {
  const r = await send(base, net, "POST", "session", { email, password }, null, timeout);
  if (r.status !== 200) return r;
  return isSession(r.body) ? { ...r, session: r.body } : { status: 0, body: null };
}

export class Api {
  private renewing: Promise<Reply> | null = null;

  constructor(
    private base: string,
    private net: Net,
    private tokens: TokenStore,
    private access: string | null = null,
    private timeout = TIMEOUT_MS,
  ) {}

  /** A new access token. Everybody who asks while one is on its way gets the same answer. */
  renew(): Promise<Reply> {
    this.renewing ??= (async (): Promise<Reply> => {
      const token = this.tokens.read();
      if (!token) return { status: 401, body: null, auth: "signin" };
      const r = await send(this.base, this.net, "POST", "session", { refreshToken: token }, null, this.timeout);
      if (r.status === 200 && isSession(r.body)) {
        this.tokens.keep(r.body.refreshToken);
        this.access = r.body.accessToken;
        return r;
      }
      if (r.status === 200) return { status: 0, body: null };
      return r.status === 401 ? { ...r, auth: "signin" } : blocked(r);
    })().finally(() => (this.renewing = null));
    return this.renewing;
  }

  /** With the token; on 401 it is renewed once, and then she is asked to sign in. */
  async call(method: "GET" | "POST" | "DELETE", path: string, json?: unknown): Promise<Reply> {
    if (!this.access) {
      const r = await this.renew();
      if (r.status !== 200) return r;
    }
    const used = this.access;
    let r = await send(this.base, this.net, method, path, json, used, this.timeout);
    if (r.status === 401) {
      // Another request may have renewed it in the meantime.
      if (this.access === used) {
        const renewed = await this.renew();
        if (renewed.status !== 200) return renewed;
      }
      r = await send(this.base, this.net, method, path, json, this.access, this.timeout);
      if (r.status === 401) return { ...r, auth: "signin" };
    }
    return blocked(r);
  }
}
