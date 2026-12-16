"use client";

// The digital ASCEND consent form (MEL M2), English and Hindi together, from the
// approved text. Nothing is pre-agreed: each of the ten commitments, Part C and
// the declaration is its own unticked box. The words are the approved form's and
// the shared chrome's (always bilingual), not the site's language bundles.
// The server decides what is valid (checkConsentSubmission); this only shows its
// answer next to the field it is about. `noValidate` so the browser's own
// messages (in the browser's language) do not replace those.

import { useActionState } from "react";
import { CONSENT_FORM_CONTENT as C } from "@gml/shared/mel/consent-form-content";
import { CONSENT_CHROME as K } from "@gml/shared/mel/consent-form-chrome";
import { submitConsentAction, type ConsentFormState } from "./actions";

type Pair = { readonly en: string; readonly hi: string };
const Bi = ({ p }: { p: Pair }) => (
  <>
    <span lang="en">{p.en}</span>
    <span lang="hi" style={{ display: "block", color: "var(--ink-3)", fontSize: "0.92em" }}>
      {p.hi}
    </span>
  </>
);

const INITIAL: ConsentFormState = {};

export function ConsentForm({ prefill, signedOn }: { prefill: Record<string, string>; signedOn: string }) {
  const [state, formAction, pending] = useActionState(submitConsentAction, INITIAL);
  const values = { ...prefill, ...(state.values ?? {}) };
  const errors = state.errors ?? {};
  const err = (key: string) => {
    const code = errors[key] as keyof typeof K.errors | undefined;
    return code ? (
      <span id={`err-${key}`} role="alert" data-error={key} style={{ color: "var(--rust)", fontSize: 12 }}>
        <Bi p={K.errors[code]} />
      </span>
    ) : null;
  };
  const v = (name: string) => values[name] ?? "";

  const textField = (id: string, name: string, pair: Pair, type = "text", extra: Record<string, unknown> = {}) => (
    <label key={name} style={{ display: "grid", gap: 4, fontSize: 13 }}>
      <span>
        <Bi p={pair} />
      </span>
      <input
        name={name}
        type={type}
        defaultValue={v(name)}
        aria-invalid={errors[id] ? true : undefined}
        aria-describedby={errors[id] ? `err-${id}` : undefined}
        className="w-full max-w-full text-sm"
        {...extra}
      />
      {err(id)}
    </label>
  );

  const agree = (name: string, errorKey: string, label: Pair) => (
    <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
      <input
        type="checkbox"
        name={name}
        defaultChecked={v(name) === "on"}
        aria-invalid={errors[errorKey] ? true : undefined}
        aria-describedby={errors[errorKey] ? `err-${errorKey}` : undefined}
        style={{ marginTop: 3, width: 18, height: 18, flex: "none" }}
      />
      <span>
        <Bi p={label} />
      </span>
    </label>
  );

  return (
    <form action={formAction} noValidate data-consent-form key={state.attempt ?? 0} style={{ display: "grid", gap: 16 }}>
      <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }} data-typed-notice data-tour="consent-notice">
        <Bi p={K.typedNotice} />
      </p>
      {Object.keys(prefillKeys(prefill)).length ? (
        <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>
          <Bi p={K.prefillNote} />
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" data-form-error={state.error} style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>
          <Bi p={state.error === "invalid" ? K.fixFields : K.submitErrors[state.error]} />
        </p>
      ) : null}

      <section className="card" style={{ padding: 14, display: "grid", gap: 12 }} data-tour="consent-details">
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partA.heading} />
        </h2>
        {textField("partA.fullName", "partA.fullName", C.partA.fields[0]!)}
        {textField("partA.designation", "partA.designation", C.partA.fields[1]!)}
        {textField("partA.zone", "partA.zone", C.partA.fields[2]!)}
        {textField("partA.institution", "partA.institution", C.partA.fields[3]!)}
        {textField("partA.qualification", "partA.qualification", C.partA.fields[4]!)}
        {textField("partA.totalExperienceYears", "partA.totalExperienceYears", C.partA.fields[5]!, "number", { min: 0, max: 60, inputMode: "numeric" })}
        <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
          <span>
            <Bi p={C.partA.fields[6]!} />
          </span>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input name="partA.timeInCurrent.years" type="number" min={0} max={60} inputMode="numeric" defaultValue={v("partA.timeInCurrent.years")} style={{ width: 90 }} aria-label={`${C.labels.years.en} / ${C.labels.years.hi}`} />
              {C.labels.years.en} / {C.labels.years.hi}
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input name="partA.timeInCurrent.months" type="number" min={0} max={11} inputMode="numeric" defaultValue={v("partA.timeInCurrent.months")} style={{ width: 90 }} aria-label={`${C.labels.months.en} / ${C.labels.months.hi}`} />
              {C.labels.months.en} / {C.labels.months.hi}
            </label>
          </div>
          {err("partA.timeInCurrent")}
        </div>
        <fieldset style={{ display: "grid", gap: 6, fontSize: 13, border: 0, padding: 0, margin: 0 }}>
          <legend style={{ padding: 0, marginBottom: 4 }}>
            <Bi p={C.partA.fields[7]!} />
          </legend>
          <div style={{ display: "flex", gap: 16 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="radio" name="partA.previousTraining" value="yes" defaultChecked={v("partA.previousTraining") === "yes"} />
              {K.yes.en} / {K.yes.hi}
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="radio" name="partA.previousTraining" value="no" defaultChecked={v("partA.previousTraining") === "no"} />
              {K.no.en} / {K.no.hi}
            </label>
          </div>
          {err("partA.previousTraining")}
          <label style={{ display: "grid", gap: 4 }}>
            <Bi p={K.details} />
            <textarea name="partA.previousTrainingDetails" rows={3} maxLength={1000} defaultValue={v("partA.previousTrainingDetails")} className="w-full max-w-full text-sm" />
          </label>
          {err("partA.previousTrainingDetails")}
        </fieldset>
        {textField("partA.mobile", "partA.mobile", C.partA.fields[8]!, "tel", { inputMode: "tel", autoComplete: "tel" })}
        {textField("partA.email", "partA.email", C.partA.fields[9]!, "email", { inputMode: "email", autoComplete: "email" })}
      </section>

      <section className="card" style={{ padding: 14, display: "grid", gap: 12 }} data-tour="consent-commitments">
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partB.heading} />
        </h2>
        <p style={{ margin: 0, fontSize: 13 }}>
          <Bi p={C.partB.intro} />
        </p>
        <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>
          <strong>{C.partB.instructionsLabel.en} </strong>
          <Bi p={C.partB.instructions} />
        </p>
        <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 12 }}>
          {C.partB.commitments.map((c) => (
            <li key={c.no} data-commitment={c.no} style={{ display: "grid", gap: 6, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
              <div style={{ fontSize: 13 }}>
                <strong>{c.no}.</strong> <Bi p={c} />
              </div>
              {/* i18n-ignore: form field names and error keys, never shown */}
              {agree(`commitment.${c.no}`, `commitments.${c.no}`, C.labels.agree)}
              {/* i18n-ignore: error key */}
              {err(`commitments.${c.no}`)}
            </li>
          ))}
        </ol>
      </section>

      <section className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partC.heading} />
        </h2>
        <p style={{ margin: 0, fontSize: 13 }}>
          <Bi p={C.partC} />
        </p>
        {/* i18n-ignore: form field name and error key, never shown */}
        {agree("partC", "partC", C.labels.agree)}
        {/* i18n-ignore: error key */}
        {err("partC")}
      </section>

      <section className="card" style={{ padding: 14, display: "grid", gap: 10 }} data-tour="consent-sign">
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partD.heading} />
        </h2>
        <p style={{ margin: 0, fontSize: 13 }}>
          <Bi p={C.partD.declaration} />
        </p>
        {agree("declaration", "declaration", C.partD.agree)}
        {err("declaration")}
        {textField("signerName", "signerName", K.nameTyped, "text", { autoComplete: "name" })}
        <div style={{ fontSize: 13 }}>
          <span className="label">
            <Bi p={K.date} />
          </span>
          <span className="mono" data-signed-on>
            {signedOn}
          </span>
        </div>
        {textField("place", "place", K.place)}
      </section>

      <div data-tour="consent-submit">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {K.submit.en} / {K.submit.hi}
        </button>
      </div>
    </form>
  );
}

/** Only the keys her profile filled in. */
function prefillKeys(prefill: Record<string, string>) {
  return Object.fromEntries(Object.entries(prefill).filter(([, value]) => value));
}
