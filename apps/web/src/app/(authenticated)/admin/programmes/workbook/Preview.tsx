// A published or draft activity as a participant sees it, read only: the same player with nothing to write, and the
// questions with their choices, which a read-only player leaves out. Used by the administrator's activity page and
// the trainer's page. It reads no participant's anything.

import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { isQuestion, type Activity } from "@gml/shared/workbook";
import { contentText } from "@/components/workbook/content";
import { Player, type PlayerMediaLine } from "@/components/workbook/Player";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { mediaForPlayer } from "@/lib/workbook/media";

export const PHONE_WIDTH = 390;

export async function Preview({
  definition,
  activityId,
  versionId,
  policy,
  locale,
  backHref,
  phone,
}: {
  definition: Activity;
  activityId: string;
  versionId: string;
  policy: string;
  locale: string;
  backHref: string;
  phone?: boolean;
}) {
  const t = await getTranslations("workbookAdmin");
  const media: Record<string, PlayerMediaLine> = Object.fromEntries(
    (await mediaForPlayer(db, { version: { id: versionId, definition } })).map((m) => [
      m.id,
      m.available
        ? { available: true, attribution: m.attribution, licence: m.licence, videoSubmissionId: m.videoSubmissionId, captions: m.captions, chapters: m.chapters, transcript: m.transcript }
        : { available: false, attribution: m.attribution, ...(m.withdrawnOn ? { withdrawnOn: new Date(`${m.withdrawnOn}T00:00:00+05:30`).toLocaleDateString(INTL_LOCALE[locale as Locale], { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }) } : {}) },
    ]),
  );
  // A reading whose text may no longer be shown does not go to the browser, as on the participant's page.
  const shown: Activity = {
    ...definition,
    parts: definition.parts.map((p) => ({ ...p, blocks: p.blocks.map((b) => (b.type === "reading" && b.mediaId && !media[b.mediaId]?.available ? { ...b, sections: [] } : b)) })),
  };
  const { say } = contentText(locale, definition.reviewed);
  const questions = definition.parts.flatMap((p) => p.blocks).filter(isQuestion);
  return (
    <div style={{ display: "grid", gap: 14, maxWidth: phone ? PHONE_WIDTH : 760, width: "100%" }} data-preview={phone ? "phone" : "desktop"}>
      <h3 style={{ margin: 0, fontFamily: "var(--serif)", fontSize: 20 }}>{say(definition.title)}</h3>
      <p style={{ margin: 0 }}>{say(definition.purpose)}</p>
      <Player
        key={`${versionId}:${phone}`}
        userId="preview"
        activityId={activityId}
        enrolmentId="preview"
        versionId={versionId}
        definition={shown}
        locale={locale}
        editAnswers={false}
        editNotes={false}
        policy={policy}
        consentMissing={false}
        initial={{ answers: {}, parts: [], attempt: 1, revision: 0 }}
        notes={[]}
        media={media}
        backHref={backHref}
        backLabel={t("trainer.back")}
      />
      {questions.length ? (
        <section className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <h3 className="label" style={{ margin: 0 }}>
            {t("activity.questions")}
          </h3>
          <ol style={{ margin: 0, paddingLeft: 20, listStyle: "decimal", display: "grid", gap: 10, overflowWrap: "anywhere" }}>
            {questions.map((q) => (
              <li key={q.id}>
                <div>{say(q.label)}</div>
                <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                  {q.type === "choice" ? t(q.multiple ? "activity.chooseMany" : "activity.chooseOne") : t(q.type === "rows" ? "activity.table" : "activity.written")}
                  {q.showIf ? ` · ${t("activity.conditional")}` : ""}
                </div>
                {q.type === "choice" || q.type === "rows" ? (
                  <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
                    {(q.type === "choice" ? q.options : q.columns).map((o) => (
                      <li key={o.id}>{say(o.label)}</li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
