"use client";

// Hand in a consent form from /programmes (spec 172, AS-08; AS-03), or, for an
// admin, from a participant's page (AS-06) -- which names the programmes to
// choose from. A multipart POST to /api/documents, which decides who may and
// what it accepts; this form only gathers a file and says, in the user's
// language, why a refusal happened.
//
// For a phone: one picker that takes a PDF, JPEG or PNG, and one that opens the
// camera. `capture` on the first would hide the file chooser (a PDF could not
// be picked), so the camera has its own input. Whichever was used last is sent.
// On success the page re-renders, and the status replaces this form.
//
// Words: programmes.client.consent.

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/SubmitButton";

/** The refusals /api/documents answers with their own words. */
const KNOWN_ERRORS = ["too_large", "unsupported", "truncated", "no_file", "conflict", "storage", "rate_limited"] as const;

export function ConsentUpload({
  participantId,
  programmeId,
  programmes,
}: {
  participantId: string;
  /** The one programme the form is for... */
  programmeId?: string;
  /** ...or the ones to choose from. */
  programmes?: Array<{ id: string; name: string }>;
}) {
  const t = useTranslations("programmes.client.consent");
  const router = useRouter();
  const [programme, setProgramme] = useState(programmeId ?? programmes?.[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<{ kind: "idle" | "busy" | "done" | "error"; text?: string }>({ kind: "idle" });
  const pickers = useRef<Array<HTMLInputElement | null>>([]);

  const pick = (index: number) => (event: ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null);
    setStatus({ kind: "idle" });
    // One file at a time: the other picker no longer shows a stale name.
    pickers.current.forEach((el, i) => {
      if (i !== index && el) el.value = "";
    });
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) return setStatus({ kind: "error", text: t("pick") });
    setStatus({ kind: "busy" });
    const body = new FormData();
    body.set("purpose", "consent");
    body.set("participantId", participantId);
    body.set("programmeId", programme);
    body.set("file", file, file.name);
    try {
      const res = await fetch("/api/documents", { method: "POST", body });
      if (res.ok) {
        setStatus({ kind: "done", text: t("done") });
        router.refresh();
        return;
      }
      const { error } = (await res.json().catch(() => ({}))) as { error?: unknown };
      const known = (KNOWN_ERRORS as readonly unknown[]).includes(error) ? (error as string) : "unknown";
      setStatus({ kind: "error", text: t(`errors.${known}`) });
    } catch {
      setStatus({ kind: "error", text: t("errors.unknown") });
    }
  };

  return (
    <form onSubmit={send} data-consent-upload style={{ display: "grid", gap: 10 }}>
      {programmes ? (
        <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
          {t("programme")}
          <select value={programme} onChange={(event) => setProgramme(event.target.value)} disabled={status.kind === "busy"} className="w-full max-w-full text-sm">
            {programmes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
        {t("choose")}
        <input
          ref={(el) => void (pickers.current[0] = el)}
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          onChange={pick(0)}
          disabled={status.kind === "busy"}
          className="w-full max-w-full text-sm file:mr-2 file:rounded-md file:border file:border-neutral-300 file:bg-white file:px-3 file:py-2"
        />
      </label>
      <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
        {t("takePhoto")}
        <input
          ref={(el) => void (pickers.current[1] = el)}
          type="file"
          accept="image/jpeg,image/png"
          capture="environment"
          onChange={pick(1)}
          disabled={status.kind === "busy"}
          className="w-full max-w-full text-sm file:mr-2 file:rounded-md file:border file:border-neutral-300 file:bg-white file:px-3 file:py-2"
        />
      </label>
      {file ? <div style={{ fontSize: 12, color: "var(--ink-3)", overflowWrap: "anywhere" }}>{t("selected", { name: file.name })}</div> : null}
      <div>
        {/* Only her own sending is asked about: an admin's upload is verified or rejected afterwards. */}
        <SubmitButton action={programmes || !file ? undefined : "consentSend"} className="btn" disabled={status.kind === "busy"}>
          {status.kind === "busy" ? t("sending") : t("submit")}
        </SubmitButton>
      </div>
      {status.kind === "error" ? (
        <div role="alert" style={{ fontSize: 13, color: "var(--rust)" }}>
          {status.text}
        </div>
      ) : null}
      {status.kind === "done" ? (
        <div role="status" style={{ fontSize: 13 }}>
          {status.text}
        </div>
      ) : null}
    </form>
  );
}
