"use client";

// The tour of the page that is open: asked for from the Help panel, fetched
// from lib/tour/actions, drawn with the same overlay as the first-run tour.
// Progress is kept in this browser under a key that stands for the signed-in
// person, so another login on a shared device sees none of it. It holds a page
// address and a step number, nothing anyone typed.

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { TourOverlay, hasTarget, type OverlayStep } from "@/components/ftux/FTUXTour";
import { helpConfig, pageTour } from "@/lib/tour/actions";

export const TOUR_EVENT = "gml:tour";
const PENDING = "gml-tour-resume";

export type SavedTour = { path: string; id: string; v: number; step: number; status: "open" | "skipped" | "done" };

const store = (owner: string) => `gml-tour:${owner}`;

export function savedTour(owner: string): SavedTour | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(store(owner)) ?? "null") as SavedTour | null;
    return v && typeof v.path === "string" && v.path.startsWith("/") && !/^\/[/\\]/.test(v.path) ? v : null;
  } catch {
    return null;
  }
}

function save(owner: string, value: SavedTour): void {
  try {
    window.localStorage.setItem(store(owner), JSON.stringify(value));
  } catch {
    // Storage off or full: the tour still runs, it just cannot be resumed.
  }
}

/** Go back to the page of an unfinished tour and carry on from its step. */
export function resumeTour(saved: SavedTour): void {
  window.sessionStorage.setItem(PENDING, saved.path);
  // A full load on purpose: it starts the tour even when she is already on that page.
  window.location.assign(saved.path);
}

type Running = { owner: string; path: string; id: string; v: number; steps: OverlayStep[] };

export function PageTour() {
  const pathname = usePathname();
  const t = useTranslations("help.client.tourMenu");
  const [run, setRun] = useState<Running | null>(null);
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  // Another page: its predecessor's tour and message are gone (adjusted while rendering, not in an effect).
  const [at, setAt] = useState(pathname);
  if (at !== pathname) {
    setAt(pathname);
    setRun(null);
    setNote(null);
  }

  const start = useCallback(
    async (resume: boolean) => {
      const path = window.location.pathname;
      try {
        const [tour, config] = await Promise.all([pageTour(path), helpConfig()]);
        if (!tour || !config) return setNote(t("none"));
        const there = tour.steps.filter((s) => hasTarget(s.target));
        // Nothing on screen to point at (an empty or refused page): read the steps as cards.
        const steps = there.length ? there : tour.steps;
        const last = resume ? savedTour(config.owner) : null;
        setIndex(last && last.id === tour.id && last.v === tour.v ? Math.min(last.step, steps.length - 1) : 0);
        setRun({ owner: config.owner, path, id: tour.id, v: tour.v, steps });
      } catch {
        setNote(t("failed"));
      }
    },
    [t],
  );

  useEffect(() => {
    const on = () => void start(false);
    window.addEventListener(TOUR_EVENT, on);
    return () => window.removeEventListener(TOUR_EVENT, on);
  }, [start]);

  useEffect(() => {
    if (window.sessionStorage?.getItem(PENDING) !== pathname) return;
    window.sessionStorage.removeItem(PENDING);
    // The page's own cards arrive just after its address does.
    const wait = window.setTimeout(() => void start(true), 700);
    return () => window.clearTimeout(wait);
  }, [pathname, start]);

  useEffect(() => {
    if (run) save(run.owner, { path: run.path, id: run.id, v: run.v, step: index, status: "open" });
  }, [run, index]);

  const close = useCallback(
    (status: "skipped" | "done") => {
      if (run) save(run.owner, { path: run.path, id: run.id, v: run.v, step: index, status });
      setRun(null);
    },
    [run, index],
  );
  const skip = useCallback(() => close("skipped"), [close]);

  if (note) {
    return (
      <div role="status" className="card" style={{ position: "fixed", left: 12, right: 12, bottom: 90, margin: "0 auto", maxWidth: 360, zIndex: 210, padding: 14, display: "flex", gap: 10, alignItems: "center" }}>
        <span style={{ flex: 1, fontSize: 14 }}>{note}</span>
        <button type="button" className="btn btn-sm" onClick={() => setNote(null)}>
          OK
        </button>
      </div>
    );
  }
  if (!run) return null;
  return <TourOverlay steps={run.steps} index={index} onIndex={setIndex} onSkip={skip} onDone={() => close("done")} />;
}
