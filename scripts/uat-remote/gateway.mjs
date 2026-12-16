// The only thing the UAT tunnel reaches. LOCAL UAT ONLY -- never part of a deployment.
//
//   browser -> ngrok (https) -> this gateway (127.0.0.1) -> the app
//                                                       \-> a few Storage paths
//
// Why it exists: the browser must reach Storage (signed video segments, resumable
// uploads) and one Auth call (session refresh), and the local Supabase must not be
// exposed. The CLI's default signing secret is public; the UAT stack sets a
// private one (remote.ps1 refuses to start without it), and this process is the
// second line:
//   1. lets nothing through without a tester's access code (own sign-in page);
//   2. forwards to Supabase only the three calls the browser makes, refuses any
//      HS256 token or foreign apikey, and forwards a signed Storage URL only if
//      its token came from the video playlist route (never from page text,
//      which a tester can type into). Poster images are allowed by their path:
//      storage checks a token against the path it was signed for;
//   3. rewrites the local Supabase address to the public one, and the session
//      cookie's name with it (the browser derives the name from the address).

import http from "node:http";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const COOKIE = "gml_uat";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const TEXT = /^(text\/|application\/(json|javascript|x-javascript|vnd\.apple\.mpegurl|x-mpegurl))/i;
const HOP = ["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-authorization", "proxy-authenticate", "te", "trailer"];

const sha = (s) => createHash("sha256").update(String(s)).digest();
const same = (a, b) => timingSafeEqual(sha(a), sha(b));
const sign = (code, value) => createHmac("sha256", code).update(value).digest("base64url");
const cookiesOf = (header) =>
  String(header ?? "")
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean);

export function createGateway({ publicUrl, appOrigin, supabaseOrigin, publishableKey, accessFile, now = () => Date.now() }) {
  const pub = new URL(publicUrl);
  const supa = new URL(supabaseOrigin);
  const appUrl = new URL(appOrigin);
  const localName = `sb-${supa.hostname.split(".")[0]}-auth-token`;
  const publicName = `sb-${pub.hostname.split(".")[0]}-auth-token`;
  const supaAliases = [supa.origin, supa.origin.replace("127.0.0.1", "localhost")];
  const issued = new Set(); // signed-URL tokens the app has handed out
  const failures = new Map(); // address -> [failed code attempts]

  // Read on every check: removing a line revokes that tester at once.
  const codes = () => {
    try {
      const all = JSON.parse(readFileSync(accessFile, "utf8"));
      if (!all || typeof all !== "object" || Array.isArray(all)) return {};
      return Object.fromEntries(Object.entries(all).filter(([, c]) => typeof c === "string" && c.length >= 16));
    } catch {
      return {};
    }
  };
  const testerOf = (req) => {
    const raw = cookiesOf(req.headers.cookie).find((c) => c.startsWith(`${COOKIE}=`));
    if (!raw) return null;
    const [name64, expiry, mac] = raw.slice(COOKIE.length + 1).split(".");
    const name = Buffer.from(name64 ?? "", "base64url").toString("utf8");
    const all = codes();
    if (!Object.hasOwn(all, name) || !(Number(expiry) > now()) || !mac) return null;
    return same(mac, sign(all[name], `${name}.${expiry}`)) ? name : null;
  };

  const clientIp = (req) => String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",").pop().trim();
  // Per address only: the codes are too long to guess, and a shared cap would let a stranger lock testers out.
  const throttled = (ip) => {
    const recent = (failures.get(ip) ?? []).filter((t) => t > now() - 15 * 60_000);
    if (recent.length) failures.set(ip, recent);
    else failures.delete(ip);
    return recent.length >= 10;
  };

  const page = (res, status, message = "") => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", "x-frame-options": "DENY" });
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Golden Mile Learning testing</title>
<body style="font-family:system-ui,sans-serif;max-width:22rem;margin:3rem auto;padding:0 1rem;line-height:1.5">
<h1 style="font-size:1.4rem">Golden Mile Learning: testing site</h1>
<p>This site is for invited testers. Type the access code you were given. You will sign in with your test account on the next page.</p>
${message ? `<p role="alert" style="color:#a40000">${message}</p>` : ""}
<form method="post" action="/__uat/login">
<label for="code">Access code</label><br>
<input id="code" name="code" type="password" required autocomplete="off" style="font-size:1rem;padding:.6rem;width:100%;box-sizing:border-box">
<button style="font-size:1rem;padding:.6rem 1.2rem;margin-top:.8rem">Continue</button>
</form></body></html>`);
  };

  const login = (req, res) => {
    const ip = clientIp(req);
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > 2000) req.destroy();
    });
    req.on("end", () => {
      if (throttled(ip)) return page(res, 429, "Too many tries. Wait 15 minutes.");
      const code = (new URLSearchParams(body).get("code") ?? "").trim();
      const found = Object.entries(codes()).find(([, c]) => same(code, c));
      if (!found) {
        failures.set(ip, [...(failures.get(ip) ?? []), now()]);
        return page(res, 401, "That code was not accepted. Check it and try again.");
      }
      const [name, secret] = found;
      const expiry = now() + SESSION_MS;
      const value = `${Buffer.from(name).toString("base64url")}.${expiry}.${sign(secret, `${name}.${expiry}`)}`;
      res.writeHead(303, { location: "/", "set-cookie": `${COOKIE}=${value}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Lax`, "cache-control": "no-store" });
      res.end();
    });
  };

  const hs256 = (token) => {
    try {
      return !["ES256", "RS256"].includes(JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")).alg);
    } catch {
      return true;
    }
  };

  /** "app", "supabase", or null (refused). */
  const route = (req, url) => {
    const p = url.pathname;
    if (!/^\/(storage|auth\/v1|rest|realtime|graphql|functions|pg)(\/|$)/i.test(p)) return "app";
    if (/%2f|%5c|%2e|\\/i.test(p)) return null;
    const auth = req.headers.authorization;
    const key = req.headers.apikey;
    if (key !== undefined && key !== publishableKey) return null;
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    if (auth !== undefined && bearer !== publishableKey && (bearer === null || hs256(bearer))) return null;
    if (p === "/auth/v1/token") {
      return req.method === "POST" && url.searchParams.get("grant_type") === "refresh_token" && [...url.searchParams.keys()].length === 1 ? "supabase" : null;
    }
    if (/^\/storage\/v1\/upload\/resumable(\/[A-Za-z0-9_\-=+.]+)?$/.test(p)) {
      return !url.search && ["POST", "PATCH", "HEAD", "DELETE", "OPTIONS"].includes(req.method) && bearer && bearer !== publishableKey ? "supabase" : null;
    }
    if (/^\/storage\/v1\/object\/sign\/.+/.test(p)) {
      const token = url.searchParams.get("token");
      const extra = [...url.searchParams.keys()].some((k) => k !== "token" && k !== "download");
      if (!["GET", "HEAD"].includes(req.method) || !token || extra) return null;
      return p.startsWith("/storage/v1/object/sign/posters/") || issued.has(token) ? "supabase" : null;
    }
    return null;
  };

  const toPublic = (text) => supaAliases.reduce((t, from) => t.split(from).join(pub.origin).split(from.replace(/^http:/, "ws:")).join(pub.origin.replace(/^https:/, "wss:")), text);
  // Only the playlist route's own segment lines: it writes them from the app's signing calls.
  const remember = (playlist) => {
    for (const line of playlist.split("\n")) {
      const token = !line.startsWith("#") && /\/object\/sign\/[^\s]*?[?&]token=([A-Za-z0-9_\-.]+)/.exec(line)?.[1];
      if (!token) continue;
      issued.add(token);
      if (issued.size > 20000) issued.delete(issued.values().next().value);
    }
  };

  const forward = (req, res, url, target) => {
    const upstream = target === "app" ? appUrl : supa;
    const headers = { ...req.headers };
    for (const h of HOP) delete headers[h];
    for (const h of Object.keys(headers)) if (h.startsWith("x-middleware") || h.startsWith("x-forwarded") || h === "forwarded" || h === "x-real-ip") delete headers[h];
    headers.cookie = cookiesOf(req.headers.cookie)
      .filter((c) => !c.startsWith(`${COOKIE}=`))
      .map((c) => (c.startsWith(publicName) ? localName + c.slice(publicName.length) : c))
      .join("; ");
    if (!headers.cookie || target === "supabase") delete headers.cookie;
    if (target === "app") {
      headers.host = pub.host;
      headers["x-forwarded-host"] = pub.host;
      headers["x-forwarded-proto"] = "https";
      headers["x-forwarded-for"] = clientIp(req);
      headers["accept-encoding"] = "identity";
    } else {
      // Storage's upload server honours these: they would undo the method check.
      delete headers["x-http-method-override"];
      delete headers["x-method-override"];
      headers.host = upstream.host;
    }
    const out = http.request({ host: upstream.hostname, port: upstream.port, method: req.method, path: url.pathname + url.search, headers }, (up) => {
      up.on("error", () => res.destroy());
      const h = { ...up.headers };
      for (const x of HOP) delete h[x];
      for (const x of ["location", "content-security-policy", "x-action-redirect", "link"]) if (typeof h[x] === "string") h[x] = toPublic(h[x]);
      if (h["set-cookie"]) h["set-cookie"] = h["set-cookie"].map((c) => (c.startsWith(localName) ? publicName + c.slice(localName.length) : c));
      const type = String(h["content-type"] ?? "");
      if (!(TEXT.test(type) && up.statusCode !== 206 && !h["content-encoding"]) || req.method === "HEAD") {
        res.writeHead(up.statusCode, h);
        return up.pipe(res);
      }
      // shortcut: text is held in memory whole (no streaming); fine for a UAT round, revisit for heavy use.
      const chunks = [];
      up.on("data", (d) => chunks.push(d));
      up.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (target === "app" && url.pathname.startsWith("/api/media/playlist/") && up.statusCode === 200) remember(text);
        let body = Buffer.from(toPublic(text), "utf8");
        delete h["content-length"];
        if (body.length > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
          body = gzipSync(body);
          h["content-encoding"] = "gzip";
          h.vary = h.vary ? `${h.vary}, accept-encoding` : "accept-encoding";
        }
        h["content-length"] = body.length;
        res.writeHead(up.statusCode, h);
        res.end(body);
      });
    });
    out.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end("The testing site is not running. Please tell your contact.");
    });
    req.on("error", () => out.destroy());
    req.pipe(out);
  };

  return http.createServer((req, res) => {
    let url;
    try {
      // An absolute or "//host" request line must not choose where it goes.
      url = new URL(`http://x${String(req.url).startsWith("/") ? req.url : "/"}`);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    if (url.pathname === "/__uat/login" && req.method === "POST") return login(req, res);
    if (!testerOf(req)) return page(res, 401);
    const target = route(req, url);
    if (!target) {
      res.writeHead(404);
      return res.end();
    }
    forward(req, res, url, target);
  });
}

// Run directly: everything comes from the environment, nothing secret from here.
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/uat-remote/gateway.mjs")) {
  const need = (k) => {
    if (!process.env[k]) throw new Error(`${k} is not set`);
    return process.env[k];
  };
  const port = Number(process.env.UAT_GATEWAY_PORT ?? 3210);
  createGateway({
    publicUrl: need("UAT_PUBLIC_URL"),
    appOrigin: need("UAT_APP_ORIGIN"),
    supabaseOrigin: need("NEXT_PUBLIC_SUPABASE_URL"),
    publishableKey: need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    accessFile: need("UAT_ACCESS_FILE"),
  }).listen(port, "127.0.0.1", () => console.log(`gateway on 127.0.0.1:${port} for ${process.env.UAT_PUBLIC_URL}`));
}
