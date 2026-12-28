// The PDF user guides, served from a folder outside the repository when
// UAT_GUIDES_DIR is set (docker-compose.yml: docker/guides on the server). The names are fixed here: nothing the browser sends
// becomes part of a path.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RoleName } from "@gml/shared/auth/roles";

export type GuideKey = "who" | "quick" | "mine" | "ascend" | "trainer" | "complete" | "testing";

const BY_ROLE: Record<RoleName, string> = {
  teacher: "GML_Guide_Teacher.pdf",
  member: "GML_Guide_ASCEND_Participant.pdf",
  mentor: "GML_Guide_Mentor.pdf",
  observer: "GML_Guide_Observer.pdf",
  programme_admin: "GML_Guide_Programme_Admin.pdf",
  super_admin: "GML_Guide_Super_Admin.pdf",
};

export function guidePath(key: string, role: RoleName): string | null {
  const dir = process.env.UAT_GUIDES_DIR?.trim();
  const name =
    key === "who" ? "GML_Who_Does_What.pdf"
    : key === "quick" ? "GML_Quick_Start_Guide.pdf"
    : key === "ascend" ? BY_ROLE.member
    : key === "trainer" ? "GML_Guide_ASCEND_Trainer.pdf"
    : key === "complete" ? "GML_Complete_User_Guide.pdf"
    : key === "testing" ? "GML_UAT_Testing_Guide.pdf"
    : key === "mine" ? BY_ROLE[role]
    : null;
  if (!dir || !name) return null;
  const path = join(dir, name);
  return existsSync(path) ? path : null;
}

/**
 * What this login is offered. Two things are no role: whoever reviews a cohort (`trainer`) is offered that guide too,
 * and a teacher who also takes part in ASCEND (`participant`) the participants' guide. A trainer whose login is a
 * plain member takes no part, so the participants' guide is not hers.
 */
export function guideList(role: RoleName, { trainer, participant }: { trainer: boolean; participant: boolean }): GuideKey[] {
  const hers: Partial<Record<GuideKey, boolean>> = { trainer, ascend: participant && role !== "member", mine: role !== "member" || participant || !trainer };
  return (["who", "quick", "mine", "ascend", "trainer", "complete", "testing"] as const).filter((k) => hers[k] !== false && guidePath(k, role) !== null);
}
