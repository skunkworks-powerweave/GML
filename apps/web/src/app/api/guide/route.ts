// GET /api/guide?doc=who|quick|mine|ascend|trainer|complete|testing -- a user guide PDF, for any
// signed-in user; "mine" is the signed-in role's own.

import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { apiRateLimit } from "@/lib/api-guards";
import { guidePath } from "@/lib/uat/guides";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const limited = await apiRateLimit("guide", session.user.id, 30, 60_000);
  if (limited) return limited;
  const path = guidePath(new URL(req.url).searchParams.get("doc") ?? "", session.user.role);
  if (!path) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new Response(new Uint8Array(await readFile(path)), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${basename(path)}"`,
      "cache-control": "private, no-store",
    },
  });
}
