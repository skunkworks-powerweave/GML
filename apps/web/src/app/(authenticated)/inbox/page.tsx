// /inbox — per-user notifications feed.
// Spec 070: unread-first feed grouped by date, filter tabs, mark-all-read form.
// Schema: notifications (spec 025). Retention ≤ 90 days via packages/db retention script.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { notifications } from "@gml/db/schema";
import { auth } from "@/auth";
import { notificationKindFilter } from "@/lib/notification-kinds";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { hrefForEntity, openHref } from "./links";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("inbox") };
}

type Translate = Awaited<ReturnType<typeof getTranslations>>;

// Kind → emoji glyph. Unknown kinds fall back to the bell.
const KIND_ICON: Record<string, string> = {
  "cycle.assigned": "📋",
  "video.transcoded": "🎥",
  "meeting.scheduled": "📅",
  "meeting.cancelled": "🚫",
  "quiz.due": "❓",
};

// Where an item goes when opened: ./links.ts, shared with the open route.

// Bucket a notification's createdAt against the request-time clock.
// Local-time aware so "Today" follows the operator's wall clock, not UTC.
function bucketFor(createdAt: Date, now: Date): "today" | "yesterday" | "week" | "older" {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);
  const weekStart = new Date(todayStart);
  weekStart.setDate(weekStart.getDate() - 6);

  if (createdAt >= todayStart) return "today";
  if (createdAt >= yesterdayStart) return "yesterday";
  if (createdAt >= weekStart) return "week";
  return "older";
}

// A notification's kind and entity type are codes ("cycle.assigned",
// "observation_cycle"). The row names them in the reader's language
// (home.inbox.kind.* / home.inbox.entity.*); a code with no label yet is shown
// as it is stored.
const KIND_KEY: Record<string, string> = {
  "helpdesk.ticket": "helpdeskTicket",
  "cycle.assigned": "cycleAssigned",
  "cycle.complete": "cycleComplete",
  "video.transcoded": "videoTranscoded",
  "video.review_pending": "videoReviewPending",
  "meeting.scheduled": "meetingScheduled",
  sign_in: "signIn",
  "meeting.cancelled": "meetingCancelled",
  "pairing.final_submitted": "pairingFinalSubmitted",
  "digest.weekly": "digestWeekly",
  "quiz.due": "quizDue",
  approval: "approval",
  workbook: "workbook",
};
const ENTITY_TYPES = new Set([
  "approval",
  "lesson_plan",
  "assessment",
  "teach_back",
  "observation_signoff",
  "cycle",
  "observation_cycle",
  "video",
  "video_submission",
  "meeting",
  "mentor_pairing",
  "pairing",
  "quiz",
  "session",
  "workbook_release",
  "workbook_open",
  "workbook_due",
  "rtt_session",
]);

// Short relative timestamp ("now", "5m", "2h", "Yesterday", "Mon 14 Apr"), in
// the reader's language; `intl` is the Intl locale for the date.
function shortTime(createdAt: Date, now: Date, t: Translate, intl: string): string {
  const diffMs = now.getTime() - createdAt.getTime();
  const mins = Math.round(diffMs / 60_000);
  if (mins < 1) return t("time.now");
  if (mins < 60) return t("time.minutes", { count: mins });
  const hours = Math.round(mins / 60);
  if (hours < 24) return t("time.hours", { count: hours });
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);
  if (createdAt >= yesterdayStart && createdAt < todayStart) return t("time.yesterday");
  return createdAt.toLocaleDateString(intl, { weekday: "short", day: "numeric", month: "short" });
}

type Row = {
  id: string;
  kind: string;
  subject: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: Date | null;
  createdAt: Date;
};

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const sp = await searchParams;
  const filter = sp.filter === "unread" ? "unread" : "all";
  const t = await getTranslations("home.inbox");
  const tNav = await getTranslations("nav");
  const tAction = await getTranslations("action");
  const intl = INTL_LOCALE[normalizeLocale(await getLocale())];

  // Unread-first, then most recent. Mirrors the (user_id, read_at, created_at) index from spec 025.
  // Drizzle's asc().nullsFirst() is not stable across pg-core minors — sql literal is the documented path.
  // The same kind filter the topbar bell applies. Without it the two disagreed:
  // the bell counted only enabled kinds, the page listed everything, so the
  // badge and the list it links to could show different numbers. See
  // lib/notification-kinds.ts for why this lives in one place now.
  const kindFilter = await notificationKindFilter();
  const whereClause =
    filter === "unread"
      ? and(eq(notifications.userId, userId), isNull(notifications.readAt), kindFilter)
      : and(eq(notifications.userId, userId), kindFilter);

  const rows: Row[] = await db
    .select({
      id: notifications.id,
      kind: notifications.kind,
      subject: notifications.subject,
      body: notifications.body,
      entityType: notifications.entityType,
      entityId: notifications.entityId,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(whereClause)
    .orderBy(sql`${notifications.readAt} ASC NULLS FIRST`, sql`${notifications.createdAt} DESC`)
    .limit(50);

  const now = new Date();
  // COUNTED, not read off the 50-row slice: past fifty the header said "50
  // unread" while the bell -- which counts every row -- said more.
  const [counts] = await db
    .select({
      unread: sql<number>`count(*) FILTER (WHERE ${notifications.readAt} IS NULL)::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), kindFilter));
  const unreadCount = counts?.unread ?? 0;
  const totalShown = counts?.total ?? 0;

  // Partition into buckets, preserving the unread-first ordering inside each bucket.
  const buckets: Record<"today" | "yesterday" | "week" | "older", Row[]> = {
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };
  for (const r of rows) {
    buckets[bucketFor(r.createdAt, now)].push(r);
  }
  const bucketOrder: Array<"today" | "yesterday" | "week" | "older"> = ["today", "yesterday", "week", "older"];

  return (
    <div>
      <div className="page-header">
        <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-3)" }}>
              {tAction("notifications")}
            </div>
            <h1 style={{ fontFamily: "var(--serif)", fontSize: 32, marginTop: 4 }}>{tNav("inbox")}</h1>
            <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>
              {t("counts", { unread: unreadCount, total: totalShown })}
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            {/* Filter tabs — Unread / All. aria-current: which tab is on was shown
                only visually (fill and weight), so a screen reader never said. */}
            <nav style={{ display: "flex", flexWrap: "wrap", gap: 8 }} data-tour="inbox-filter">
              <Link
                href="/inbox?filter=unread"
                aria-current={filter === "unread" ? "page" : undefined}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  height: 34,
                  padding: "0 14px",
                  borderRadius: 999,
                  fontSize: 13,
                  textDecoration: "none",
                  background: filter === "unread" ? "var(--navy)" : "var(--card-hi)",
                  color: filter === "unread" ? "var(--card-hi)" : "var(--ink)",
                  fontWeight: filter === "unread" ? 700 : 500,
                  border: filter === "unread" ? "1px solid var(--navy)" : "1px solid var(--line-2)",
                }}
              >
                {t("filterUnread")}
                {unreadCount > 0 ? (
                  <span style={{ marginLeft: 4 }}>· {unreadCount}</span>
                ) : null}
              </Link>
              <Link
                href="/inbox"
                aria-current={filter === "all" ? "page" : undefined}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  height: 34,
                  padding: "0 14px",
                  borderRadius: 999,
                  fontSize: 13,
                  textDecoration: "none",
                  background: filter === "all" ? "var(--navy)" : "var(--card-hi)",
                  color: filter === "all" ? "var(--card-hi)" : "var(--ink)",
                  fontWeight: filter === "all" ? 700 : 500,
                  border: filter === "all" ? "1px solid var(--navy)" : "1px solid var(--line-2)",
                }}
              >
                {t("filterAll")}
              </Link>
            </nav>

            {/* Mark all read — POSTs to /api/notifications/mark-read (endpoint not in this spec). */}
            <form action="/api/notifications/mark-read" method="post" data-tour="inbox-mark">
              <button
                type="submit"
                disabled={unreadCount === 0}
                style={{
                  minHeight: 34,
                  padding: "0 4px",
                  background: "transparent",
                  border: 0,
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: unreadCount === 0 ? "var(--ink-4)" : "var(--teal-deep)",
                  cursor: unreadCount === 0 ? "not-allowed" : "pointer",
                  fontFamily: "var(--sans)",
                }}
              >
                {t("markAllRead")}
              </button>
            </form>
          </div>
        </header>
      </div>

      <div className="page-body">
        {rows.length === 0 ? (
          <section
            style={{
              padding: 48,
              textAlign: "center",
              background: "var(--card-hi)",
              border: "1px solid var(--line)",
              borderRadius: "var(--r-3)",
            }}
          >
            <div style={{ fontSize: 40, marginBottom: 8 }}>📭</div>
            <h2 style={{ fontFamily: "var(--serif)", fontSize: 20, marginBottom: 6 }}>
              {filter === "unread" ? t("empty.unread") : t("empty.all")}
            </h2>
            <p style={{ color: "var(--ink-3)", fontSize: 13, maxWidth: 420, margin: "0 auto" }}>
              {t.rich("empty.body", {
                link: (chunks) => (
                  <Link href="/dashboard" style={{ color: "var(--indigo)" }}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          </section>
        ) : (
          <section style={{ display: "flex", flexDirection: "column", gap: 22 }} data-tour="inbox-list">
            {bucketOrder.map((bucket) => {
              const bucketRows = buckets[bucket];
              if (bucketRows.length === 0) return null;
              return (
                <div key={bucket}>
                  <h2
                    style={{
                      fontSize: 10,
                      textTransform: "uppercase",
                      letterSpacing: "0.08em",
                      color: "var(--ink-3)",
                      marginBottom: 10,
                      fontWeight: 600,
                    }}
                  >
                    {t(`bucket.${bucket}`)}
                    <span style={{ marginLeft: 6, fontFamily: "var(--mono)", color: "var(--ink-4)" }}>
                      {bucketRows.length}
                    </span>
                  </h2>
                  <ul
                    style={{
                      listStyle: "none",
                      margin: 0,
                      padding: 0,
                      display: "grid",
                      gap: 0,
                      border: "1px solid var(--line)",
                      borderRadius: "var(--r-3)",
                      overflow: "hidden",
                    }}
                  >
                    {bucketRows.map((row, i) => (
                      <NotificationRow key={row.id} row={row} first={i === 0} now={now} t={t} intl={intl} />
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </div>
  );
}

function NotificationRow({ row, first, now, t, intl }: { row: Row; first: boolean; now: Date; t: Translate; intl: string }) {
  const unread = row.readAt === null;
  const icon = KIND_ICON[row.kind] ?? "🔔";
  // Every item opens through the route that marks it read, and lands on its
  // entity (or back here when it has none). A plain <a>, not next/link: a
  // viewport prefetch of that GET would mark items read unseen.
  const href = openHref(row.id);
  const destination = hrefForEntity(row.entityType, row.entityId);

  const rowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: 12,
    padding: "12px 14px",
    background: unread ? "var(--card-hi)" : "var(--paper-2)",
    // Rows divided by a rule; the list's own border is the first row's top.
    borderTop: first ? undefined : "1px solid var(--line)",
    textDecoration: "none",
    color: "var(--ink)",
  };

  const content = (
    <>
      <span
        aria-hidden
        style={{
          flexShrink: 0,
          width: 28,
          height: 28,
          borderRadius: 999,
          background: unread ? "var(--indigo-soft)" : "var(--paper-3)",
          color: unread ? "var(--indigo)" : undefined,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 14,
        }}
      >
        {icon}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontWeight: unread ? 700 : 500,
            fontSize: 14,
            color: "var(--ink)",
          }}
        >
          {row.subject}
        </div>
        {row.body ? (
          <div
            style={{
              color: "var(--ink-3)",
              fontSize: 12,
              marginTop: 2,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {row.body}
          </div>
        ) : null}
        <div style={{ marginTop: 4, fontSize: 12.5, color: "var(--slate)", fontFamily: "var(--sans)" }}>
          {KIND_KEY[row.kind] ? t(`kind.${KIND_KEY[row.kind]}`) : row.kind}
          {row.entityType ? " · " : null}
          {row.entityType ? (ENTITY_TYPES.has(row.entityType) ? t(`entity.${row.entityType}`) : row.entityType) : null}
        </div>
      </div>
      <span style={{ flexShrink: 0, fontSize: 12.5, color: "var(--slate)", fontFamily: "var(--sans)" }}>
        {shortTime(row.createdAt, now, t, intl)}
      </span>
    </>
  );

  return (
    <li>
      <a
        href={href}
        style={rowStyle}
        aria-label={
          unread
            ? t(destination ? "rowUnread" : "rowUnreadMarkRead", { subject: row.subject })
            : row.subject
        }
      >
        {content}
      </a>
    </li>
  );
}
