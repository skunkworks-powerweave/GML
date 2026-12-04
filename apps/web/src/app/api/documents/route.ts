// POST /api/documents -- hand in a document (spec 172, AS-03, AS-11). Multipart
// with one `file` (PDF, JPEG or PNG, at most 9 MiB) and its `purpose`:
//   consent     `participantId`, `programmeId` (an admin may omit it: a general form) -> 201 { consentId, fileId }
//   assignment  `submissionId` (her own draft attempt)  -> 201 { fileId }
// lib/documents.ts decides who may and stores it; this route only reads the
// request safely.
//
// A route handler, not a server action: an action's body is capped at 1 MB.
// Errors are { error } with 400 / 401 / 403 / 404 / 409 / 413 / 422 / 429 / 502 / 503.

import { NextResponse } from "next/server";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { DOCUMENT_MAX_BODY_BYTES, DOCUMENT_MAX_BYTES, storeAssignmentFile, storeConsent } from "@/lib/documents";
import { isUuid } from "@/lib/ids";
import { readCapped, sameOrigin } from "@/lib/request-body";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = {
  no_file: 400,
  too_large: 413,
  unsupported: 422,
  truncated: 422,
  not_found: 404,
  conflict: 409,
  programme_required: 400,
  not_draft: 409,
  too_many: 409,
  storage: 502,
};

export async function POST(req: Request) {
  const gate = await requireApiSession();
  if (gate.response) return gate.response;
  const actor = { id: gate.session.user.id, role: gate.session.user.role };
  if (!sameOrigin(req)) return NextResponse.json({ error: "cross_origin" }, { status: 403 });
  const limited = await apiRateLimit("documents-upload", actor.id, 20, 10 * 60_000);
  if (limited) return limited;

  const tooLarge = () => NextResponse.json({ error: "too_large", maxBytes: DOCUMENT_MAX_BYTES }, { status: 413 });
  const declared = Number(req.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > DOCUMENT_MAX_BODY_BYTES) return tooLarge();
  const body = await readCapped(req, DOCUMENT_MAX_BODY_BYTES);
  if (!body) return tooLarge();

  let form: FormData;
  try {
    form = await new Response(body, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return NextResponse.json({ error: "bad_form" }, { status: 400 });
  }
  const file = form.get("file");
  const purpose = form.get("purpose");
  if (purpose === "assignment") {
    const submissionId = form.get("submissionId");
    if (!isUuid(submissionId)) return NextResponse.json({ error: "bad_form" }, { status: 400 });
    if (!(file instanceof Blob)) return NextResponse.json({ error: "no_file" }, { status: 400 });
    const added = await storeAssignmentFile({
      actor,
      submissionId,
      bytes: new Uint8Array(await file.arrayBuffer()),
      filename: file instanceof File ? file.name : null,
    });
    if (!added.ok) return NextResponse.json({ error: added.error }, { status: STATUS[added.error] ?? 400 });
    return NextResponse.json({ fileId: added.fileId }, { status: 201 });
  }
  const participantId = form.get("participantId");
  const programmeId = form.get("programmeId") || null;
  if (purpose !== "consent" || !isUuid(participantId) || (programmeId !== null && !isUuid(programmeId))) {
    return NextResponse.json({ error: "bad_form" }, { status: 400 });
  }
  if (!(file instanceof Blob)) return NextResponse.json({ error: "no_file" }, { status: 400 });

  const result = await storeConsent({
    actor,
    participantId,
    programmeId,
    bytes: new Uint8Array(await file.arrayBuffer()),
    filename: file instanceof File ? file.name : null,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: STATUS[result.error] ?? 400 });
  return NextResponse.json({ consentId: result.consentId, fileId: result.fileId }, { status: 201 });
}
