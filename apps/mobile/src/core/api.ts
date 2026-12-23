// The phone's side of /api/app/v1 (packages/shared/src/api-contracts/app). The
// phone waits ten seconds and no longer. A refresh token works once, so there is
// one renewal at a time and the new token is kept before it is used.

import type { SessionResponse } from "@gml/shared/api-contracts/app/session";

export type Answered = { status: number; text(): Promise<string>; headers?: { get(name: string): string | null }; arrayBuffer?(): Promise<ArrayBuffer> };
export type Net = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array; signal: AbortSignal }) => Promise<Answered>;
/** A body that is not JSON: a multipart form with a file, and its content type. */
export class Form {
  constructor(
    readonly type: string,
    readonly bytes: Uint8Array,
  ) {}
}
/** The refresh token of one person, in the phone's secure store. */
export type TokenStore = { read(): string | null; keep(refreshToken: string): void };
/** signin: sign in again. locked: her account is off. password: to be changed on the website. update: this app is too old. */
export type Blocked = "signin" | "locked" | "password" | "update";
/** `status` 0: no answer in time, no network, or not ours. */
export type Reply = { status: number; body: unknown; auth?: Blocked };

export const TIMEOUT_MS = 10_000;
/** A picture is larger than any message. */
const FILE_TIMEOUT_MS = 60_000;
/** Her photo on a slow line. */
const UPLOAD_TIMEOUT_MS = 300_000;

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
  if (r.status === 426) return { ...r, auth: "update" };
  return r;
}

const asJson = async (res: Answered): Promise<unknown> => {
  const text = await res.text();
  return text ? (JSON.parse(text) as unknown) : null;
};
const asPicture = async (res: Answered): Promise<unknown> => {
  if (res.status !== 200) return asJson(res);
  const bytes = new Uint8Array(await res.arrayBuffer!());
  let chars = "";
  for (let i = 0; i < bytes.length; i += 0x8000) chars += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${res.headers?.get("content-type") ?? "image/jpeg"};base64,${btoa(chars)}`;
};

const asBytes = async (res: Answered): Promise<unknown> => (res.status === 200 ? new Uint8Array(await res.arrayBuffer!()) : asJson(res));

/** One request. What arrives after the time is up is not looked at. */
export async function send(base: string, net: Net, method: string, path: string, json: unknown, token: string | null, timeout = TIMEOUT_MS, read = asJson): Promise<Reply> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const headers: Record<string, string> = { accept: "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const form = json instanceof Form ? json : null;
  if (json !== undefined) headers["content-type"] = form?.type ?? "application/json";
  const answer = async (): Promise<Reply> => {
    const res = await net(`${base}/api/app/v1/${path}`, { method, headers, body: json === undefined ? undefined : (form?.bytes ?? JSON.stringify(json)), signal: abort.signal });
    return { status: res.status, body: await read(res) };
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
  async call(method: "GET" | "POST" | "DELETE", path: string, json?: unknown, read = asJson, timeout = this.timeout): Promise<Reply> {
    if (!this.access) {
      const r = await this.renew();
      if (r.status !== 200) return r;
    }
    const used = this.access;
    let r = await send(this.base, this.net, method, path, json, used, timeout, read);
    if (r.status === 401) {
      // Another request may have renewed it in the meantime.
      if (this.access === used) {
        const renewed = await this.renew();
        if (renewed.status !== 200) return renewed;
      }
      r = await send(this.base, this.net, method, path, json, this.access, timeout, read);
      if (r.status === 401) return { ...r, auth: "signin" };
    }
    return blocked(r);
  }

  upload(path: string, form: Form): Promise<Reply> {
    return this.call("POST", path, form, asJson, UPLOAD_TIMEOUT_MS);
  }

  /** A private file she may keep, whole: with status 200 the body is its bytes. */
  bytes(path: string): Promise<Reply> {
    return this.call("GET", path, undefined, asBytes, FILE_TIMEOUT_MS);
  }

  /** A private picture, for the screen only: fetched with her token into memory, never to a file. null: not now. */
  async picture(path: string): Promise<string | null> {
    const r = await this.call("GET", path, undefined, asPicture, FILE_TIMEOUT_MS);
    return r.status === 200 && typeof r.body === "string" ? r.body : null;
  }
}
