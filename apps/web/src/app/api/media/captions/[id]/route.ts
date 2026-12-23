// The captions of a workbook video (spec 174, WP 2.2): WebVTT built from the cues
// on the media record. Whoever may play the video may read them, decided again on
// every request (lib/authz.ts), and only while the record's rights are approved.
// Cue text is escaped, so it is only ever text; nothing may be cached for others.

import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { learningMedia } from "@gml/db/schema";
import { auth } from "@/auth";
import { actorFrom, assertCanAccessVideo, videoGateRequired } from "@/lib/authz";
import { isUuid } from "@/lib/ids";
import type { Cue } from "@/lib/workbook/media";

export const dynamic = "force-dynamic";

const two = (n: number) => String(n).padStart(2, "0");
const at = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, "0")}`;
};
/** A blank line would end the cue, and < or & would be read as markup. */
const safe = (text: string) => text.replace(/\r\n?/g, "\n").replace(/\n{2,}/g, "\n").replace(/^\n|\n$/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = actorFrom(await auth());
  if (!actor) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const missing = new NextResponse(null, { status: 404 });
  const lang = new URL(req.url).searchParams.get("lang") ?? "en";
  if (!isUuid(id) || !["en", "hi", "bo"].includes(lang)) return missing;
  const [media] = await db
    .select({ videoId: learningMedia.videoSubmissionId, captions: learningMedia.captions })
    .from(learningMedia)
    .where(and(eq(learningMedia.id, id), eq(learningMedia.kind, "video"), eq(learningMedia.rightsStatus, "approved")));
  if (!media?.videoId) return missing;
  // Throws notFound(), as for the playlist: a video she may not see looks like none.
  const video = await assertCanAccessVideo(actor, media.videoId);
  if (await videoGateRequired(actor, video)) return missing;
  const cues = (media.captions as Partial<Record<string, Cue[]>> | null)?.[lang];
  if (!cues?.length) return missing;
  return new NextResponse(`WEBVTT\n\n${cues.map((c) => `${at(c.start)} --> ${at(c.end)}\n${safe(c.text)}\n`).join("\n")}`, {
    headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
