// GET /api/admin/programmes/cohorts/[id]/allocation -- one cohort's trainer and
// assistant allocation as a CSV (spec 172, TA-09): a row per duty on each
// session, removed ones included with when and why, and the person's total of
// live duties; a session nobody is staffed on is a row with no person. The same
// figures as the cohort page (lib/programmes/allocation.ts); session_state is
// scheduled, held (or its date has passed) or cancelled. Programme admins
// and super admins; audited; a byte order mark so Excel reads Hindi and Bhoti
// names as UTF-8.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { cohorts } from "@gml/db/schema";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { cohortAllocation } from "@/lib/programmes/allocation";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FIELDS = [
  "session_sequence",
  "session",
  "session_state",
  "session_scheduled_at",
  "person",
  "responsibility",
  "programme_role",
  "engagement",
  "assigned_at",
  "removed_at",
  "removal_reason",
  "person_live_duties",
];

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const limited = await apiRateLimit("programme-allocation", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const [cohort] = await db.select({ code: cohorts.code }).from(cohorts).where(eq(cohorts.id, id)).limit(1);
  if (!cohort) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { sessions, people } = await cohortAllocation(db, id);
  const live = new Map(people.map((p) => [p.userId, p.live]));
  const iso = (d: Date | null) => (d ? d.toISOString() : "");
  const data = sessions.flatMap((s) => {
    const base = {
      session_sequence: String(s.sequence),
      session: s.title,
      session_state: s.state,
      session_scheduled_at: iso(s.scheduledAt),
    };
    if (!s.duties.length) {
      return [{ ...base, person: "", responsibility: "", programme_role: "", engagement: "", assigned_at: "", removed_at: "", removal_reason: "", person_live_duties: "" }];
    }
    return s.duties.map((d) => ({
      ...base,
      person: d.person,
      responsibility: d.responsibility,
      programme_role: d.staffRole,
      engagement: d.engagement,
      assigned_at: iso(d.assignedAt),
      removed_at: iso(d.removedAt),
      removal_reason: d.removalReason ?? "",
      person_live_duties: String(live.get(d.userId) ?? 0),
    }));
  });
  await recordAudit({
    action: "programme.allocation_exported",
    entityType: "cohort",
    entityId: id,
    userId: gate.session.user.id,
    metadata: { rowCount: data.length },
  });
  return csvDownload(`cohort-${cohort.code.replace(/[^\w-]+/g, "_")}-allocation.csv`, FIELDS, data);
}
