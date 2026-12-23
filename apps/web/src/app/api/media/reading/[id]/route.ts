// A reading's PDF (rtt_readings.file_key), streamed to someone who may see the reading's subject. Who may, the audit
// row and the headers are in lib/rtt/reading-open.ts, which the phone app's route uses too.
//
// Test: tests/behaviour/rtt-reading-pdf.test.ts.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import { requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { sendReading, shownReading } from "@/lib/rtt/reading-open";
import { actorFrom } from "@/lib/visibility";

export const dynamic = "force-dynamic";

const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiRole(LEGACY_ROLES);
  if (gate.response) return gate.response;
  const actor = actorFrom(gate.session);
  if (!actor || !isUuid(id)) return notFound();

  const row = await shownReading(db, actor, id);
  return row ? sendReading(id, row) : notFound();
}
