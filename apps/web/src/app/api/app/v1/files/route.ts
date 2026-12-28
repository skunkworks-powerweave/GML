// POST /api/app/v1/files: a photo or a PDF for her answers, from the phone (plan
// F7, F8 row 9). Who may, what is taken and where it is kept are the website's
// own: lib/workbook/files.ts, and lib/programmes/task-files.ts for an ordinary
// task. The contract is api-contracts/app/files.ts.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { fileFields, type FileResponse } from "@gml/shared/api-contracts/app/files";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { DOCUMENT_MAX_BODY_BYTES } from "@/lib/documents";
import { addTaskFile } from "@/lib/programmes/task-files";
import { readCapped } from "@/lib/request-body";
import { addUpload } from "@/lib/workbook/files";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

/** Every other refusal is a 409: the work is not as the phone thinks. */
const STATUS: Record<string, number> = { no_file: 400, not_found: 404, forbidden: 403, too_large: 413, unsupported: 422, truncated: 422, location: 422, storage: 502 };

export async function POST(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  // As the website's uploads are throttled.
  const limited = await apiRateLimit("app-files", userId, 20, 10 * 60_000);
  if (limited) return limited;

  return answered("files", async () => {
    const declared = Number(request.headers.get("content-length") ?? Number.NaN);
    const body = declared > DOCUMENT_MAX_BODY_BYTES ? null : await readCapped(request, DOCUMENT_MAX_BODY_BYTES);
    if (!body) return appError("too_large", 413);
    let form: FormData;
    try {
      form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      return appError("bad_request", 400);
    }
    const { file, ...rest } = Object.fromEntries(form);
    const fields = fileFields.safeParse(rest);
    if (!fields.success || !(file instanceof Blob)) return appError("bad_request", 400);
    const { id: fileId, ...where } = fields.data;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sent = { fileId, bytes, filename: file instanceof File ? file.name : null };
    const added =
      "assignmentId" in where
        ? await addTaskFile(db, { id: userId, role: gate.session.user.role }, { ...where, ...sent })
        : await addUpload(db, userId, { ...where, ...sent });
    if (!added.ok) return appError(added.error, STATUS[added.error] ?? 409);
    const answer: FileResponse = { fileId: added.fileId, attempt: added.attempt, revision: added.revision };
    return NextResponse.json(answer, { headers: { "Cache-Control": "private, no-store" } });
  });
}
