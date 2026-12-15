// The timeline's words: turns a cycle's events (lib/observation/timeline.ts) into the strings the
// CycleTimeline component shows. One place, so My Record and the cycle page say the same things.

import type { TimelineItem } from "@/components/observation/CycleTimeline";
import type { TimelineEvent } from "@/lib/observation/timeline";

type T = (key: string, values?: Record<string, string | number>) => string;

export function timelineItems(events: TimelineEvent[], t: T, fmt: (d: Date) => string): TimelineItem[] {
  return events.map((e) => {
    const planned = e.key === "scheduled" && e.at !== null && e.at.getTime() > Date.now();
    const when = e.at ? (planned ? t("timeline.planned", { date: fmt(e.at) }) : t("timeline.on", { date: fmt(e.at) })) : t("timeline.notYet");
    let extra: string | null = null;
    if (e.detail && "evidence" in e.detail) extra = t("timeline.evidence", { count: e.detail.evidence });
    if (e.detail && "decision" in e.detail) extra = t(`timeline.decision.${e.detail.decision}`);
    return { key: e.key, label: t(`timeline.step.${e.key}`), stateKey: e.state, stateLabel: t(`timeline.state.${e.state}`), when, who: e.by ? t("timeline.by", { name: e.by }) : null, extra };
  });
}
