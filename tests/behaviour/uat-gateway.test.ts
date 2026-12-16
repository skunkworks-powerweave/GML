// scripts/uat-remote/gateway.mjs: nothing without a tester's code, only the
// browser's three Supabase calls behind it, and no local address leaks out.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error -- a plain script, not part of the app's types
import { createGateway } from "../../scripts/uat-remote/gateway.mjs";

const PUBLIC = "https://demo-tunnel.example.test";
const CODE = "tester-code-0123456789";
const KEY = "sb_publishable_demo";
const jwt = (alg: string) => `${Buffer.from(JSON.stringify({ alg })).toString("base64url")}.e30.sig`;

const dir = mkdtempSync(join(tmpdir(), "uat-gw-"));
const access = join(dir, "codes.json");
writeFileSync(access, JSON.stringify({ asha: CODE }));

const seen: Array<{ who: string; path: string; headers: http.IncomingHttpHeaders }> = [];
const servers: http.Server[] = [];
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => (servers.push(s), r((s.address() as { port: number }).port))));

after(() => {
  servers.forEach((s) => (s.closeAllConnections(), s.close()));
  rmSync(dir, { recursive: true, force: true });
});

test("the gateway: code required, narrow Supabase paths, forged tokens refused, addresses rewritten", async () => {
  let supaPort = 0;
  const supa = http.createServer((req, res) => (seen.push({ who: "supa", path: req.url!, headers: req.headers }), res.end("bytes")));
  supaPort = await listen(supa);
  const app = http.createServer((req, res) => {
    seen.push({ who: "app", path: req.url!, headers: req.headers });
    const signed = `http://127.0.0.1:${supaPort}/storage/v1/object/sign/videos-hls/a/seg0.ts?token=good.token`;
    if (req.url!.startsWith("/api/media/playlist/")) {
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" });
      return res.end(`#EXTM3U\n#EXTINF:2,\n${signed}\n`);
    }
    res.writeHead(200, { "content-type": "text/html", "content-security-policy": `connect-src http://127.0.0.1:${supaPort}`, "set-cookie": "sb-127-auth-token=abc; Path=/" });
    // Page text a tester could have typed: it must never teach the gateway a token.
    res.end(`<a href="${signed}">x</a> ${signed.replace("good.token", "planted.token")}`);
  });
  const appPort = await listen(app);
  const gw = createGateway({ publicUrl: PUBLIC, appOrigin: `http://127.0.0.1:${appPort}`, supabaseOrigin: `http://127.0.0.1:${supaPort}`, publishableKey: KEY, accessFile: access });
  const base = `http://127.0.0.1:${await listen(gw)}`;
  const get = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: "manual", ...init });

  const SEG = "/storage/v1/object/sign/videos-hls/a/seg0.ts";
  for (const path of ["/", "/dashboard", `${SEG}?token=good.token`, "/rest/v1/users"]) {
    assert.equal((await get(path)).status, 401, `${path} without a code`);
  }
  assert.equal(seen.length, 0, "nothing reached an upstream");
  assert.equal((await get("/__uat/login", { method: "POST", body: "code=wrong" })).status, 401);
  const signedIn = await get("/__uat/login", { method: "POST", body: `code=${CODE}` });
  assert.equal(signedIn.status, 303);
  const set = signedIn.headers.get("set-cookie")!;
  assert.match(set, /HttpOnly; Secure; SameSite=Lax/);
  const cookie = set.split(";")[0]!;
  const as = (path: string, headers: Record<string, string> = {}, method = "GET") => get(path, { method, headers: { cookie, ...headers } });

  // A signed URL is refused until the playlist route has handed its token out.
  assert.equal((await as(`${SEG}?token=good.token`)).status, 404);
  const page = await as("/dashboard", { "x-forwarded-host": "evil.test", "x-middleware-subrequest": "x" });
  const html = await page.text();
  assert.ok(html.includes(`${PUBLIC}/storage/v1/object/sign/`) && !html.includes("127.0.0.1"), "no local address in the page");
  assert.equal(page.headers.get("content-security-policy"), `connect-src ${PUBLIC}`);
  assert.match(page.headers.get("set-cookie")!, /^sb-demo-tunnel-auth-token=/);
  const toApp = seen.at(-1)!.headers;
  assert.equal(toApp["x-forwarded-host"], "demo-tunnel.example.test");
  assert.equal(toApp["x-forwarded-proto"], "https");
  assert.equal(toApp["x-middleware-subrequest"], undefined);
  await as("/dashboard", { cookie: `${cookie}; sb-demo-tunnel-auth-token.0=zzz` });
  assert.equal(seen.at(-1)!.headers.cookie, "sb-127-auth-token.0=zzz", "the app sees its own cookie name and not the gateway's");
  assert.equal((await as(`${SEG}?token=good.token`)).status, 404, "page text teaches nothing");
  assert.equal((await as(`${SEG}?token=planted.token`)).status, 404);
  const playlist = await (await as("/api/media/playlist/a")).text();
  assert.ok(playlist.includes(`${PUBLIC}${SEG}?token=good.token`));
  assert.equal((await as(`${SEG}?token=good.token`)).status, 200);
  assert.equal((await as(`${SEG}?token=forged.token`)).status, 404);
  assert.equal((await as(`${SEG}?token=good.token&apikey=x`)).status, 404);
  assert.equal((await as("/storage/v1/object/sign/posters/a.jpg?token=any.token")).status, 200);
  await as("/storage/v1/upload/resumable", { authorization: `Bearer ${jwt("ES256")}`, "x-http-method-override": "GET" }, "POST");
  assert.equal(seen.at(-1)!.headers["x-http-method-override"], undefined);

  for (const [path, headers, method] of [
    ["/rest/v1/users", {}, "GET"],
    ["/storage/v1/bucket", {}, "GET"],
    ["/storage/v1/object/pdfs/a.pdf", {}, "GET"],
    ["/storage/v1/object/sign/pdfs/a.pdf", {}, "POST"],
    ["/auth/v1/admin/users", {}, "GET"],
    ["/auth/v1/token?grant_type=password", {}, "POST"],
    ["/storage/v1/upload/resumable", {}, "POST"],
    ["/storage/v1/upload/resumable", { authorization: `Bearer ${jwt("HS256")}` }, "POST"],
    ["/storage/v1/upload/resumable", { authorization: `Bearer ${jwt("ES256")}`, apikey: "sb_secret_x" }, "POST"],
    ["/storage/v1/upload/resumable?apikey=x", { authorization: `Bearer ${jwt("ES256")}` }, "POST"],
    ["/storage/v1/object/sign/%2e%2e/%2e%2e/rest/v1/users?token=good.token", {}, "GET"],
  ] as const) {
    const before = seen.filter((s) => s.who === "supa").length;
    const r = await as(path, headers as Record<string, string>, method);
    assert.equal(seen.filter((s) => s.who === "supa").length, before, `${method} ${path} must not reach Supabase (${r.status})`);
  }
  assert.equal((await as("/storage/v1/upload/resumable", { authorization: `Bearer ${jwt("ES256")}`, apikey: KEY }, "POST")).status, 200);
  assert.equal((await as("/auth/v1/token?grant_type=refresh_token", { apikey: KEY }, "POST")).status, 200);

  // Removing the line revokes the tester at once.
  writeFileSync(access, "{}");
  assert.equal((await as("/dashboard")).status, 401);
});
