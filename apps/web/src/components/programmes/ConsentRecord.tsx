// A submitted digital consent, read-only: the approved wording of the version it
// was shown under, beside what she declared and agreed. Used by her own page
// (/programmes/consent) and the administrators' (/admin/programmes/consent/[id]),
// so both see the same record. Bilingual by design (the form is English and
// Hindi); the page around it speaks the viewer's language.
//
// Everything printed here is text React escapes: nothing is injected as HTML.

import { CONSENT_FORM_CONTENT as C } from "@gml/shared/mel/consent-form-content";
import { CONSENT_CHROME as K } from "@gml/shared/mel/consent-form-chrome";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import type { ConsentRecord as Record_ } from "@/lib/mel/consent";

type Pair = { readonly en: string; readonly hi: string };
const Bi = ({ p }: { p: Pair }) => (
  <>
    <span lang="en">{p.en}</span>
    <span lang="hi" style={{ display: "block", color: "var(--ink-3)", fontSize: "0.92em" }}>
      {p.hi}
    </span>
  </>
);

const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

export function ConsentRecord({ record, intl }: { record: Record_; intl: string }) {
  const { submission: s, instrument } = record;
  const a = s.partA;
  const ack = s.acknowledgements as { commitments?: Record<string, unknown>; partC?: unknown; declaration?: unknown };
  const known = instrument.version === C.version;
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const timeIn = a.timeInCurrent as { years?: unknown; months?: unknown } | undefined;
  const prev = a.previousTraining as { attended?: unknown; details?: unknown } | undefined;

  const value: Record<string, string> = {
    fullName: text(a.fullName),
    designation: text(a.designation),
    zone: text(a.zone),
    institution: text(a.institution),
    qualification: text(a.qualification),
    totalExperienceYears: text(a.totalExperienceYears),
    timeInCurrent: timeIn ? `${text(timeIn.years)} ${C.labels.years.en} / ${C.labels.years.hi} · ${text(timeIn.months)} ${C.labels.months.en} / ${C.labels.months.hi}` : "",
    previousTraining: prev?.attended === true ? `${K.yes.en} / ${K.yes.hi}${prev.details ? ` — ${text(prev.details)}` : ""}` : `${K.no.en} / ${K.no.hi}`,
    mobile: text(a.mobile),
    email: text(a.email),
  };

  return (
    <div data-consent-record data-version={instrument.version} style={{ display: "grid", gap: 14 }}>
      <p style={{ fontSize: 12, color: "var(--ink-3)", margin: 0 }}>
        <Bi p={K.typedNotice} />
      </p>
      {!known ? (
        <p role="alert" style={{ fontSize: 12, color: "var(--rust)" }}>
          {instrument.version}
        </p>
      ) : null}

      <section className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partA.heading} />
        </h2>
        <dl style={{ margin: 0, display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          {C.partA.fields.map((f) => (
            <div key={f.id} data-field={f.id}>
              <dt className="label">
                <Bi p={f} />
              </dt>
              <dd style={{ margin: 0, fontSize: 13, overflowWrap: "anywhere" }}>{value[f.id]}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partB.heading} />
        </h2>
        <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 8 }}>
          {C.partB.commitments.map((c) => (
            <li key={c.no} data-commitment={c.no} data-agreed={ack.commitments?.[String(c.no)] === true ? "yes" : "no"} style={{ fontSize: 13 }}>
              <strong>{c.no}.</strong> <Bi p={c} />
              <span className="chip">{ack.commitments?.[String(c.no)] === true ? `${K.record.agreed.en} / ${K.record.agreed.hi}` : "—"}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partC.heading} />
        </h2>
        <p style={{ fontSize: 13, margin: 0 }} data-agreed={ack.partC === true ? "yes" : "no"}>
          <Bi p={C.partC} />
          <span className="chip">{ack.partC === true ? `${K.record.agreed.en} / ${K.record.agreed.hi}` : "—"}</span>
        </p>
      </section>

      <section className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
        <h2 style={{ fontWeight: 600, fontSize: 14 }}>
          <Bi p={C.partD.heading} />
        </h2>
        <p style={{ fontSize: 13, margin: 0 }} data-agreed={ack.declaration === true ? "yes" : "no"}>
          <Bi p={C.partD.declaration} />
          <span className="chip">{ack.declaration === true ? `${K.record.agreed.en} / ${K.record.agreed.hi}` : "—"}</span>
        </p>
        <dl style={{ margin: 0, display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <div>
            <dt className="label">
              <Bi p={K.record.typedName} />
            </dt>
            <dd style={{ margin: 0, fontSize: 13, overflowWrap: "anywhere" }} data-field="signerName">
              {s.signerName}
            </dd>
          </div>
          <div>
            <dt className="label">
              <Bi p={C.partD.datePlace} />
            </dt>
            <dd style={{ margin: 0, fontSize: 13 }} data-field="datePlace">
              {s.signedOn} · {s.place}
            </dd>
          </div>
          <div>
            <dt className="label">
              <Bi p={K.record.submittedOn} />
            </dt>
            <dd style={{ margin: 0, fontSize: 13 }}>{when(s.submittedAt)}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
