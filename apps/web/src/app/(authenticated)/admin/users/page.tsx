// /admin/users — account administration.
//
// Closes the launch blocker that there was NO WAY TO CREATE A USER. The only
// `insert(users)` anywhere in the repository was the super-admin bootstrap in
// seed.ts; README-IT answered the onboarding question with a raw `psql UPDATE`.
// Teachers, who are the entire audience, could not be given accounts.
//
// Also surfaces the people who have programme data but no login -- teachers and
// mentors whose `user_id` is null. That list is the actual onboarding backlog,
// and without it the roster and the account list drift apart silently.

import { desc, eq, isNotNull, isNull, and } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ascendParticipants, users, teachers, mentors } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { auth } from "@/auth";
import { recordAudit } from "@/lib/audit";
import type { RoleName } from "@gml/shared/auth/roles";
import { CreateUserForm } from "./create-user-form";
import { UserRow } from "./user-row";
import { MembershipPanel } from "./membership-panel";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { assignableCohorts, membershipSummaries, unlinkedProfiles } from "@/lib/mel/membership";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("users");

export const dynamic = "force-dynamic";

// Copy is in the admin namespace (users.*). Role names are client.roles.*,
// shared with the create form and the row's role picker (client components).

export default async function AdminUsersPage() {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("admin");
  const session = await auth();
  const actorId = session?.user.id ?? "";
  const actorRole = (session?.user.role ?? "member") as RoleName;

  // SM-9: opening a surface that lists every account email is itself worth
  // recording, for the same reason the bulk PII exports are.
  void recordAudit({ action: "admin.user.surface_viewed", entityType: "user" });

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      active: users.active,
      phone: users.phone,
      lastSeenAt: users.lastSeenAt,
      createdAt: users.createdAt,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .orderBy(desc(users.createdAt));

  // The onboarding backlog: programme records with nobody attached.
  // `teachers` names the column fullName; `mentors` names it name. Only ACTIVE
  // records are offered: a retired teacher does not need a login, and listing
  // them would bury the people who do.
  const [unlinkedTeachers, unlinkedMentors] = await Promise.all([
    db
      .select({ id: teachers.id, name: teachers.fullName })
      .from(teachers)
      .where(and(isNull(teachers.userId), eq(teachers.active, true)))
      .orderBy(teachers.fullName)
      .limit(500),
    db
      .select({ id: mentors.id, name: mentors.name })
      .from(mentors)
      .where(isNull(mentors.userId))
      .orderBy(mentors.name)
      .limit(500),
  ]);

  // Programme membership is the Super Admin's to manage (MEL M1); a programme admin sees the page as before.
  const showMembership = actorRole === "super_admin";
  const [summaries, membershipCohorts, profiles] = showMembership
    ? await Promise.all([membershipSummaries(db, rows.map((r) => r.id)), assignableCohorts(db), unlinkedProfiles(db)])
    : [null, [], []];

  // A programme admin is told which logins only a Super Admin opens (spec 175, D2); the actions decide.
  const ascendLogins = new Set(
    showMembership ? [] : (await db.select({ userId: ascendParticipants.userId }).from(ascendParticipants).where(isNotNull(ascendParticipants.userId))).map((p) => p.userId),
  );

  const activeCount = rows.filter((r) => r.active && !r.deletedAt).length;

  return (
    <div style={{ padding: "24px 28px", maxWidth: 1100 }}>
      <header style={{ marginBottom: 20 }}>
        <div className="label">{t("users.eyebrow")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{t("users.title")}</h1>
        <p style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6, lineHeight: 1.5 }}>
          {t("users.summary", { active: activeCount, total: rows.length })}
        </p>
      </header>

      <section
        data-tour="users-create"
        style={{
          border: "1px solid var(--line)",
          borderRadius: "var(--r-2, 8px)",
          padding: 18,
          marginBottom: 28,
          background: "var(--card)",
        }}
      >
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>{t("users.createHeading")}</h2>
        <CreateUserForm
          actorRole={actorRole}
          unlinkedTeachers={unlinkedTeachers}
          unlinkedMentors={unlinkedMentors}
        />
      </section>

      <section>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>{t("users.allHeading")}</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((u) => (
            <UserRow
              key={u.id}
              user={{
                id: u.id,
                email: u.email,
                name: u.name,
                role: u.role as RoleName,
                active: u.active,
                phone: u.phone,
                deleted: u.deletedAt !== null,
                lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
              }}
              roleLabel={t.has(`client.roles.${u.role}`) ? t(`client.roles.${u.role}`) : u.role}
              actorRole={actorRole}
              isSelf={u.id === actorId}
              ascendLogin={ascendLogins.has(u.id)}
            >
              {summaries && summaries.get(u.id) && (ASCEND_LOGIN_ROLES.includes(u.role as RoleName) || summaries.get(u.id)!.ascend) ? (
                <MembershipPanel
                  userId={u.id}
                  name={u.name ?? u.email}
                  roleLabel={t.has(`client.roles.${u.role}`) ? t(`client.roles.${u.role}`) : u.role}
                  eligible={u.active && !u.deletedAt && ASCEND_LOGIN_ROLES.includes(u.role as RoleName)}
                  summary={summaries.get(u.id)!}
                  cohorts={membershipCohorts.map((c) => ({ id: c.id, label: c.label }))}
                  profiles={profiles}
                />
              ) : null}
            </UserRow>
          ))}
        </div>
      </section>

      {unlinkedTeachers.length + unlinkedMentors.length > 0 ? (
        <section data-tour="users-awaiting" style={{ marginTop: 28 }}>
          <h2 style={{ fontSize: 15, marginBottom: 6 }}>{t("users.awaitingHeading")}</h2>
          <p style={{ fontSize: 12, color: "var(--ink-3)", marginBottom: 10, lineHeight: 1.5 }}>
            {t("users.awaitingHelp")}
          </p>
          <p style={{ fontSize: 13 }}>
            {t("users.awaitingCount", { teachers: unlinkedTeachers.length, mentors: unlinkedMentors.length })}
          </p>
        </section>
      ) : null}
    </div>
  );
}
