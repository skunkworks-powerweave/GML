"use client";

// A picture or a PDF for the workbook (spec 174; plan E6): a multipart POST to
// /api/documents, which decides who may and what it accepts, and makes the
// rights record. A photo is drawn again first, without where it was taken. On
// success its record opens, waiting for approval.

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { withoutLocation } from "@/components/workbook/upload";

// The values of ../ui.tsx, which reads the database and so cannot be imported here.
const CARD = { padding: 14, display: "grid", gap: 10, minWidth: 0 } as const;
const FIELD = { display: "grid", gap: 3, fontSize: 12, color: "var(--ink-2)", minWidth: 0 } as const;
const CONTROL = { minHeight: 44, maxWidth: "100%" } as const;

/** The words come from the server page: this namespace sends none to the browser. */
export type FileUploadWords = {
  heading: string;
  file: string;
  title: string;
  attribution: string;
  licence: string;
  note: string;
  add: string;
  adding: string;
  /** By the refusal's code; `failed` for any other. */
  errors: Record<string, string>;
};

export function FileUpload({ words }: { words: FileUploadWords }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    const file = body.get("file");
    if (!(file instanceof File) || !file.size) return setError("no_file");
    setBusy(true);
    setError(null);
    try {
      const photo = await withoutLocation(file).catch(() => null);
      if (!photo) return setError("truncated");
      body.set("file", photo, file.name);
      body.set("purpose", "workbook_media");
      const res = await fetch("/api/documents", { method: "POST", body });
      const answer = (await res.json().catch(() => ({}))) as { mediaId?: string; error?: string };
      if (!res.ok || !answer.mediaId) return setError(answer.error ?? "failed");
      form.reset();
      router.push(`/admin/programmes/workbook/media?id=${answer.mediaId}&notice=saved`);
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  };
  const text = (name: string, label: string, max: number, required = false) => (
    <label style={{ ...FIELD, flex: "1 1 220px" }}>
      {label}
      <input className="text" name={name} required={required} maxLength={max} style={CONTROL} />
    </label>
  );

  return (
    <form onSubmit={send} className="card" style={{ ...CARD, display: "flex", flexWrap: "wrap", alignItems: "end" }} data-workbook-file>
      <h2 style={{ margin: 0, fontWeight: 600, fontSize: 15, flexBasis: "100%" }}>{words.heading}</h2>
      <label style={FIELD}>
        {words.file}
        <input type="file" name="file" accept="image/jpeg,image/png,application/pdf" required style={{ ...CONTROL, width: "100%" }} />
      </label>
      {text("title", words.title, 200, true)}
      {text("attribution", words.attribution, 500)}
      {text("licence", words.licence, 200)}
      {text("rightsNote", words.note, 2000)}
      <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }} disabled={busy}>
        {busy ? words.adding : words.add}
      </button>
      {error ? (
        <p role="alert" style={{ margin: 0, color: "var(--rust)", flexBasis: "100%" }}>
          {words.errors[error] ?? words.errors.failed}
        </p>
      ) : null}
    </form>
  );
}
