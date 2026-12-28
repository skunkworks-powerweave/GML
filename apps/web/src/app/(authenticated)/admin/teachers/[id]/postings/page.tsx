// /admin/teachers/[id]/postings -- a teacher's posting history and the three
// things an administrator does to it (spec 172 RT-04): transfer her to another
// school, correct a current school that was recorded wrongly, add an earlier
// posting the history lacks. teachers.school_id is the current school and the
// open posting always equals it (lib/teachers/postings.ts); the forms post to
// ./actions.ts, which audits each change in its own transaction and comes back
// here with ?done= or ?error= (fixed codes, listed below, never text).
// Years only (BD-2): a posting has a start and an end year, and NULL start
// means "years to be confirmed". The RTT subjects she started before a move
// stay open to her (AP-B); a card lists them (lib/rtt/scope.ts keptRttSubjects).

import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { asc, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { districts, schools, teachers, zones } from "@gml/db/schema";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { keptRttSubjects } from "@/lib/rtt/scope";
import { postingHistory, postingYearOptions } from "@/lib/teachers/postings";
import { addEarlierAction, correctAction, transferAction } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { ConfirmKey } from "@/components/ui/ConfirmDialog";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("postings");

export const dynamic = "force-dynamic";

const DONE = ["transferred", "corrected", "added"];
const ERRORS = ["notFound", "sameSchool", "years", "overlap", "invalid", "failed"];
const SOURCES = ["backfill", "auto", "transfer", "admin"];

const field: React.CSSProperties = {
  padding: "8px 10px",
  border: "1px solid var(--line-2)",
  borderRadius: "var(--r-2, 8px)",
  background: "var(--card-hi)",
  fontSize: 13,
  width: "100%",
};
const labelText: React.CSSProperties = {
  fontSize: 11,
  color: "var(--ink-2)",
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};
const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 };

type Option = { id: string; label: string };

function Select({ name, label, children, required = true }: { name: string; label: string; children: React.ReactNode; required?: boolean }) {
  return (
    <label style={{ display: "grid", gap: 4 }}>
      <span style={labelText}>{label}</span>
      <select name={name} required={required} defaultValue="" style={field}>
        {children}
      </select>
    </label>
  );
}

function Card({ tour, title, help, action, teacherId, children, submit, ask }: {
  tour: string;
  title: string;
  help: string;
  action: (formData: FormData) => Promise<void>;
  teacherId: string;
  children: React.ReactNode;
  submit: string;
  ask?: ConfirmKey;
}) {
  return (
    <section className="card card-hi" style={{ padding: 14 }} data-tour={tour}>
      <h2 style={{ fontWeight: 600, fontSize: 14 }}>{title}</h2>
      <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "4px 0 12px" }}>{help}</p>
      <form action={action} style={{ display: "grid", gap: 12 }}>
        <input type="hidden" name="teacherId" value={teacherId} />
        {children}
        <div>
          <SubmitButton action={ask} className="btn btn-sm">
            {submit}
          </SubmitButton>
        </div>
      </form>
    </section>
  );
}

export default async function TeacherPostingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string | string[]; error?: string | string[] }>;
}) {
  await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const sp = await searchParams;
  const t = await getTranslations("admin.teacherPostings");

  const [teacher] = await db
    .select({ name: teachers.fullName, schoolId: teachers.schoolId })
    .from(teachers)
    .where(eq(teachers.id, id))
    .limit(1);
  if (!teacher) notFound();

  const [history, schoolRows, kept] = await Promise.all([
    postingHistory(db, id),
    db
      .select({ id: schools.id, name: schools.name, code: schools.code, zone: zones.name, district: districts.name })
      .from(schools)
      .innerJoin(zones, eq(zones.id, schools.zoneId))
      .innerJoin(districts, eq(districts.id, zones.districtId))
      .orderBy(asc(districts.name), asc(zones.name), asc(schools.name)),
    keptRttSubjects(db, id),
  ]);
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const options: Option[] = schoolRows.map((s) => ({ id: s.id, label: `${s.name} (${s.code}) · ${s.zone} · ${s.district}` }));
  const elsewhere = options.filter((o) => o.id !== teacher.schoolId);
  const current = schoolRows.find((s) => s.id === teacher.schoolId);
  const years = postingYearOptions();
  const endedYears = postingYearOptions(new Date(), { ended: true });

  // ?done= and ?error= are looked up in fixed lists: nothing from the URL is shown.
  const done = typeof sp.done === "string" && DONE.includes(sp.done) ? sp.done : null;
  const error = typeof sp.error === "string" && ERRORS.includes(sp.error) ? sp.error : null;

  const schoolOptions = (list: Option[]) => (
    <>
      <option value="" disabled>
        {t("choose")}
      </option>
      {list.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </>
  );
  const yearOptions = (blankLabel: string, blankDisabled: boolean, list = years) => (
    <>
      <option value="" disabled={blankDisabled}>
        {blankLabel}
      </option>
      {list.map((y) => (
        <option key={y} value={y}>
          {y}
        </option>
      ))}
    </>
  );

  return (
    <div style={{ padding: "24px 28px", maxWidth: 1100, display: "grid", gap: 16 }}>
      <header>
        <div className="label">{t("eyebrow")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{teacher.name}</h1>
        <p style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6, lineHeight: 1.5 }}>
          {t("intro", { school: current ? `${current.name} (${current.code})` : "—" })}
        </p>
        <p style={{ fontSize: 12, marginTop: 6, display: "flex", gap: 14, flexWrap: "wrap" }}>
          <Link href={`/repo/teacher/${id}`} style={{ color: "var(--indigo)" }}>
            {t("openProfile")}
          </Link>
          <Link href="/admin/data/teacher-postings" style={{ color: "var(--indigo)" }}>
            {t("dataTable")}
          </Link>
        </p>
      </header>

      {error ? (
        <p role="alert" style={{ color: "var(--danger, #b91c1c)", fontSize: 13 }}>
          {t(`errors.${error}`)}
        </p>
      ) : done ? (
        <p role="status" style={{ color: "var(--ok-ink, #047857)", fontSize: 13 }}>
          {t(`done.${done}`)}
        </p>
      ) : null}

      <section data-tour="posting-history" className="card card-hi" style={{ overflowX: "auto" }} tabIndex={0}>
        <div style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)", fontWeight: 600, fontSize: 13 }}>
          {t("historyTitle")}
        </div>
        {history.length === 0 ? (
          <p style={{ padding: 24, fontSize: 13, color: "var(--ink-3)", textAlign: "center", margin: 0 }}>{t("empty")}</p>
        ) : (
          <table className="t">
            <thead>
              <tr>
                <th>{t("col.school")}</th>
                <th>{t("col.place")}</th>
                <th>{t("col.years")}</th>
                <th>{t("col.source")}</th>
              </tr>
            </thead>
            <tbody>
              {history.map((p) => (
                <tr key={p.id}>
                  <td>{p.schoolName}</td>
                  <td>
                    {p.zoneName} · {p.districtName}
                  </td>
                  <td>
                    <span className="mono">
                      {p.startYear ?? "?"}–{p.endYear ?? t("present")}
                    </span>{" "}
                    {p.startYear == null ? <span className="chip">{t("toConfirm")}</span> : null}
                  </td>
                  <td>{SOURCES.includes(p.source) ? t(`source.${p.source}`) : p.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {kept.length > 0 ? (
        <section className="card card-hi" style={{ padding: 14 }} data-testid="kept-learning">
          <h2 style={{ fontWeight: 600, fontSize: 14 }}>{t("kept.title")}</h2>
          <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "4px 0 12px" }}>{t("kept.intro")}</p>
          <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, fontSize: 13 }}>
            {kept.map((s) => (
              <li key={s.id}>
                {t("kept.item", {
                  subject: s.name,
                  date: s.firstAt.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }),
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Card ask="transfer" tour="posting-transfer" title={t("transfer.title")} help={t("transfer.help")} action={transferAction} teacherId={id} submit={t("transfer.submit")}>
        <div style={grid}>
          <Select name="toSchoolId" label={t("transfer.toSchool")}>
            {schoolOptions(elsewhere)}
          </Select>
          <Select name="leftYear" label={t("transfer.leftYear")}>
            {yearOptions(t("chooseYear"), true)}
          </Select>
          <Select name="startYear" label={t("transfer.startYear")}>
            {yearOptions(t("chooseYear"), true)}
          </Select>
          <Select name="currentStartYear" label={t("transfer.currentStartYear")} required={false}>
            {yearOptions(t("transfer.keepAsRecorded"), false)}
          </Select>
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" name="removeClassLinks" value="1" />
          {t("transfer.removeClassLinks")}
        </label>
      </Card>

      <Card ask="correctSchool" tour="posting-correct" title={t("correct.title")} help={t("correct.help")} action={correctAction} teacherId={id} submit={t("correct.submit")}>
        <div style={grid}>
          <Select name="schoolId" label={t("correct.school")}>
            {schoolOptions(elsewhere)}
          </Select>
        </div>
      </Card>

      <Card tour="posting-earlier" title={t("earlier.title")} help={t("earlier.help")} action={addEarlierAction} teacherId={id} submit={t("earlier.submit")}>
        <div style={grid}>
          <Select name="schoolId" label={t("earlier.school")}>
            {schoolOptions(options)}
          </Select>
          <Select name="startYear" label={t("earlier.startYear")} required={false}>
            {yearOptions(t("earlier.notKnown"), false, endedYears)}
          </Select>
          <Select name="endYear" label={t("earlier.endYear")}>
            {yearOptions(t("chooseYear"), true, endedYears)}
          </Select>
        </div>
      </Card>
    </div>
  );
}
