// The ASCEND Participant Consent and Commitment Form (v2, English and Hindi):
// its approved text (consent-form-content.ts) and the one validator the
// participant page and the server action share. Error codes, never prose:
// the page says them in the participant's language.

import { CONSENT_FORM_CONTENT } from "./consent-form-content";

export const CONSENT_FORM_KIND = "consent" as const;
export const CONSENT_FORM_VERSION: string = CONSENT_FORM_CONTENT.version;
export const CONSENT_FORM_INSTRUMENT = CONSENT_FORM_CONTENT;
export const COMMITMENT_NUMBERS: readonly number[] = CONSENT_FORM_CONTENT.partB.commitments.map((c) => c.no);
/** Typed acknowledgement is the only method built; a handwritten signature stays on paper (upload). */
export const CONSENT_METHODS = ["typed_acknowledgement"] as const;

export type ConsentPartA = {
  fullName: string;
  designation: string;
  zone: string;
  institution: string;
  qualification: string;
  totalExperienceYears: number;
  timeInCurrent: { years: number; months: number };
  previousTraining: { attended: boolean; details: string };
  mobile: string;
  email: string;
};
export type ConsentSubmission = {
  partA: ConsentPartA;
  /** Each of the ten commitments, individually: keys "1".."10". */
  commitments: Record<string, true>;
  partC: true;
  declaration: true;
  signerName: string;
  place: string;
};
export type ConsentErrors = Record<string, "required" | "invalid" | "too_long" | "must_agree">;
export type ConsentCheck = { ok: true; value: ConsentSubmission } | { ok: false; errors: ConsentErrors };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: unknown): string | null => (typeof v === "string" && !v.includes("\u0000") ? v.replace(/\s+/g, " ").trim() : null);
const int = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isInteger(n) ? n : null;
};

/** Validate a raw submission (form fields as the page collects them). Nothing is pre-agreed: each commitment must be true. */
export function checkConsentSubmission(raw: unknown): ConsentCheck {
  const errors: ConsentErrors = {};
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const a = (r.partA && typeof r.partA === "object" ? r.partA : {}) as Record<string, unknown>;

  const text = (key: string, max: number): string => {
    const v = clean(a[key]);
    if (v === null || v === "") errors[`partA.${key}`] = "required";
    else if (v.length > max) errors[`partA.${key}`] = "too_long";
    return v ?? "";
  };
  const fullName = text("fullName", 160);
  const designation = text("designation", 120);
  const zone = text("zone", 120);
  const institution = text("institution", 160);
  const qualification = text("qualification", 160);

  const total = int(a.totalExperienceYears);
  if (a.totalExperienceYears === undefined || a.totalExperienceYears === "") errors["partA.totalExperienceYears"] = "required";
  else if (total === null || total < 0 || total > 60) errors["partA.totalExperienceYears"] = "invalid";

  const tc = (a.timeInCurrent && typeof a.timeInCurrent === "object" ? a.timeInCurrent : {}) as Record<string, unknown>;
  const years = int(tc.years);
  const months = int(tc.months);
  if (tc.years === undefined || tc.years === "" || tc.months === undefined || tc.months === "") errors["partA.timeInCurrent"] = "required";
  else if (years === null || months === null || years < 0 || years > 60 || months < 0 || months > 11) errors["partA.timeInCurrent"] = "invalid";

  const pt = (a.previousTraining && typeof a.previousTraining === "object" ? a.previousTraining : {}) as Record<string, unknown>;
  let details = "";
  if (typeof pt.attended !== "boolean") errors["partA.previousTraining"] = "required";
  else if (pt.attended) {
    const d = clean(pt.details);
    if (!d) errors["partA.previousTrainingDetails"] = "required";
    else if (d.length > 1000) errors["partA.previousTrainingDetails"] = "too_long";
    else details = d;
  }

  const mobileRaw = clean(a.mobile);
  const mobile = mobileRaw ? mobileRaw.replace(/[\s\-()]/g, "") : "";
  if (!mobile) errors["partA.mobile"] = "required";
  else if (!/^\+?\d{10,15}$/.test(mobile)) errors["partA.mobile"] = "invalid";

  const email = clean(a.email) ?? "";
  if (!email) errors["partA.email"] = "required";
  else if (email.length > 254 || !EMAIL.test(email)) errors["partA.email"] = "invalid";

  const c = (r.commitments && typeof r.commitments === "object" ? r.commitments : {}) as Record<string, unknown>;
  for (const n of COMMITMENT_NUMBERS) if (c[String(n)] !== true) errors[`commitments.${n}`] = "must_agree";
  if (r.partC !== true) errors.partC = "must_agree";
  if (r.declaration !== true) errors.declaration = "must_agree";

  const signerName = clean(r.signerName) ?? "";
  if (!signerName) errors.signerName = "required";
  else if (signerName.length > 160) errors.signerName = "too_long";
  const place = clean(r.place) ?? "";
  if (!place) errors.place = "required";
  else if (place.length > 160) errors.place = "too_long";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      partA: {
        fullName,
        designation,
        zone,
        institution,
        qualification,
        totalExperienceYears: total!,
        timeInCurrent: { years: years!, months: months! },
        previousTraining: { attended: pt.attended as boolean, details },
        mobile,
        email,
      },
      commitments: Object.fromEntries(COMMITMENT_NUMBERS.map((n) => [String(n), true as const])),
      partC: true,
      declaration: true,
      signerName,
      place,
    },
  };
}
