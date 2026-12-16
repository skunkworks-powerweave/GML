"use client";

// The top of the Help panel: tours, the user guides and, on a UAT deployment,
// the feedback form.

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { helpConfig, sendUatFeedback } from "@/lib/tour/actions";
import { FEEDBACK_KINDS_UI, type FeedbackKind } from "./kinds";
import { TOUR_EVENT, resumeTour, savedTour, type SavedTour } from "./PageTour";

type Config = NonNullable<Awaited<ReturnType<typeof helpConfig>>>;

export function HelpActions({ onClose }: { onClose: () => void }) {
  const t = useTranslations("help.client.tourMenu");
  const [config, setConfig] = useState<Config | null>(null);
  const [saved, setSaved] = useState<SavedTour | null>(null);
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    let live = true;
    helpConfig()
      .then((c) => {
        if (!live || !c) return;
        setConfig(c);
        const s = savedTour(c.owner);
        setSaved(s && s.status !== "done" ? s : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const tourThisPage = () => {
    onClose();
    // After the panel has gone, so its own controls are not what gets measured.
    window.setTimeout(() => window.dispatchEvent(new Event(TOUR_EVENT)), 50);
  };
  const restart = async () => {
    await fetch("/api/user-prefs", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ftuxSeenAt: null }) });
    // A full load on purpose: the welcome is decided again from the saved preference.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/dashboard");
  };

  return (
    <div data-help-actions style={{ display: "grid", gap: 8, padding: "12px 18px", borderBottom: "1px solid var(--line)", maxHeight: "55%", overflowY: "auto" }}>
      <button type="button" className="btn btn-primary" onClick={tourThisPage}>
        {t("page")}
      </button>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" className="btn btn-sm" onClick={() => void restart()}>
          {t("intro")}
        </button>
        {saved ? (
          <button type="button" className="btn btn-sm" onClick={() => (onClose(), resumeTour(saved))}>
            {t("resume")}
          </button>
        ) : null}
        {config?.feedback ? (
          <button type="button" className="btn btn-sm" aria-expanded={reporting} onClick={() => setReporting((v) => !v)}>
            {t("report")}
          </button>
        ) : null}
      </div>
      {reporting ? <FeedbackForm /> : null}
      {config?.guides.length ? (
        <details>
          <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600 }}>{t("guide")}</summary>
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 14, display: "grid", gap: 6 }}>
            {config.guides.map((g) => (
              <li key={g}>
                <a href={`/api/guide?doc=${g}`} download>
                  {t(g)}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function FeedbackForm() {
  const t = useTranslations("help.client.feedback");
  const tm = useTranslations("help.client.tourMenu");
  const [kind, setKind] = useState<FeedbackKind>("works");
  const [testId, setTestId] = useState("");
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setState("sending");
    const width = window.innerWidth;
    const device = width < 768 ? "phone" : width < 1024 ? "tablet" : "computer";
    const done = await sendUatFeedback({ kind, testId, comment, pathname: window.location.pathname, device }).catch(() => ({ ok: false }));
    setState(done.ok ? "sent" : "failed");
  };

  if (state === "sent") return <p role="status">{t("sent")}</p>;
  return (
    <form onSubmit={send} style={{ display: "grid", gap: 8, fontSize: 14 }}>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 4 }}>
        <legend style={{ fontWeight: 600, marginBottom: 4 }}>{t("legend")}</legend>
        {FEEDBACK_KINDS_UI.map((k) => (
          <label key={k} style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 28 }}>
            <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
            {t(k)}
          </label>
        ))}
      </fieldset>
      <label style={{ display: "grid", gap: 4 }}>
        {t("testId")}
        <input className="text" value={testId} maxLength={12} onChange={(e) => setTestId(e.target.value)} />
      </label>
      <label style={{ display: "grid", gap: 4 }}>
        {t("comment")}
        <textarea className="text" rows={3} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} />
      </label>
      <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("privacy")}</p>
      {state === "failed" ? <p role="alert">{tm("failed")}</p> : null}
      <button type="submit" className="btn btn-sm btn-primary" disabled={state === "sending"}>
        {t("send")}
      </button>
    </form>
  );
}
