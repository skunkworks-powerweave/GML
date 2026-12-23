// The baseline and endline questionnaire. Online only: her picks live on this
// screen until the server has them, and nowhere else on the phone. The words of
// the questionnaire are the server's.

import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { SurveyResponse } from "@gml/shared/api-contracts/app/ascend";
import type { QUESTIONNAIRE_CONTENT } from "@gml/shared/mel/questionnaire-content";
import { online as send } from "../../core/ascend";
import { when } from "../../core/words";
import type { Key } from "../../i18n";
import { Button, Card, confirm, H, P, Screen, Tick } from "../../ui/kit";
import { Banners } from "../../ui/parts";
import { months, useApp } from "../../ui/useApp";
import { useOnline, whyNot } from "../../ui/useOnline";

const REFUSED = ["not_enrolled", "not_yet_available", "closed", "consent_needed"];

export default function Survey() {
  const { kind } = useLocalSearchParams<{ kind: "baseline" | "endline" }>();
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const { body, got, again } = useOnline<SurveyResponse>(open, online, `survey/${kind}`, "state");
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Key | null>(null);
  if (!open) return null;

  const form = body?.instrument as unknown as typeof QUESTIONNAIRE_CONTENT | null | undefined;
  // Sent, perhaps from the website: what the server has, not what is still picked here.
  const answers: Record<string, number> = { ...body?.answers, ...(body?.state === "submitted" ? {} : picked) };
  const questions: { id: string; number: number }[] = form?.sections.flatMap((s): { id: string; number: number }[] => [...s.questions]) ?? [];
  const left = questions.filter((q) => !answers[q.id]);
  const post = async (action: "save" | "submit") => {
    setBusy(true);
    const r = await send<{ answered: number | null }>(open.account.api, `survey/${kind}`, "answered", { action, answers });
    setBusy(false);
    if ("body" in r) setSaid(action === "save" ? "survey.saved" : "survey.sent");
    else
      setSaid(
        r.error && REFUSED.includes(r.error)
          ? (`survey.blocked.${r.error}` as Key)
          : r.error === "already_submitted" || r.error === "incomplete" || r.error === "version_changed"
            ? `survey.${r.error}`
            : whyNot(r.out),
      );
    again();
  };

  return (
    <Screen>
      <Banners app={app} />
      <H>{t(`survey.${kind}`)}</H>
      {!body ? <P live>{t(whyNot(got && "out" in got ? got.out : null))}</P> : null}
      {body?.state === "blocked" && body.reason ? (
        <>
          <P>{t(`survey.blocked.${body.reason}`)}</P>
          {body.reason === "not_yet_available" && body.opensAt ? <P>{t("learning.opens", { date: when(body.opensAt, months(t)) })}</P> : null}
          {body.reason === "consent_needed" ? <Button title={t("consent.title")} onPress={() => router.push("/consent")} /> : null}
        </>
      ) : null}
      {body?.state === "submitted" && body.submittedAt ? <P>{t("status.received", { date: when(body.submittedAt, months(t)) })}</P> : null}
      {body?.state === "open" && form ? (
        <>
          <P soft>{t("online.only")}</P>
          {form.instructions.map((p) => (
            <P key={p}>{p}</P>
          ))}
          {body.closesAt ? <P soft>{t("survey.until", { date: when(body.closesAt, months(t)) })}</P> : null}
        </>
      ) : null}
      {form?.sections.map((section) => (
        <Card key={section.id}>
          <H small>{`${section.id}. ${section.title}`}</H>
          {section.questions.map((q) =>
            body!.state === "submitted" ? (
              <P key={q.id}>{`${q.number}. ${q.title}: ${answers[q.id]} · ${form.scale.find((x) => x.value === answers[q.id])?.label ?? ""}`}</P>
            ) : (
              <Card key={q.id}>
                <H small>{`${q.number}. ${q.title}`}</H>
                {q.prompt.map((line) => (
                  <P key={line}>{line}</P>
                ))}
                {form.scale.map((x) => (
                  <Tick key={x.value} one title={`${x.value} · ${x.label}`} on={answers[q.id] === x.value} disabled={busy} onPress={() => setPicked((p) => ({ ...p, [q.id]: x.value }))} />
                ))}
              </Card>
            ),
          )}
        </Card>
      ))}
      {said ? <P live>{t(said)}</P> : null}
      {body?.state === "open" ? (
        <>
          {left.length ? <P soft>{`${t("survey.left", { count: left.length })} (${left.map((q) => q.number).join(", ")})`}</P> : null}
          <Button title={t("survey.save")} disabled={busy || !online} onPress={() => void post("save")} />
          <Button
            kind="primary"
            title={t("activity.submit")}
            disabled={busy || !online || left.length > 0}
            onPress={() => confirm(t("activity.submitHelp"), t("activity.submit"), t("cancel"), () => void post("submit"))}
          />
        </>
      ) : null}
    </Screen>
  );
}
