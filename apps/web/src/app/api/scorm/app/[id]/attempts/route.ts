// POST /api/scorm/app/<module>/attempts -- the results of a module in the browser
// window the phone app opens (WP 7.5). The same code as /api/scorm/attempts
// (lib/scorm/serve.ts), with her named by the window's cookie, for this module
// only, never by a website session: with somebody else signed in to the website
// in that browser, her results would go to the wrong person.

import { NextResponse } from "next/server";
import { sameOrigin } from "@/lib/request-body";
import { launchViewer } from "@/lib/scorm/launch";
import { receiveScormCommit } from "@/lib/scorm/serve";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  // As on the website's route: a page of another origin changes nothing here.
  if (!sameOrigin(req)) return NextResponse.json({ error: "cross_origin" }, { status: 403 });
  const { id } = await params;
  const viewer = await launchViewer(id);
  if (!viewer) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  return receiveScormCommit(req, viewer, id);
}
