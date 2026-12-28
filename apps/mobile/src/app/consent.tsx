// The ASCEND consent form, as on the website: the approved words in English and
// Hindi, both, sent by the server. Online only: what she types lives on this
// screen until the server has it, and nowhere else on the phone.

import { useState } from "react";
import type { ConsentResponse, ConsentSent } from "@gml/shared/api-contracts/app/ascend";
import type { CONSENT_CHROME } from "@gml/shared/mel/consent-form-chrome";
import type { CONSENT_FORM_CONTENT } from "@gml/shared/mel/consent-form-content";
import { online as send } from "../core/ascend";
import { OnWebsite } from "../ui/ascend";
import { Button, Card, Field, H, P, Screen, Tick } from "../ui/kit";
import { Banners } from "../ui/parts";
import { useApp } from "../ui/useApp";
import { useOnline, whyNot } from "../ui/useOnline";

type Pair = { readonly en: string; readonly hi: string };
const Bi = ({ p }: { p: Pair }) => (
  <>
    <P>{p.en}</P>
    <P soft>{p.hi}</P>
  </>
);
const both = (p: Pair) => `${p.en} / ${p.hi}`;

export default function Consent() {
  const app = useApp();
  const { t, open, online } = app;
  const { body, got, again } = useOnline<ConsentResponse>(open, online, "consent", "enrolled");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return null;

  const form = body?.form;
  const C = form?.content as unknown as typeof CONSENT_FORM_CONTENT | undefined;
  const K = form?.chrome as unknown as typeof CONSENT_CHROME | undefined;
  const values: Record<string, string> = { ...form?.prefill, ...typed };
  const v = (name: string) => values[name] ?? "";
  const set = (name: string) => (value: string) => setTyped((was) => ({ ...was, [name]: value }));

  // The form is long: what is marked is also named beside the button, in the order it is drawn above.
  const marked: Record<string, number[]> = {};
  const err = (key: string, label: string, no?: number) => {
    const e = K && (K.errors as Record<string, Pair>)[errors[key] ?? ""];
    if (e) (marked[label] ??= []).push(...(no ? [no] : []));
    return e ? <P bad>{both(e)}</P> : null;
  };
  const field = (name: string, label: Pair, extra: { keyboardType?: "numeric" | "phone-pad" | "email-address"; multiline?: boolean } = {}) => (
    <>
      <Field label={both(label)} value={v(name)} onChangeText={set(name)} autoCorrect={false} {...extra} />
      {err(name, both(label))}
    </>
  );
  const agree = (name: string, errorKey: string, label: Pair, heading: string, no?: number) => (
    <>
      <Tick title={both(label)} on={v(name) === "on"} onPress={() => set(name)(v(name) === "on" ? "" : "on")} />
      {err(errorKey, heading, no)}
    </>
  );

  const submit = async () => {
    const attended = v("partA.previousTraining");
    const raw = {
      partA: {
        ...Object.fromEntries(["fullName", "designation", "zone", "institution", "qualification", "totalExperienceYears", "mobile", "email"].map((k) => [k, v(`partA.${k}`)])),
        timeInCurrent: { years: v("partA.timeInCurrent.years"), months: v("partA.timeInCurrent.months") },
        previousTraining: { attended: attended === "yes" ? true : attended === "no" ? false : undefined, details: v("partA.previousTrainingDetails") },
      },
      commitments: Object.fromEntries(C!.partB.commitments.map((c) => [String(c.no), v(`commitment.${c.no}`) === "on"])),
      partC: v("partC") === "on",
      declaration: v("declaration") === "on",
      signerName: v("signerName"),
      place: v("place"),
    };
    setBusy(true);
    const r = await send<ConsentSent>(open.account.api, "consent", "errors", raw);
    setBusy(false);
    if ("body" in r) {
      setErrors(r.body.errors);
      setProblem(r.body.consentId ? null : both(K!.fixFields));
      if (r.body.consentId) again();
      return;
    }
    const known = K && (K.submitErrors as Record<string, Pair>)[r.error ?? ""];
    setProblem(known ? both(known) : t(whyNot(r.out)));
    again();
  };

  return (
    <Screen>
      <Banners app={app} />
      <H>{t("consent.title")}</H>
      {!body ? <P live>{t(whyNot(got && "out" in got ? got.out : null))}</P> : null}
      {body && (body.state === "received" || body.state === "verified") ? (
        <>
          <P>{t(`consent.${body.state}`)}</P>
          <OnWebsite t={t} path="/programmes/consent" />
        </>
      ) : body && !body.enrolled ? (
        <P>{t("survey.blocked.not_enrolled")}</P>
      ) : null}
      {C && K ? (
        <>
          <P soft>{t("online.only")}</P>
          <Bi p={C.title} />
          {body!.state === "rejected" ? <Bi p={K.rejected} /> : null}
          {body!.reviewNote ? <P>{body!.reviewNote}</P> : null}
          <Bi p={K.typedNotice} />

          <H small>{both(C.partA.heading)}</H>
          {field("partA.fullName", C.partA.fields[0]!)}
          {field("partA.designation", C.partA.fields[1]!)}
          {field("partA.zone", C.partA.fields[2]!)}
          {field("partA.institution", C.partA.fields[3]!)}
          {field("partA.qualification", C.partA.fields[4]!)}
          {field("partA.totalExperienceYears", C.partA.fields[5]!, { keyboardType: "numeric" })}
          <Bi p={C.partA.fields[6]!} />
          {field("partA.timeInCurrent.years", C.labels.years, { keyboardType: "numeric" })}
          {field("partA.timeInCurrent.months", C.labels.months, { keyboardType: "numeric" })}
          {err("partA.timeInCurrent", both(C.partA.fields[6]!))}
          <Bi p={C.partA.fields[7]!} />
          <Tick one title={both(K.yes)} on={v("partA.previousTraining") === "yes"} onPress={() => set("partA.previousTraining")("yes")} />
          <Tick one title={both(K.no)} on={v("partA.previousTraining") === "no"} onPress={() => set("partA.previousTraining")("no")} />
          {err("partA.previousTraining", both(C.partA.fields[7]!))}
          {field("partA.previousTrainingDetails", K.details, { multiline: true })}
          {field("partA.mobile", C.partA.fields[8]!, { keyboardType: "phone-pad" })}
          {field("partA.email", C.partA.fields[9]!, { keyboardType: "email-address" })}

          <H small>{both(C.partB.heading)}</H>
          <Bi p={C.partB.intro} />
          <Bi p={C.partB.instructions} />
          {C.partB.commitments.map((c) => (
            <Card key={c.no}>
              <Bi p={{ en: `${c.no}. ${c.en}`, hi: c.hi }} />
              {agree(`commitment.${c.no}`, `commitments.${c.no}`, C.labels.agree, both(C.partB.heading), c.no)}
            </Card>
          ))}

          <H small>{both(C.partC.heading)}</H>
          <Bi p={C.partC} />
          {agree("partC", "partC", C.labels.agree, both(C.partC.heading))}

          <H small>{both(C.partD.heading)}</H>
          <Bi p={C.partD.declaration} />
          {agree("declaration", "declaration", C.partD.agree, both(C.partD.heading))}
          {field("signerName", K.nameTyped)}
          <P>{`${both(K.date)}: ${body!.signedOn}`}</P>
          {field("place", K.place)}
        </>
      ) : null}
      {problem ? <P bad live>{[problem, ...Object.entries(marked).map(([label, nos]) => (nos.length ? `${label}: ${nos.join(", ")}` : label))].join("\n")}</P> : null}
      {C && K ? <Button kind="primary" title={both(K.submit)} disabled={busy || !online} onPress={() => void submit()} /> : null}
    </Screen>
  );
}
