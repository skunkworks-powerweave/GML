// /admin/programmes/workbook/media -- the rights record of each video, file, text and link the workbook may show
// (spec 174; plan D2, D6): approve, allow on phones, captions, chapters, transcript, and stop using it. ?id=
// opens one record. Programme admins and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { TAP, TYPED } from "@/components/workbook/content";
import { SubmitButton } from "@/components/SubmitButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { mediaList, mediaSources } from "@/lib/workbook/admin-view";
import type { Chapter, Cue } from "@/lib/workbook/media";
import { addMediaAction, approveMediaAction, captionsAction, chaptersAction, offlineAction, transcriptAction, withdrawMediaAction } from "../actions";
import { chapterLines } from "../chapters";
import { FileUpload } from "./file-upload";
import { CARD, CONTROL, FIELD, H2, NOTE, one, Result, ROW, WRAP, type SearchParams } from "../ui";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("meta.media") };
}

const BASE = "/admin/programmes/workbook";
/** The refusals of /api/documents that have words of their own here. */
const UPLOAD_ERRORS = ["forbidden", "invalid", "no_file", "too_large", "unsupported", "truncated", "location", "storage", "rate_limited", "failed"] as const;
const KINDS = ["video", "file", "text", "link"] as const;
const KIND_LABEL = { video: "media.kindVideo", file: "media.kindFile", text: "media.kindText", link: "media.kindLink" } as const;
const STATE_LABEL = { pending: "media.pending", approved: "media.approved", withdrawn: "media.withdrawnState" } as const;
const TONE = { pending: "amber", approved: "green", withdrawn: "red" } as const;
/** Language names in their own script, the same in every interface language. */
const LANGUAGES = [
  ["en", "English"],
  ["hi", "हिन्दी"],
  ["bo", "བོད་ཡིག"],
] as const;

export default async function WorkbookMediaPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const sp = await searchParams;
  const t = await getTranslations("workbookAdmin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const [list, sources] = await Promise.all([mediaList(db), mediaSources(db)]);
  const media = list.find((m) => m.id === one(sp, "id"));
  const submit = { minHeight: 44 } as const;

  const hidden = <input type="hidden" name="mediaId" value={media?.id ?? ""} />;
  const text = (name: string, label: string, value = "", required = false, max = 500) => (
    <label style={{ ...FIELD, flex: "1 1 220px" }}>
      {label}
      <input className="text" name={name} defaultValue={value} required={required} maxLength={max} style={CONTROL} />
    </label>
  );
  const sourceOption = (x: { id: string; name: string | null; createdAt: Date }) => (
    <option key={x.id} value={x.id}>
      {[x.name, x.createdAt.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE })].filter(Boolean).join(" · ")}
    </option>
  );

  const record = () => {
    if (!media) return null;
    const video = media.kind === "video";
    const captions = (media.captions ?? {}) as Partial<Record<string, Cue[]>>;
    const transcript = (media.transcript ?? {}) as Partial<Record<string, string>>;
    return (
      <section className="card card-hi" style={CARD} id="record">
        <h2 style={H2}>
          {media.title} <StatusChip tone={TONE[media.rightsStatus as keyof typeof TONE]}>{t(STATE_LABEL[media.rightsStatus as keyof typeof STATE_LABEL])}</StatusChip>
        </h2>
        {media.kind === "file" && media.rightsStatus !== "withdrawn" ? (
          // Before approving, she sees what she approves.
          <a href={`/api/workbook/file/${media.id}`} target="_blank" rel="noopener noreferrer" style={TAP}>
            {t("media.openFile")}
          </a>
        ) : null}
        {media.rightsStatus === "withdrawn" ? (
          <p style={{ margin: 0 }}>{t("media.withdrawnOn", { date: media.withdrawnAt!.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }), reason: media.withdrawnReason ?? "" })}</p>
        ) : (
          <>
            <form action={approveMediaAction} style={ROW}>
              {hidden}
              {text("attribution", t("media.attribution"), media.attribution ?? "", true)}
              {text("licence", t("media.licence"), media.licence ?? "", true, 200)}
              {text("rightsNote", t("media.note"), media.rightsNote ?? "", false, 2000)}
              <SubmitButton className="btn btn-primary" style={submit}>
                {t("media.approve")}
              </SubmitButton>
            </form>
            {media.rightsStatus === "approved" ? (
              <form action={offlineAction}>
                {hidden}
                <input type="hidden" name="allowed" value={media.offlineAllowed ? "no" : "yes"} />
                <SubmitButton className="btn" style={submit}>
                  {t(media.offlineAllowed ? "media.stopOffline" : "media.allowOffline")}
                </SubmitButton>
              </form>
            ) : null}
            {video ? (
              <>
                <h3 style={{ margin: 0, fontSize: 14 }}>{t("media.captions")}</h3>
                <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
                  {LANGUAGES.map(([id, name]) => (
                    <li key={id}>
                      <span lang={id}>{name}</span>: {t("media.captionsNow", { count: captions[id]?.length ?? 0 })}
                    </li>
                  ))}
                </ul>
                <form action={captionsAction} style={ROW}>
                  {hidden}
                  <label style={FIELD}>
                    {t("media.language")}
                    <select className="text" name="language" style={CONTROL}>
                      {LANGUAGES.map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={FIELD}>
                    {t("media.captionsFile")}
                    <input type="file" name="file" accept=".vtt,text/vtt" style={{ ...CONTROL, width: "100%" }} />
                  </label>
                  <label style={{ ...FIELD, flex: "1 1 220px" }}>
                    {t("media.captionsText")}
                    <textarea className="text" name="vtt" rows={3} />
                  </label>
                  <label style={{ ...TAP, gap: 8, fontSize: 13 }}>
                    <input type="checkbox" name="remove" value="yes" />
                    {t("media.removeCaptions")}
                  </label>
                  <SubmitButton className="btn" style={submit}>
                    {t("media.saveCaptions")}
                  </SubmitButton>
                </form>
                <form action={chaptersAction} style={{ display: "grid", gap: 6, justifyItems: "start" }}>
                  {hidden}
                  <label style={{ ...FIELD, justifySelf: "stretch" }}>
                    {t("media.chapters")}
                    <textarea className="text" name="chapters" rows={4} defaultValue={chapterLines((media.chapters ?? []) as Chapter[])} />
                    <span>{t("media.chaptersHelp")}</span>
                  </label>
                  <SubmitButton className="btn" style={submit}>
                    {t("media.saveChapters")}
                  </SubmitButton>
                </form>
                {LANGUAGES.map(([id, name]) => (
                  <form key={id} action={transcriptAction} style={{ display: "grid", gap: 6, justifyItems: "start" }}>
                    {hidden}
                    <input type="hidden" name="language" value={id} />
                    <label style={{ ...FIELD, justifySelf: "stretch" }}>
                      <span>
                        {t("media.transcript")} (<span lang={id}>{name}</span>)
                      </span>
                      <textarea className="text" name="text" lang={id} rows={3} defaultValue={transcript[id] ?? ""} />
                    </label>
                    <SubmitButton className="btn btn-sm" style={submit}>
                      {t("media.saveTranscript")}
                    </SubmitButton>
                  </form>
                ))}
              </>
            ) : null}
            <form action={withdrawMediaAction} style={{ ...ROW, borderTop: "1px solid var(--line-2)", paddingTop: 10 }} data-tour="workbook-withdraw">
              {hidden}
              {text("reason", t("release.reason"), "", true, 240)}
              <SubmitButton className="btn" style={submit} action="workbookWithdraw">
                {t("media.withdraw")}
              </SubmitButton>
              <p style={{ ...NOTE, flexBasis: "100%" }}>{t("media.withdrawHelp")}</p>
            </form>
          </>
        )}
        {media.rightsStatus === "withdrawn" && media.attribution ? <p style={TYPED}>{media.attribution}</p> : null}
      </section>
    );
  };

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href={BASE} style={TAP}>
            {t("media.back")}
          </Link>
        }
        title={t("media.title")}
        subtitle={t("media.intro")}
      />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        <Result params={sp} />
        {record()}
        {!list.length ? (
          <EmptyState icon="film" title={t("media.empty")} />
        ) : (
          <div className="card" style={{ ...WRAP, padding: 0 }} data-tour="workbook-media-list">
            <table className="t">
              <thead>
                <tr>
                  <th scope="col">{t("media.name")}</th>
                  <th scope="col">{t("media.kind")}</th>
                  <th scope="col">{t("media.rights")}</th>
                  <th scope="col">{t("media.offlineColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((m) => (
                  <tr key={m.id}>
                    <th scope="row" style={{ fontWeight: 400 }}>
                      <Link href={`${BASE}/media?id=${m.id}`} style={TAP} aria-label={t("media.open", { title: m.title })}>
                        {m.title}
                      </Link>
                      <div style={NOTE}>{t("media.usedBy", { count: m.used })}</div>
                    </th>
                    <td>{t(KIND_LABEL[m.kind as keyof typeof KIND_LABEL])}</td>
                    <td>
                      <StatusChip tone={TONE[m.rightsStatus as keyof typeof TONE]}>{t(STATE_LABEL[m.rightsStatus as keyof typeof STATE_LABEL])}</StatusChip>
                    </td>
                    <td>{t(m.offlineAllowed ? "media.yes" : "media.no")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <FileUpload
          words={{
            heading: t("media.upload"),
            file: t("media.uploadFile"),
            title: t("media.name"),
            attribution: t("media.attribution"),
            licence: t("media.licence"),
            note: t("media.note"),
            add: t("media.uploadButton"),
            adding: t("media.uploading"),
            errors: Object.fromEntries(UPLOAD_ERRORS.map((code) => [code, t(`media.uploadError.${code}`)])),
          }}
        />
        <form action={addMediaAction} className="card" style={{ ...CARD, ...ROW }} data-tour="workbook-add-media">
          <h2 style={{ ...H2, flexBasis: "100%" }}>{t("media.add")}</h2>
          <label style={FIELD}>
            {t("media.kind")}
            <select className="text" name="kind" style={CONTROL}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(KIND_LABEL[k])}
                </option>
              ))}
            </select>
          </label>
          <label style={FIELD}>
            {t("media.video")}
            <select className="text" name="videoSubmissionId" style={CONTROL}>
              <option value="">{t("media.none")}</option>
              {sources.videos.map(sourceOption)}
            </select>
          </label>
          <label style={FIELD}>
            {t("media.file")}
            <select className="text" name="fileId" style={CONTROL}>
              <option value="">{t("media.none")}</option>
              {sources.files.map(sourceOption)}
              {sources.readings.length ? (
                <optgroup label={t("media.rttReadings")}>
                  {sources.readings.map((r) => (
                    <option key={r.id} value={`reading:${r.id}`}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          {text("title", t("media.name"), "", true, 200)}
          {text("attribution", t("media.attribution"))}
          {text("licence", t("media.licence"), "", false, 200)}
          {text("rightsNote", t("media.note"), "", false, 2000)}
          <SubmitButton className="btn btn-primary" style={submit}>
            {t("media.addButton")}
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
