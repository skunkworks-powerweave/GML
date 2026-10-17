// GET /api/videos/[id]/status -- where one video submission is in the pipeline.
//
// The upload tray (components/video/UploadProgress.tsx) polls this after an
// upload is confirmed, so its row ends at "ready" or "failed" as the server has
// it instead of saying "transcoding" until the page is reloaded.
//
// Authorization is the same as every other video surface: assertCanAccessVideo
// (404 for a video the viewer may not see -- it never confirms the id exists),
// then the section gate. The answer is the stored status and nothing else.

import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { actorFrom, assertCanAccessVideo, videoGateRequired } from "@/lib/authz";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const actor = actorFrom(await auth());
  if (!actor) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const { id } = await params;
  // Throws notFound() for a malformed id or one this viewer has no business with.
  const video = await assertCanAccessVideo(actor, id);
  const gate = await videoGateRequired(actor, video);
  if (gate) return NextResponse.json({ error: "gate_required", gate }, { status: 403 });

  return NextResponse.json({ status: video.status }, { headers: { "Cache-Control": "private, no-store" } });
}
