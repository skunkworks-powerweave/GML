// One activity as she is shown it (spec 174, F3): the published definition and
// its media, without any id that is of use elsewhere.
//
// Kept on the phone under its hash. Access is asked every time, so the right
// hash answers 304 only to somebody who may still see it.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { workbookActivityVersions } from "@gml/db/schema";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { accessList } from "@/lib/workbook/access";
import { mediaForPlayer } from "@/lib/workbook/media";
import { answered, snapshot, versionFacts } from "../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-version", userId, 120, 60_000);
  if (limited) return limited;

  const id = (await params).id.toLowerCase();
  if (!isUuid(id)) return appError("not_found", 404);
  const enrolmentId = new URL(request.url).searchParams.get("enrolment") ?? undefined;

  return answered("versions", () =>
    snapshot(async (tx) => {
      const [version] = await tx
        .select({ activityId: workbookActivityVersions.activityId })
        .from(workbookActivityVersions)
        .where(eq(workbookActivityVersions.id, id));
      // The version she is on, and no other of the same activity: not a draft, not one released to another cohort.
      const access = version && (await accessList(tx, userId, version.activityId, { enrolmentId })).find((a) => a.version.id === id);
      if (!access) return appError("not_found", 404);

      const hash = (await versionFacts(tx, [id])).get(id)!.hash(access.mode);
      const headers = { ETag: `"${hash}"`, "Cache-Control": "private, no-cache", Vary: "Authorization" };
      if (request.headers.get("if-none-match")?.includes(`"${hash}"`)) return new NextResponse(null, { status: 304, headers });
      const media = (await mediaForPlayer(tx, access)).map((m) => {
        if (!m.available) return m;
        const { videoSubmissionId: _video, fileId: _file, ...shown } = m;
        return shown;
      });
      return NextResponse.json({ id, hash, definition: access.version.definition, media } satisfies VersionResponse, { headers });
    }),
  );
}
