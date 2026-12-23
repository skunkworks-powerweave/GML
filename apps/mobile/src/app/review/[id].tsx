// One attempt as its reviewer reads it on the website, and the decision. Online
// only: nothing of it, or of what she writes about it, stays on the phone.

import { useState } from "react";
import { Image } from "react-native";
import { useLocalSearchParams } from "expo-router";
import type { ReviewResponse } from "@gml/shared/api-contracts/app/ascend";
import { checkCards, visibleBlocks, type Activity, type Answers } from "@gml/shared/workbook";
import { online as send } from "../../core/ascend";
import { when } from "../../core/words";
import type { Key } from "../../i18n";
import { OnWebsite, word } from "../../ui/ascend";
import { Button, Card, confirm, Field, H, P, Screen } from "../../ui/kit";
import { Banners } from "../../ui/parts";
import { months, useApp, type App } from "../../ui/useApp";
import { useOnline, whyNot } from "../../ui/useOnline";

type Attempt = ReviewResponse["attempt"];
const REFUSED = ["comment_required", "own_request", "not_pending", "not_allowed"];

function AnswersOf({ app, attempt }: { app: App; attempt: Attempt }) {
  const version = attempt.version as unknown as Activity;
  const answers = attempt.answers as Answers;
  return (
    <>
      {checkCards(visibleBlocks(version, answers), answers).map(({ key, block, title, lines }) => (
        <Card key={key}>
          <H small>{app.say(title, version.reviewed)}</H>
          {lines.map((line) => {
            const v = Object.hasOwn(answers, line.key) ? answers[line.key] : undefined;
            const row = line.name ? app.say(line.name, version.reviewed) : line.number !== undefined ? app.t("block.rowNumber", { number: line.number }) : null;
            const words =
              Array.isArray(v) && block.type === "choice"
                ? v.map((id) => app.say(block.options.find((o) => o.id === id)?.label ?? { en: id }, version.reviewed)).join("\n")
                : typeof v === "string"
                  ? v
                  : "";
            return <P key={line.key}>{[row, words || app.t("activity.blank")].filter(Boolean).join("\n")}</P>;
          })}
        </Card>
      ))}
    </>
  );
}

export default function Review() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const app = useApp();
  const { t, open, online } = app;
  const { body, got, again } = useOnline<ReviewResponse>(open, online, `reviews/${id}`, "attempt");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Key | null>(null);
  /** Pictures she asked to see, in memory only. */
  const [pictures, setPictures] = useState<Record<string, string>>({});
  if (!open) return null;

  if (!body)
    return (
      <Screen>
        <Banners app={app} />
        <P live>{t(whyNot(got && "out" in got ? got.out : null))}</P>
      </Screen>
    );
  const a = body.attempt;
  const decide = async (decision: ReviewResponse["decisions"][number]) => {
    setBusy(true);
    const r = await send<{ decision: string }>(open.account.api, `reviews/${id}/decision`, "decision", { decision, comment: comment.trim() || null });
    setBusy(false);
    setSaid("body" in r ? "review.decided" : r.error && REFUSED.includes(r.error) ? (`review.${r.error}` as Key) : whyNot(r.out));
    again();
  };
  const show = async (file: string) => {
    const uri = await open.account.api.picture(`documents/${file}`);
    if (uri) setPictures((p) => ({ ...p, [file]: uri }));
    else setSaid("block.pictureFailed");
  };

  return (
    <Screen onRefresh={again}>
      <Banners app={app} />
      <H>{a.title}</H>
      <P soft>{[a.who, t("review.attempt", { number: a.number }), when(body.submittedAt, months(t))].filter(Boolean).join(" · ")}</P>
      {body.note ? <P>{body.note}</P> : null}
      {a.instructions ? <P soft>{a.instructions}</P> : null}
      {a.withheld ? <P>{t("review.withheld")}</P> : a.version && a.answers ? <AnswersOf app={app} attempt={a} /> : a.body ? <P>{a.body}</P> : <P soft>{t("activity.blank")}</P>}
      {a.linkUrl ? <P>{a.linkUrl}</P> : null}
      {a.files.map((f) => (
        <Card key={f.id}>
          <P>{f.name ?? t("upload.unnamed")}</P>
          {pictures[f.id] ? <Image source={{ uri: pictures[f.id] }} accessibilityLabel={f.name ?? t("upload.unnamed")} style={{ width: "100%", height: 280, resizeMode: "contain" }} /> : null}
          {f.type?.startsWith("image/") ? <Button title={t("review.show")} disabled={!online} onPress={() => void show(f.id)} /> : <P soft>{t("block.fileWebsite")}</P>}
          {!f.type?.startsWith("image/") ? <OnWebsite t={t} path={`/approvals/${body.id}`} /> : null}
        </Card>
      ))}
      {a.earlier.length ? <H small>{t("review.earlier")}</H> : null}
      {a.earlier.map((e) => (
        <Card key={e.number}>
          <P soft>{`${t("review.attempt", { number: e.number })} · ${word(t, e.status)}`}</P>
          {e.feedback ? <P>{e.feedback}</P> : null}
        </Card>
      ))}

      <H small>{t("review.decision")}</H>
      {said ? <P live>{t(said)}</P> : null}
      {body.status !== "pending" ? (
        <>
          <P>{word(t, body.status)}</P>
          {body.comment ? <P>{body.comment}</P> : null}
        </>
      ) : body.own ? (
        <P>{t("review.own_request")}</P>
      ) : a.withheld ? null : (
        <>
          <Field label={t("review.comment")} value={comment} onChangeText={setComment} multiline maxLength={10000} />
          {body.decisions.map((d) => (
            <Button
              key={d}
              kind={d === "approved" ? "primary" : d === "rejected" ? "danger" : "plain"}
              title={t(`review.do.${d}`)}
              disabled={busy || !online}
              onPress={() => (d !== "approved" && !comment.trim() ? setSaid("review.comment_required") : confirm(t("review.confirm", { decision: t(`review.do.${d}`) }), t(`review.do.${d}`), t("cancel"), () => void decide(d)))}
            />
          ))}
        </>
      )}
    </Screen>
  );
}
