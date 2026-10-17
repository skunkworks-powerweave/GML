import { z } from "zod";
import { OBSERVATION_STATUSES, trainingObservations } from "@gml/db/schema";
import type { AdminEntity } from "../types";

// A training observer's feedback on a trainer's delivery (migration 0047), as a
// READ-ONLY list with CSV export of what it shows -- not the feedback text. The
// observation is written, and submitted for good, by the observer at
// /training/observe/[sessionId], where the staffed duty and the submit rule are
// checked and audited; a row written here would skip all of that, so no role
// writes it (mutateRoles is empty: every write path refuses and the grid shows
// no write control, as for the approvals history). The form fields exist only
// because the grid's contract describes every table's required columns.
export const trainingObservationsEntity: AdminEntity = {
  slug: "training-observations",
  // The prefix of its bulk_export audit action (docs/audit-actions.md).
  auditName: "training_observations",
  table: trainingObservations,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: [],
  displayColumns: [
    { key: "rttSessionId" },
    { key: "observerSessionStaffId" },
    { key: "observedSessionStaffId" },
    { key: "status" },
    { key: "submittedAt" },
    { key: "submittedByUserId" },
  ],
  formSchema: z.object({
    rttSessionId: z.string().uuid(),
    observerSessionStaffId: z.string().uuid(),
    observedSessionStaffId: z.string().uuid(),
    status: z.enum(OBSERVATION_STATUSES).default("draft"),
  }),
  formFields: ["rttSessionId", "observerSessionStaffId", "observedSessionStaffId", "status"],
  describeRow: (r) => `training-observation:${r.observerSessionStaffId}/${r.observedSessionStaffId}`,
};
