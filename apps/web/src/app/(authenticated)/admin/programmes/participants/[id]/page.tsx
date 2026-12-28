// /admin/programmes/participants/[id] — one ASCEND participant (spec 172, AS-06):
// her profile, the login she signs in with (or the form that links one),
// her enrolments and the state of her consent form in each programme, with the
// form that uploads a paper consent for her (FLOW-6: no login, no way to send
// one herself). Her username and the one-time code that opens her login are
// here too (spec 175). Programme admins and super admins only. PERSONAL DATA: opening it is an audited read
// (`ascend_participants.view`, as the data table's is). The consent file is not
// served here; the consent page opens it, through /api/documents/[id].

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import {
  ascendParticipants,
  cohorts,
  districts,
  programmeEnrolments,
  programmes,
  schools,
  states,
  users,
  zones,
} from "@gml/db/schema";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { ConsentUpload } from "@/app/(authenticated)/programmes/consent-upload";
import { REF_OPTION_LIMIT } from "@/admin/references";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { signInCodeOf } from "@/lib/ascend/sign-in-codes";
import { recordAudit } from "@/lib/audit";
import { photoOn } from "@/lib/documents";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { currentConsent } from "@/lib/mel/survey";
import { completionStatus } from "@/lib/programmes/completion";
import { consents } from "@/lib/programmes/progress";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { linkLoginAction } from "./actions";
import { removePhotoAction } from "./photo-actions";
import { SignInCode } from "./SignInCode";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("ascendParticipant.metaTitle") };
}

const DONE = new Set(["linked"]);
const ERRORS = new Set(["invalid", "already_linked", "bad_login", "login_taken", "failed", "super_admin_only"]);

const labelText: React.CSSProperties = { fontSize: 11, color: "var(--ink-2)", fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.04em" };
const field: React.CSSProperties = {
  padding: "8px 10px",
  border: "1px solid var(--line-2)",
  borderRadius: "var(--r-2, 8px)",
  background: "var(--card-hi)",
  fontSize: 13,
  width: "100%",
};

/** One label and its value; the minmax(0, ...) column keeps a long address inside the card on a phone. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(96px, 36%) minmax(0, 1fr)", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)", overflowWrap: "anywhere" }}>
      <dt style={{ ...labelText, color: "var(--ink-3)", paddingTop: 2 }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 13 }}>{children ?? "—"}</dd>
    </div>
  );
}

export default async function AscendParticipantPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const { user: me } = await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const sp = await searchParams;
  const t = await getTranslations("admin");
  const tl = await getTranslations("adminData");
  const tc = await getTranslations("programmes.client.signInCode");
  const tp = await getTranslations("programmes.staffPhoto");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });

  const [p] = await db
    .select({
      userId: ascendParticipants.userId,
      username: ascendParticipants.accessId,
      fullName: ascendParticipants.fullName,
      photoFileId: ascendParticipants.photoFileId,
      hindiName: ascendParticipants.hindiName,
      phone: ascendParticipants.phone,
      institutionKind: ascendParticipants.institutionKind,
      institutionName: ascendParticipants.institutionName,
      designation: ascendParticipants.designation,
      designationDetail: ascendParticipants.designationDetail,
      roleJoinedYear: ascendParticipants.roleJoinedYear,
      expectedRetirementYear: ascendParticipants.expectedRetirementYear,
      leadershipYears: ascendParticipants.leadershipYears,
      language: ascendParticipants.preferredTrainingLanguage,
      active: ascendParticipants.active,
      school: schools.name,
      schoolCode: schools.code,
      zone: zones.name,
      district: districts.name,
      state: states.name,
      loginName: users.name,
      loginEmail: users.email,
      loginRole: users.role,
      loginActive: users.active,
      loginDeletedAt: users.deletedAt,
      loginLastSeenAt: users.lastSeenAt,
    })
    .from(ascendParticipants)
    .leftJoin(schools, eq(schools.id, ascendParticipants.schoolId))
    .leftJoin(zones, eq(zones.id, ascendParticipants.zoneId))
    .leftJoin(districts, eq(districts.id, ascendParticipants.districtId))
    .leftJoin(states, eq(states.id, ascendParticipants.stateId))
    .leftJoin(users, eq(users.id, ascendParticipants.userId))
    .where(eq(ascendParticipants.id, id))
    .limit(1);
  if (!p) notFound();

  // SM-9: a read of personal data is recorded. Fire-and-forget, as the data table's is.
  void recordAudit({
    action: "ascend_participants.view",
    entityType: "ascend_participant",
    entityId: id,
    metadata: { route: "/admin/programmes/participants/[id]" },
  });

  const [enrolments, logins] = await Promise.all([
    db
      .select({
        id: programmeEnrolments.id,
        programmeId: programmes.id,
        programme: programmes.name,
        cohortId: cohorts.id,
        cohort: cohorts.label,
        status: programmeEnrolments.status,
        enrolledOn: programmeEnrolments.enrolledOn,
        endedOn: programmeEnrolments.endedOn,
      })
      .from(programmeEnrolments)
      .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
      .innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId))
      .where(eq(programmeEnrolments.ascendParticipantId, id))
      .orderBy(desc(programmeEnrolments.enrolledOn), asc(programmes.name)),
    p.userId || me.role !== "super_admin"
      ? []
      : db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(
            and(
              isNull(users.deletedAt),
              eq(users.active, true),
              inArray(users.role, ASCEND_LOGIN_ROLES),
              notExists(db.select({ one: sql`1` }).from(ascendParticipants).where(eq(ascendParticipants.userId, users.id))),
            ),
          )
          .orderBy(asc(sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`))
          // One more than a list holds: past it, a box for the login's id, as the grid does (never a cut list).
          .limit(REF_OPTION_LIMIT + 1),
  ]);

  // Each enrolment's completion records, as the cohort page reads them (the database's rules: completion.ts).
  const completion = await completionStatus(db, enrolments.map((e) => e.id));
  const completionLines = (enrolmentId: string) => {
    const c = completion.get(enrolmentId);
    const records = [
      ...(c?.rules.flatMap((r) => (r.completion ? [{ ...r.completion, cycle: r.closesEnrolment ? null : r.label }] : [])) ?? []),
      ...(c?.noRule ? [{ ...c.noRule, cycle: null }] : []),
    ];
    return records.map((r) => (
      <div key={r.id} data-completion-id={r.id} data-method={r.method} style={{ fontSize: 12 }}>
        {/* A rule that does not close the enrolment (a cycle) is named first, as the cohort page heads its record. */}
        {r.cycle !== null ? <div style={{ fontWeight: 500 }}>{t("cohort.rule.heading", { rule: r.cycle })}</div> : null}
        <div style={{ color: "var(--lichen)" }}>
          {r.method === "auto"
            ? t("cohort.completion.auto", { date: day(r.completedOn) })
            : t("cohort.completion.admin", { date: day(r.completedOn), reason: r.reason ?? "" })}
        </div>
        {r.lapsedAt ? (
          <div role="alert" style={{ color: "var(--rust)" }}>
            {t("cohort.completion.lapsed", { date: r.lapsedAt.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }) })}
          </div>
        ) : null}
      </div>
    ));
  };

  const done = sp.done && DONE.has(sp.done) ? sp.done : null;
  const error = sp.error && ERRORS.has(sp.error) ? sp.error : null;
  const tCol = (key: string) => tl(`entities.ascend-participants.columns.${key}`);
  const tField = (key: string) => tl(`entities.ascend-participants.fields.${key}`);
  // Her consent in each programme she is enrolled in, by the rule every other screen reads (progress.ts consents():
  // the programme's own form, else the general one; a withdrawn, erased or replaced form is none).
  const enrolled = [...new Map(enrolments.map((e) => [e.programmeId, e.programme])).entries()].map(([programmeId, name]) => ({ id: programmeId, name }));
  const consentOf = await consents(db, [id], enrolled.map((e) => e.id));
  const consentIn = (programmeId: string) => consentOf.get(`${id}:${programmeId}`)?.state ?? "none";
  // An upload is offered where there is no valid form: none, or a rejected one.
  const uploadable = enrolled.filter((e) => ["none", "rejected"].includes(consentIn(e.id)));
  // Her photo, while photos are switched on and her consent stands: the rule of the address that serves it (lib/documents.ts).
  const photo = p.photoFileId && photoOn() && (await currentConsent(db, id, false)) ? `/api/documents/${p.photoFileId}` : null;
  // The code that opens her login: which kind this administrator may give now, and how the last one stands.
  const signIn = p.userId ? await signInCodeOf(id) : null;
  const may = signIn?.may === "renewal" && me.role !== "super_admin" ? null : (signIn?.may ?? null);
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const consentChip = (state: string) => <span className="chip">{state === "none" ? t("ascendParticipant.consent.none") : t(`consent.status.${state}`)}</span>;

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("cohort.back")}</Link>
        <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-3)" }}>{t("ascendParticipant.eyebrow")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>
          {p.fullName}
          {p.hindiName ? (
            <span className="deva" style={{ fontFamily: "var(--deva)", fontSize: 18, color: "var(--ink-3)", fontWeight: 400, marginLeft: 10 }}>{p.hindiName}</span>
          ) : null}
        </h1>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {done ? <p role="status" style={{ margin: 0, fontSize: 12, color: "var(--lichen)" }}>{t(`ascendParticipant.done.${done}`)}</p> : null}
        {error ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{t(`ascendParticipant.error.${error}`)}</p> : null}

        <section data-tour="participant-profile" className="card" data-section="profile" style={{ padding: 14 }}>
          <h2 className="label">{t("ascendParticipant.profile")}</h2>
          {photo ? (
            <form action={removePhotoAction} data-photo style={{ marginTop: 8, display: "grid", gap: 8, justifyItems: "start" }}>
              {/* Behind a sign-in: next/image would keep a copy of it. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo} alt={tp("alt", { name: p.fullName })} width={120} style={{ height: "auto", borderRadius: "var(--r-2)" }} />
              <input type="hidden" name="participantId" value={id} />
              <SubmitButton className="btn btn-sm">{tp("remove")}</SubmitButton>
            </form>
          ) : null}
          <dl style={{ margin: "8px 0 0" }}>
            <Row label={tCol("phone")}>{p.phone ? <span className="mono" style={{ fontSize: 12 }}>{p.phone}</span> : null}</Row>
            <Row label={tCol("institutionKind")}>{tl(`entities.ascend-participants.enum.institutionKind.${p.institutionKind}`)}</Row>
            {p.school ? <Row label={tCol("schoolId")}>{p.school} ({p.schoolCode})</Row> : null}
            {p.institutionName ? <Row label={tCol("institutionName")}>{p.institutionName}</Row> : null}
            <Row label={tCol("zoneId")}>{p.zone}</Row>
            <Row label={tCol("districtId")}>{p.district}</Row>
            <Row label={tCol("stateId")}>{p.state}</Row>
            <Row label={tCol("designation")}>{[p.designation, p.designationDetail].filter(Boolean).join(" · ") || null}</Row>
            <Row label={tField("roleJoinedYear")}>{p.roleJoinedYear}</Row>
            <Row label={tField("expectedRetirementYear")}>{p.expectedRetirementYear}</Row>
            <Row label={tField("leadershipYears")}>{p.leadershipYears}</Row>
            <Row label={tField("preferredTrainingLanguage")}>{p.language ? tl(`entities.ascend-participants.enum.preferredTrainingLanguage.${p.language}`) : null}</Row>
            <Row label={tCol("active")}>{t(p.active ? "ascendParticipant.yes" : "ascendParticipant.no")}</Row>
          </dl>
        </section>

        <section data-tour="participant-login" className="card" data-section="login" style={{ padding: 14, display: "grid", gap: 8 }}>
          <h2 className="label">{t("ascendParticipant.login.title")}</h2>
          {p.userId ? (
            <>
              <dl style={{ margin: 0 }}>
                <Row label={t("ascendParticipant.login.name")}>{p.loginName || null}</Row>
                <Row label={t("ascendParticipant.login.email")}>{p.loginEmail}</Row>
                <Row label={tc("username")}>{p.username ? <span className="mono">{p.username}</span> : may ? tc("usernameLater") : null}</Row>
              </dl>
              {/* The link was valid when made; the account may have been closed or re-roled since. */}
              <p style={{ margin: 0, display: "flex", gap: 6, flexWrap: "wrap" }} data-testid="login-problems">
                {p.loginDeletedAt ? <span className="chip">{t("ascendParticipant.login.problem.deleted")}</span> : null}
                {p.loginActive === false ? <span className="chip">{t("ascendParticipant.login.problem.inactive")}</span> : null}
                {p.loginRole && !ASCEND_LOGIN_ROLES.includes(p.loginRole) ? <span className="chip">{t("ascendParticipant.login.problem.wrongRole")}</span> : null}
              </p>
              {/* A login made by onboarding has no password anyone knows until she chooses one with a code. A login that gets no
                  code (a teacher's) is handed over with a password set on Users (AP-I). */}
              {p.loginLastSeenAt === null ? (
                <p style={{ margin: 0, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }} data-testid="login-never-signed-in">
                  <span className="chip">{t("ascendParticipant.login.neverSignedIn")}</span>
                  {!signIn || signIn.why === "not_simple" ? <Link href="/admin/users" style={{ fontSize: 12 }}>{t("ascendParticipant.login.setPassword")}</Link> : null}
                </p>
              ) : null}
              <div data-section="sign-in-code" data-state={signIn?.code?.state} style={{ display: "grid", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                <h3 style={{ fontWeight: 500, fontSize: 13 }}>{tc("title")}</h3>
                {signIn?.code ? <p style={{ margin: 0, fontSize: 13 }}>{tc(`state.${signIn.code.state}`, { date: when(signIn.code.at) })}</p> : null}
                {may ? null : <p style={{ margin: 0, fontSize: 13 }}>{tc(`why.${signIn?.why ?? "unknown"}`)}</p>}
                <SignInCode participantId={id} may={may} mayCancel={signIn?.code?.state === "open" && (me.role === "super_admin" || signIn.code.issuedBy === me.id)} />
              </div>
            </>
          ) : (
            <>
              <p style={{ margin: 0, fontSize: 13 }}>{t("ascendParticipant.login.none")}</p>
              {me.role !== "super_admin" ? (
                <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("ascendParticipant.error.super_admin_only")}</p>
              ) : logins.length ? (
                <form action={linkLoginAction} style={{ display: "grid", gap: 8 }}>
                  <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("ascendParticipant.login.help")}</p>
                  <input type="hidden" name="participantId" value={id} />
                  <label style={{ display: "grid", gap: 4 }}>
                    <span style={labelText}>{t("ascendParticipant.login.pick")}</span>
                    {logins.length > REF_OPTION_LIMIT ? (
                      <>
                        <input name="userId" required style={field} autoComplete="off" />
                        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("ascendParticipant.login.tooMany")}</span>
                      </>
                    ) : (
                      <select name="userId" required defaultValue="" style={field}>
                        <option value="" disabled>{t("ascendParticipant.login.choose")}</option>
                        {logins.map((l) => (
                          <option key={l.id} value={l.id}>{l.name ? `${l.name} <${l.email}>` : l.email}</option>
                        ))}
                      </select>
                    )}
                  </label>
                  <div>
                    <SubmitButton className="btn btn-sm btn-primary">{t("ascendParticipant.login.submit")}</SubmitButton>
                  </div>
                </form>
              ) : (
                <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("ascendParticipant.login.noneFree")}</p>
              )}
            </>
          )}
        </section>

        <section data-tour="participant-enrolments" className="card" data-section="enrolments">
          <h2 className="label" style={{ padding: "12px 14px 0" }}>{t("ascendParticipant.enrolments.title")}</h2>
          {enrolments.length ? (
            <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
              {enrolments.map((e, i) => (
                <li key={e.id} data-enrolment-id={e.id} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "grid", gap: 4 }}>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                    <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{e.programme}</span>
                    <Link href={`/admin/programmes/cohorts/${e.cohortId}`} style={{ fontWeight: 500, fontSize: 13 }}>{e.cohort}</Link>
                    <span className="chip">{t(`cohort.status.${e.status}`)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                    {t("ascendParticipant.enrolments.enrolledOn", { date: day(e.enrolledOn) })}
                    {e.endedOn ? ` · ${t("ascendParticipant.enrolments.endedOn", { date: day(e.endedOn) })}` : null}
                  </div>
                  {completionLines(e.id)}
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ margin: 0, padding: "8px 14px 12px", fontSize: 13, color: "var(--ink-3)" }}>{t("ascendParticipant.enrolments.none")}</p>
          )}
        </section>

        <section data-tour="participant-consent" className="card" data-section="consent" style={{ padding: 14, display: "grid", gap: 8 }}>
          <h2 className="label">{t("ascendParticipant.consent.title")}</h2>
          {enrolled.length ? (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
              {enrolled.map((e) => (
                <li key={e.id} data-programme-id={e.id} data-consent={consentIn(e.id)} style={{ fontSize: 13, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                  <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{e.name}</span>
                  {consentChip(consentIn(e.id))}
                </li>
              ))}
            </ul>
          ) : (
            <p data-consent="none" style={{ margin: 0, fontSize: 13 }}>{consentChip("none")}</p>
          )}
          <Link href="/admin/programmes/consent" style={{ fontSize: 13 }}>{t("ascendParticipant.consent.review")}</Link>
          {uploadable.length ? (
            <div data-section="consent-upload" style={{ display: "grid", gap: 6, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
              <h3 style={{ fontWeight: 500, fontSize: 13 }}>{t("ascendParticipant.consent.uploadTitle")}</h3>
              <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("ascendParticipant.consent.uploadHelp")}</p>
              {/* Keyed by the choices: after an upload the programme it was for drops out of them. */}
              <ConsentUpload key={uploadable.map((e) => e.id).join()} participantId={id} programmes={uploadable} />
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
