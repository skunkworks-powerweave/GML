// GET /api/scorm/app/<module>/content/<path...> -- the files of a module for the
// browser window the phone app opens (WP 7.5). The same code as
// /api/scorm/content (lib/scorm/serve.ts), with her named by the window's cookie,
// for this module only, never by a website session. proxy.ts's matcher excludes
// it as it excludes that route: the files carry their own policy.

import { NextResponse } from "next/server";
import { launchViewer } from "@/lib/scorm/launch";
import { refuseServiceWorker, serveScormFile } from "@/lib/scorm/serve";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; path: string[] }> }) {
  const refused = refuseServiceWorker(req);
  if (refused) return refused;

  const { id, path } = await params;
  const viewer = await launchViewer(id);
  if (!viewer) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  return serveScormFile(req, viewer, id, path);
}
