import { assertEnv } from "@/lib/env";

/** The programme team's number (GML_HELPDESK_PHONE), to tap on a phone. Nothing without one, so the text around it stands alone. */
export function HelpNumber() {
  const phone = assertEnv().helpdeskPhone.value;
  return phone ? <a href={`tel:${phone}`} style={{ display: "inline-flex", alignItems: "center", minHeight: 44, fontWeight: 600, whiteSpace: "nowrap" }}>{phone}</a> : null;
}
