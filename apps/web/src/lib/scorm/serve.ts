// The bodies of the two routes a SCORM lesson talks to, with the person already
// named. The website's routes (/api/scorm/content, /api/scorm/attempts) name her by
// her session; the phone app's window (/api/scorm/app/<module>, WP 7.5) by its own
// cookie, for one module (lib/scorm/launch.ts). No route accepts both.

import "server-only";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { users } from "@gml/db/schema";
import { readJsonBody } from "@/lib/api-json";
import { recordAudit } from "@/lib/audit";
import { buildScormContentCsp } from "@/lib/csp";
import { rateLimit } from "@/lib/rate-limit";
import { isSecureOrigin } from "@/lib/supabase/cookies";
import { cmiStudentName, parseCommitPayload } from "@/lib/scorm/cmi";
import { scormContentType } from "@/lib/scorm/files";
import { openScormObject, singleRange } from "@/lib/scorm/storage";
import type { RuntimeInit } from "@/lib/scorm/runtime";
import { commitAttempt, launchState, packageForViewer, servableFile, type LaunchablePackage } from "@/lib/scorm/store";
import type { Actor } from "@/lib/visibility";

const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

/** What the player starts from, for her and this module: the launch file under `base`, and her record to resume. */
export async function playerStart(viewerId: string, pkg: LaunchablePackage, base: string): Promise<{ src: string; init: RuntimeInit }> {
  const [state, [me]] = await Promise.all([
    launchState(db, viewerId, pkg.id),
    db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, viewerId)).limit(1),
  ]);
  // Each path segment encoded (a file may be "my lesson.html"), then the
  // manifest's own ?query / #fragment as the manifest wrote it.
  const src = `${base}/${pkg.launchPath.split("/").map(encodeURIComponent).join("/")}${pkg.launchQuery}`;
  return {
    src,
    init: {
      ...state,
      studentId: viewerId,
      studentName: cmiStudentName(me?.name ?? null, me?.email ?? null),
      launchData: pkg.launchData,
      masteryScore: pkg.masteryScore,
    },
  };
}

/** The answer to the fetch of a service-worker script, before anybody is asked for. */
export function refuseServiceWorker(req: Request): NextResponse | null {
  // A service worker registered from package content would outlive the
  // package and intercept this path on every later launch, for every
  // package. Browsers mark the fetch of a service-worker script with this
  // header (Service Workers spec, "Service-Worker: script").
  if (req.headers.get("service-worker")) {
    return NextResponse.json({ error: "service_workers_not_allowed" }, { status: 403 });
  }
  return null;
}

/** One file of a module, for somebody who may launch it. */
export async function serveScormFile(req: Request, viewer: Actor, id: string, path: string[]): Promise<NextResponse> {
  const rel = path.join("/");
  const contentType = scormContentType(rel);
  if (!contentType) return notFound();

  const file = await servableFile(db, viewer, id, rel);
  if (!file) return notFound();

  const upstream = await openScormObject(file.objectKey, singleRange(req.headers.get("range")));
  if (!upstream) return NextResponse.json({ error: "object_unavailable" }, { status: 502 });

  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Security-Policy": buildScormContentCsp(isSecureOrigin(process.env.APP_URL, req.headers.get("x-forwarded-proto"))),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy":
      "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    // A package's files never change under its id (a new upload is a new
    // package), and on a 2G link a relaunch should not refetch them. Private:
    // the response is per-viewer, so no shared cache may keep it.
    "Cache-Control": "private, max-age=86400",
    "Accept-Ranges": "bytes",
  });
  for (const name of ["content-length", "content-range"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new NextResponse(upstream.body, { status: upstream.status, headers });
}

/** suspend_data is 4096 characters; three bytes each, plus the rest, is well under this. */
const MAX_BODY_BYTES = 16 * 1024;
const FINISH_AUDIT_LIMIT = 20;

/** Under the per-learner finish-audit limit? A limiter fault skips the row, not the commit. */
async function finishAuditAllowed(userId: string): Promise<boolean> {
  try {
    return (await rateLimit({ bucket: "scorm-finish", id: userId, limit: FINISH_AUDIT_LIMIT, windowMs: 60_000 })).ok;
  } catch {
    return false;
  }
}

/** One commit of the runtime (LMSCommit, LMSFinish) for this learner and module. */
export async function receiveScormCommit(req: Request, viewer: Actor, id: string): Promise<NextResponse> {
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) {
    return NextResponse.json({ error: "json_required" }, { status: 415 });
  }
  const declared = Number(req.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }
  const read = await readJsonBody(req);
  if (read.response) return read.response;
  if (JSON.stringify(read.body).length > MAX_BODY_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const payload = parseCommitPayload(read.body);
  if (!payload) return NextResponse.json({ error: "invalid_commit" }, { status: 400 });

  const pkg = await packageForViewer(db, viewer, id);
  if (!pkg) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const newer = await commitAttempt(db, viewer.id, pkg.id, payload);

  // LMSFinish is audited once: not when a player re-sends a final whose
  // response was lost (not newer), and not past FINISH_AUDIT_LIMIT a minute --
  // the audit_log is permanent and this endpoint is any learner's (FR-19).
  // The commit itself is never refused.
  if ((read.body as { final?: unknown }).final === true && newer && (await finishAuditAllowed(viewer.id))) {
    await recordAudit({
      action: "scorm.attempt.finish",
      entityType: "scorm_package",
      entityId: pkg.id,
      userId: viewer.id,
      metadata: { lessonStatus: payload.lessonStatus, scoreRaw: payload.scoreRaw, sessionTimeCs: payload.sessionTimeCs },
    });
  }
  return NextResponse.json({ ok: true });
}
