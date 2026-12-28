// Admin index. Lists every entity registered in ADMIN_ENTITIES, plus links
// to /admin/audit and /admin/forms (which land in their own specs).
//
// The Management hub's layout (DV-08: "Management lists all 34, grouped"):
// the data tables and the system links sit in group cards. The grouping is
// presentation only. Each data row is still one of ADMIN_ENTITIES, in its
// order, so a slug named in DATA_GROUPS that is not registered shows nothing,
// and a registered slug no group names shows under "Other".
//
// Spec 168 — the page header used to hardcode "Goldenmile RTT" as the programme
// name and offered no academic-year context. Both values now come from
// `system_settings` (the singleton row spec 124 created) so an operator who
// edits the row at /admin/system-settings sees the change reflected here
// immediately. Fail-shape: when the row is missing (pre-bootstrap) we fall
// back to the schema defaults (Goldenmile RTT / 2026-27) so the page never
// renders a blank header.
//
// Copy is in the admin namespace (i18n/locales/<locale>/admin.json, index.*);
// each data table's title is the grid's own, adminData.entities.<slug>.label
// (admin/labels.ts). The programme name is data and is shown as the
// administrator typed it.

import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireRole } from "@/lib/guards";
import { ADMIN_ENTITIES } from "@/admin/registry";
import { entityLabel } from "@/admin/labels";
import { getSystemSettings } from "@/lib/system-settings";
import { Icon } from "@/components/nav/Icon";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("admin");

export const dynamic = "force-dynamic";

type DataGroupId =
  | "geography"
  | "schoolsClasses"
  | "people"
  | "mentorship"
  | "teaching"
  | "training"
  | "programmes"
  | "assessmentSetup"
  | "history"
  | "other";

const DATA_GROUPS: ReadonlyArray<{ id: DataGroupId; slugs: readonly string[] }> = [
  { id: "geography", slugs: ["states", "districts", "zones"] },
  { id: "schoolsClasses", slugs: ["schools", "classes", "subjects"] },
  { id: "people", slugs: ["teachers", "teacher-postings", "learners", "teacher-classes"] },
  { id: "mentorship", slugs: ["mentors", "mentor-pairings", "observation-cycles"] },
  {
    id: "teaching",
    slugs: [
      "sessions",
      "session-attendance",
      "assessments",
      "assessment-marks",
      "course-outlines",
      "outline-lessons",
      "resources",
      "resource-subjects",
    ],
  },
  {
    id: "training",
    slugs: ["phases", "terms", "rtt-attendance", "rtt-sessions", "rtt-subjects", "rtt-modules", "rtt-lessons", "rtt-readings"],
  },
  // Spec 172: who takes part (RTT or ASCEND), who delivers it, the tasks set,
  // and what completing it means.
  {
    id: "programmes",
    slugs: [
      "programmes",
      "cohorts",
      "programme-enrolments",
      "enrolment-phases",
      "completion-rules",
      "completion-rule-items",
      "ascend-participants",
      "assignments",
      "programme-staff",
      "session-staff",
      "certifications",
      "training-observations",
    ],
  },
  {
    id: "assessmentSetup",
    slugs: ["grading-scales", "grading-bands", "observation-rubrics", "rubric-criteria", "quizzes"],
  },
  { id: "history", slugs: ["approvals", "account-requests"] },
];

const groupOf = (slug: string): DataGroupId => DATA_GROUPS.find((g) => g.slugs.includes(slug))?.id ?? "other";

// One look for every row on the page: a tinted icon, the title over its
// subtitle, a chevron. On a phone the card padding, the gaps and the icon tile
// are smaller, so a title has room beside them.
const GROUP_CARD = "card p-3 max-[480px]:p-2";
const ROW = "gml-row-link flex items-center gap-3 rounded-md px-2 py-2 max-[480px]:gap-2";
const ROW_STYLE = { color: "var(--ink)", textDecoration: "none" } as const;
const ICON_BOX = "grid h-8 w-8 flex-none place-items-center rounded-lg max-[480px]:h-7 max-[480px]:w-7";
const ICON_BOX_STYLE = { background: "var(--teal-tint-2)", color: "var(--teal-deep)" } as const;
const SUBTITLE_STYLE = { color: "var(--slate-2)", overflowWrap: "anywhere" } as const;
const CHEVRON_STYLE = { color: "var(--slate-3)" } as const;
const GROUP_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] items-start gap-4";

export default async function AdminIndexPage() {
  const session = await requireRole(["programme_admin", "super_admin"]);
  // Gates and system settings are the super admin's; a card that would answer 403 is not shown.
  const isSuper = session.user.role === "super_admin";

  const entries = Object.entries(ADMIN_ENTITIES);

  // Spec 168 — surface programmeName + academicYear instead of the
  // hardcoded "Goldenmile RTT". The defaults below match the schema
  // defaults so an unbootstrapped DB still renders sensibly.
  const settings = await getSystemSettings();
  const programmeName = settings?.programmeName ?? "Goldenmile RTT";
  const academicYear = settings?.academicYear ?? "2026-27";
  const t = await getTranslations("admin");
  const tData = await getTranslations("adminData");
  // The commit this image was built from (docker/app.Dockerfile); administrators only, never on /api/health.
  const build = process.env.BUILD_COMMIT;
  const tBuild = await getTranslations("workbookAdmin");
  // Role names as the users page shows them, not the enum codes.
  const roleLabel = (role: string) => (t.has(`client.roles.${role}`) ? t(`client.roles.${role}`) : role);
  const groupLabel: Record<DataGroupId, string> = {
    geography: t("index.groups.geography"),
    schoolsClasses: t("index.groups.schoolsClasses"),
    people: t("index.groups.people"),
    mentorship: t("index.groups.mentorship"),
    teaching: t("index.groups.teaching"),
    training: t("index.groups.training"),
    programmes: t("index.groups.programmes"),
    assessmentSetup: t("index.groups.assessmentSetup"),
    history: t("index.groups.history"),
    other: t("index.groups.other"),
  };
  // A group shows only when it holds a registered table ("Other" is empty today).
  const dataGroups = [...DATA_GROUPS.map((g) => g.id), "other" as const].filter((id) =>
    entries.some(([slug]) => groupOf(slug) === id),
  );

  return (
    <div className="page-body">
      <header className="mb-6" data-testid="admin-home-header">
        <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t("index.eyebrow", { year: academicYear })}
        </div>
        <h1 className="text-2xl font-semibold" data-testid="admin-programme-name">
          {programmeName}
        </h1>
        <p className="text-sm text-neutral-500">
          {t("index.intro")}
        </p>
      </header>

      <section data-tour="admin-curriculum" className="mb-8" data-curriculum-links>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t("curriculum.title")}
        </h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href="/admin/curriculum" className="btn btn-sm">{t("curriculum.title")}</Link>
          <Link href="/admin/curriculum/completion" className="btn btn-sm btn-ghost">{t("curriculum.completionLink")}</Link>
        </div>
      </section>

      <section data-tour="admin-data" className="mb-8">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t("index.data")}
        </h2>
        <div className={GROUP_GRID}>
          {dataGroups.map((group) => (
            <div key={group} className={GROUP_CARD}>
              <h3 className="label px-2 pb-1">{groupLabel[group]}</h3>
              <ul className="divide-y divide-[var(--paper-2)]">
                {entries.map(([slug, entity]) => groupOf(slug) === group && (
                  <li key={slug}>
                    <Link
                      href={`/admin/data/${slug}`}
                      className={ROW}
                      style={ROW_STYLE}
                    >
                      <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                        <Icon name="table" size={16} stroke={1.7} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{entityLabel(tData, entity)}</span>
                        <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                          {t("index.entityMeta", { roles: entity.readRoles.map(roleLabel).join(", ") })}
                        </span>
                      </span>
                      <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                        <Icon name="chevRight" size={16} stroke={1.8} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section data-tour="admin-system">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t("index.system")}
        </h2>
        <div className={GROUP_GRID}>
          <div className={GROUP_CARD}>
            <h3 className="label px-2 pb-1">{t("index.groups.securityAudit")}</h3>
            <ul className="divide-y divide-[var(--paper-2)]">
              <li>
                <Link href="/admin/users" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="users" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.users.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.users.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              <li>
                <Link href="/admin/audit" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="clock" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.audit.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.audit.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              {isSuper ? (
              <li>
                <Link href="/admin/gates" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="lock" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.gates.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.gates.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              ) : null}
            </ul>
          </div>

          <div className={GROUP_CARD}>
            <h3 className="label px-2 pb-1">{t("index.groups.learningTools")}</h3>
            <ul className="divide-y divide-[var(--paper-2)]">
              {/* spec 172: the programmes (cohorts, completion, reports) and the ASCEND consent queue. */}
              <li>
                <Link href="/admin/programmes" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="layers" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.programmes.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.programmes.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              <li>
                <Link href="/admin/programmes/consent" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="checkSq" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.consent.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.consent.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              {/* Forms & quizzes shipped. This was still rendered as a greyed-out
                  dashed placeholder reading "Lands in spec 073" while /admin/forms
                  and /admin/quizzes were both fully implemented and linked from the
                  sidebar -- so the admin index told an administrator a working
                  feature did not exist yet. */}
              <li>
                <Link href="/admin/forms" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="checkSq" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.forms.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.forms.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              {/* Quizzes had NO link anywhere in the product. The only reference to
                  /admin/quizzes was from its own [id] page, which cannot be reached
                  with zero quizzes -- so the surface existed and was unreachable
                  except by typing the URL. */}
              <li>
                <Link href="/admin/quizzes" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="help" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.quizzes.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.quizzes.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              <li>
                <Link href="/admin/scorm" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="layers" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.scorm.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.scorm.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
            </ul>
          </div>

          <div className={GROUP_CARD}>
            <h3 className="label px-2 pb-1">{t("index.groups.mediaPipeline")}</h3>
            <ul className="divide-y divide-[var(--paper-2)]">
              <li>
                <Link href="/admin/transcode-jobs" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="video" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.transcodeJobs.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.transcodeJobs.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
              {/* /admin/whatsapp-log had no entry here at all, despite being the
                  operator surface for the programme's PRIMARY video ingest path. */}
              <li>
                <Link href="/admin/whatsapp-log" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="whatsapp" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.whatsappLog.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.whatsappLog.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
            </ul>
          </div>

          {isSuper ? (
          <div className={GROUP_CARD}>
            <h3 className="label px-2 pb-1">{t("index.system")}</h3>
            <ul className="divide-y divide-[var(--paper-2)]">
              <li>
                <Link href="/admin/system-settings" className={ROW} style={ROW_STYLE}>
                  <span className={ICON_BOX} style={ICON_BOX_STYLE}>
                    <Icon name="sliders" size={16} stroke={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("index.links.systemSettings.title")}</span>
                    <span className="block text-[12.5px]" style={SUBTITLE_STYLE}>
                      {t("index.links.systemSettings.hint")}
                    </span>
                  </span>
                  <span className="inline-flex flex-none" style={CHEVRON_STYLE}>
                    <Icon name="chevRight" size={16} stroke={1.8} />
                  </span>
                </Link>
              </li>
            </ul>
          </div>
          ) : null}
        </div>
        {build ? (
          <p data-build={build} className="mono mt-4 text-[12px]" style={SUBTITLE_STYLE}>
            {tBuild("build", { commit: build })}
          </p>
        ) : null}
      </section>
    </div>
  );
}
