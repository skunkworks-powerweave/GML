"use server";

// Submit the digital consent form (MEL M2). The participant's OWN login only:
// requireRole runs before the form is read, no participant id is read from it,
// and lib/mel/consent.ts finds her profile from the session. An administrator
// cannot submit for anyone (they are refused at the guard).
//
// On success: back to /programmes/consent, which then shows the record. On a
// refusal: the fields she typed come back (her own text, to her only) with the
// code of what was wrong next to each; nothing is echoed into a URL.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { CONSENT_FORM_CONTENT } from "@gml/shared/mel/consent-form-content";
import type { ConsentErrors } from "@gml/shared/mel/consent-form";
import type { CONSENT_CHROME } from "@gml/shared/mel/consent-form-chrome";
import { requireRole } from "@/lib/guards";
import { submitDigitalConsent } from "@/lib/mel/consent";

export type ConsentFormState = {
  error?: keyof typeof CONSENT_CHROME.submitErrors | "invalid";
  errors?: ConsentErrors;
  values?: Record<string, string>;
  /** Changes with each refusal so the form is rebuilt with the values sent back. */
  attempt?: number;
};

const MAX_FIELDS = 60;
const MAX_VALUE = 2000;

export async function submitConsentAction(prev: ConsentFormState | undefined, formData: FormData): Promise<ConsentFormState> {
  const session = await requireRole(["member", "teacher"]);
  const s = (name: string) => {
    const v = formData.get(name);
    return typeof v === "string" ? v : "";
  };
  const on = (name: string) => formData.get(name) === "on";
  const attended = s("partA.previousTraining");

  const raw = {
    partA: {
      fullName: s("partA.fullName"),
      designation: s("partA.designation"),
      zone: s("partA.zone"),
      institution: s("partA.institution"),
      qualification: s("partA.qualification"),
      totalExperienceYears: s("partA.totalExperienceYears"),
      timeInCurrent: { years: s("partA.timeInCurrent.years"), months: s("partA.timeInCurrent.months") },
      previousTraining: { attended: attended === "yes" ? true : attended === "no" ? false : undefined, details: s("partA.previousTrainingDetails") },
      mobile: s("partA.mobile"),
      email: s("partA.email"),
    },
    commitments: Object.fromEntries(CONSENT_FORM_CONTENT.partB.commitments.map((c) => [String(c.no), on(`commitment.${c.no}`)])),
    partC: on("partC"),
    declaration: on("declaration"),
    signerName: s("signerName"),
    place: s("place"),
  };

  const result = await submitDigitalConsent(db, { id: session.user.id, role: session.user.role }, raw);
  if (result.ok) {
    revalidatePath("/programmes");
    redirect("/programmes/consent");
  }
  // Her own typed fields back to her: strings only, bounded.
  const values: Record<string, string> = {};
  let n = 0;
  for (const [k, v] of formData.entries()) {
    if (typeof v !== "string" || k.startsWith("$") || ++n > MAX_FIELDS) continue;
    values[k] = v.slice(0, MAX_VALUE);
  }
  return { error: result.error, errors: result.errors, values, attempt: (prev?.attempt ?? 0) + 1 };
}
