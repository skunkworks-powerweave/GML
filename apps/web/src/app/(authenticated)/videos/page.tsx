// /videos — library of all video_submissions, filter by status.
// 1:1 port of `videos.jsx` layout.
//
// Spec 126 (Workflow Run 10 frontend parity) — the "WhatsApp ingest log"
// header button used to point at /admin/audit?action=whatsapp. which
// matched zero rows (the audit-log surface has no LIKE filter). It now
// links to the dedicated /admin/whatsapp-log surface and is hidden from
// roles other than programme_admin + super_admin (programme oversight).
//
// Spec 132 (Workflow Run 11 frontend-parity) — the Upload button used to
// link to /uploads as a placeholder. It now opens a client-side modal
// (UploadModal) that surfaces the PRIMARY WhatsApp ingest path
// alongside the secondary direct-browser-upload path. The /uploads
// route still exists for the teacher's own "My Uploads" tray; the modal
// is the discovery point from the library header.
//
// Spec 129 (Workflow Run 11 frontend-parity closure): the status filter
// used to run client-side over a pre-fetched 100-row array. It now applies
// directly in the SQL WHERE so a future deep-paged library still narrows
// at the DB. Adds a ?source= filter (whatsapp / direct / external_link /
// google_drive) so operators can scope by ingest channel.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@gml/db";
import { videoSubmissions } from "@gml/db/schema";
import { auth } from "@/auth";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { actorFrom, lockedVideoScope, videoVisibilityFilter } from "@/lib/authz";
import { hasAnyRole } from "@gml/shared/auth/roles";
import { UploadModal } from "@/components/video/UploadModal";
import { whatsappPhoneForUsers } from "@/lib/env";
import { getSystemSettings } from "@/lib/system-settings";
import { signPosterUrls } from "@/lib/video/storage";
import { contextTypeLabel, isVideoProcessing, sourceLabel, statusLabel } from "@/lib/video/labels";
import { RefreshWhileProcessing } from "@/components/video/RefreshWhileProcessing";
import { parsePage } from "@/lib/observation/list";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("video");
  return { title: t("library.metaTitle") };
}

const STATE_CHIP: Record<string, string> = {
  ready: "chip-lichen",
  transcoding: "chip-saffron",
  queued: "chip",
  received: "chip",
  failed: "chip-rust",
  review_pending: "chip-saffron",
  reviewed: "chip-indigo",
};

/** Cards a page: a phone on 2G pays for each (about 2.7 KB of HTML plus its poster). */
const LIBRARY_PAGE_SIZE = 30;

const STATUS_VALUES = new Set([
  "received",
  "queued",
  "transcoding",
  "ready",
  "failed",
  "review_pending",
  "reviewed",
]);
const SOURCE_VALUES = new Set([
  "direct",
  "whatsapp",
  "external_link",
  "google_drive",
]);
type VideoStatus =
  | "received"
  | "queued"
  | "transcoding"
  | "ready"
  | "failed"
  | "review_pending"
  | "reviewed";
type VideoSource = "direct" | "whatsapp" | "external_link" | "google_drive";

export default async function VideoLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; source?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const t = await getTranslations("video");
  const intl = INTL_LOCALE[normalizeLocale(await getLocale())];
  const cardDate = (d: Date) => d.toLocaleDateString(intl, { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  const whatsappPhone = whatsappPhoneForUsers();
  const filter = STATUS_VALUES.has(sp.status ?? "") ? sp.status! : undefined;
  const sourceFilter = SOURCE_VALUES.has(sp.source ?? "") ? sp.source! : undefined;

  // Spec 126: only programme-oversight roles see the WhatsApp ingest log
  // header button. Teachers / observers / mentors get no affordance at all
  // (they would 403 at the page boundary anyway, but rendering a dead
  // button breaks the trust contract — same reasoning as Tier H spec 119).
  const session = await auth();
  const canSeeWhatsappLog = hasAnyRole(session?.user?.role, [
    "programme_admin",
    "super_admin",
  ]);

  // Spec 168 — surface the programme-configured default quality in the
  // upload modal's browser-upload explainer. Falls back to "480p" (the
  // shipped pipeline default) if the singleton row hasn't bootstrapped.
  const sysSettings = await getSystemSettings();

  // Spec 129: build the WHERE clause server-side from URL searchParams.
  const conds: SQL[] = [];

  // VISIBILITY SCOPE. Until now this query had no user predicate at all: its
  // only conditions were the optional status/source filters, so EVERY
  // authenticated user -- teachers included -- could page through the whole
  // programme's video library, mentorship meeting recordings and mentee
  // quarterly videos among them. Chained with the /videos/[id] IDOR, a teacher
  // could then open any of them.
  //
  // This has to be a WHERE clause rather than a post-fetch filter: the status
  // counts below aggregate over the same predicate, so filtering in JS would
  // still leak the totals.
  //
  // `scopeConds` is the part of the predicate BOTH queries must share. Keeping
  // it as its own array is the fix for a leak that survived the original
  // visibility work: the paragraph above was written, the row query was
  // corrected, and then the GROUP BY below was left with no predicate at all --
  // so a teacher was shown the row count of the entire programme's library
  // while being served none of it. The comment described the right design and
  // the code did not implement it, which is the failure mode a shared array
  // makes structurally impossible.
  const scopeConds: SQL[] = [];
  const actor = actorFrom(session);
  if (!actor) redirect("/login");
  const visibility = await videoVisibilityFilter(actor);
  if (visibility) scopeConds.push(visibility);
  // The section gate: mentorship and observation videos only once that
  // section is unlocked (own uploads excepted). Separate from the visibility
  // predicate, which is undefined for admins -- and admins are gated too.
  const locked = await lockedVideoScope(actor);
  if (locked) scopeConds.push(locked);

  // The source filter narrows BOTH: with ?source=whatsapp the chips should
  // count WhatsApp videos. The STATUS filter deliberately does not -- the chips
  // are per-status, so scoping them by the selected status would make every
  // chip but one read zero.
  if (sourceFilter) scopeConds.push(eq(videoSubmissions.source, sourceFilter as VideoSource));

  conds.push(...scopeConds);
  if (filter) conds.push(eq(videoSubmissions.status, filter as VideoStatus));

  const statusCountRows = await db
    .select({
      status: videoSubmissions.status,
      n: sql<number>`count(*)::int`.as("n"),
    })
    .from(videoSubmissions)
    .where(scopeConds.length === 0 ? undefined : and(...scopeConds))
    .groupBy(videoSubmissions.status);
  const totalVideos = statusCountRows.reduce((acc, r) => acc + r.n, 0);
  const countByStatus = (v: string) =>
    statusCountRows.find((r) => r.status === v)?.n ?? 0;
  const counts = {
    all: totalVideos,
    ready: countByStatus("ready"),
    transcoding: countByStatus("transcoding"),
    queued: countByStatus("queued"),
  };

  // PAGES, not the newest 100. The chips counted the whole set ("All 125")
  // while only 100 cards rendered and nothing reached the rest. A stale page
  // past the end is the last page.
  const matching = filter ? countByStatus(filter) : totalVideos;
  const lastPage = Math.max(1, Math.ceil(matching / LIBRARY_PAGE_SIZE));
  const page = Math.min(parsePage(sp.page), lastPage);

  const rows = await db
    .select({
      id: videoSubmissions.id,
      source: videoSubmissions.source,
      status: videoSubmissions.status,
      durationSec: videoSubmissions.durationSec,
      createdAt: videoSubmissions.createdAt,
      contextType: videoSubmissions.contextType,
      contextId: videoSubmissions.contextId,
      hlsKey: videoSubmissions.hlsMasterKey,
      posterKey: videoSubmissions.posterKey,
    })
    .from(videoSubmissions)
    .where(conds.length === 0 ? undefined : and(...conds))
    // id breaks ties, so the order is total and pages cannot overlap.
    .orderBy(desc(videoSubmissions.createdAt), desc(videoSubmissions.id))
    .limit(LIBRARY_PAGE_SIZE)
    .offset((page - 1) * LIBRARY_PAGE_SIZE);

  // The poster frame the worker made for each video, signed in one batch --
  // only for rows the scope above already allowed. Empty on a Storage error:
  // the cards then show their placeholder, as they always did.
  const posterUrls = await signPosterUrls(rows.map((r) => r.posterKey));
  const from = rows.length === 0 ? 0 : (page - 1) * LIBRARY_PAGE_SIZE + 1;
  const to = (page - 1) * LIBRARY_PAGE_SIZE + rows.length;
  const pageHref = (n: number) => {
    const qs = new URLSearchParams();
    if (filter) qs.set("status", filter);
    if (sourceFilter) qs.set("source", sourceFilter);
    qs.set("page", String(n));
    return `/videos?${qs.toString()}`;
  };

  // Per-status counts as a single GROUP BY, over the SAME visibility scope as
  // the rows above. Without `scopeConds` here this aggregate ran unfiltered, so
  // the chips reported totals for the whole programme -- including mentorship
  // recordings and mentee quarterly videos -- to a teacher who could open none
  // of them. A count is not a lesser disclosure than a row: "47 mentor
  // meetings" is exactly the fact the visibility scope exists to withhold.
  return (
    <div>
      {/* A video still processing: keep its status current without a reload. */}
      <RefreshWhileProcessing active={rows.some((r) => isVideoProcessing(r.status))} />
      <div className="page-header">
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div className="label">{t("library.label")}</div>
            <h1 className="serif" style={{ fontSize: 28, marginTop: 4 }}>{t("library.title")}</h1>
            <p style={{ color: "var(--ink-3)", marginTop: 6, maxWidth: 540 }}>
              {whatsappPhone ? t("library.introWithWhatsapp") : t("library.intro")}
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {/*
              Spec 132 — the upload trigger opens the WhatsApp / direct-upload
              modal, with the programme WhatsApp number from env.

              NO WHATSAPP_PHONE_NUMBER_ID FALLBACK. That variable is Meta's
              opaque phone-number ID for the Cloud API account -- a 15-digit
              internal identifier, not a dialable number. Being all digits, it
              passed every "looks like a number" check and was rendered into
              wa.me/<id>, which resolves to no WhatsApp account at all: a
              teacher on 2G following the programme's PRIMARY video path landed
              on "this person is not on WhatsApp". Resolving to null is
              correct, because the modal already hides the WhatsApp section
              entirely when the number is null. No link beats a wrong one.
            */}
            <UploadModal
              whatsappPhone={whatsappPhone}
              videoDefaultQuality={sysSettings?.videoDefaultQuality ?? "480p"}
            />
            {canSeeWhatsappLog && (
              <Link data-tour="videos-log" href="/admin/whatsapp-log" className="btn">{t("library.whatsappLog")}</Link>
            )}
          </div>
        </div>
      </div>

      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        <div className="card" style={{ display: "flex", padding: 10, gap: 12, alignItems: "center", flexWrap: "wrap" }} data-tour="videos-filter">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {(
              [
                { v: undefined, l: t("library.filter.all"), n: counts.all },
                { v: "ready", l: t("library.filter.ready"), n: counts.ready },
                { v: "transcoding", l: t("library.filter.transcoding"), n: counts.transcoding },
                { v: "queued", l: t("library.filter.queued"), n: counts.queued },
              ] as const
            ).map((f) => {
              const isActive = filter === f.v || (!filter && !f.v);
              const qs = new URLSearchParams();
              if (f.v) qs.set("status", f.v);
              if (sourceFilter) qs.set("source", sourceFilter);
              const q = qs.toString();
              const href = q ? `/videos?${q}` : "/videos";
              return (
                <Link
                  key={f.v ?? "all"}
                  href={href}
                  aria-current={isActive ? "page" : undefined}
                  className="btn btn-sm"
                  style={{
                    background: isActive ? "var(--ink)" : "transparent",
                    color: isActive ? "var(--paper)" : "var(--ink-2)",
                    borderColor: isActive ? "var(--ink)" : "transparent",
                    boxShadow: "none",
                    textDecoration: "none",
                  }}
                >
                  {f.l} <span style={{ fontWeight: 400, marginLeft: 4 }}>{f.n}</span>
                </Link>
              );
            })}
          </div>
          <div style={{ width: 1, height: 20, background: "var(--line)" }} />
          <form method="GET" action="/videos" style={{ display: "contents" }}>
            {filter ? <input type="hidden" name="status" value={filter} /> : null}
            <select
              name="source"
              aria-label={t("library.sourceFilter.label")}
              defaultValue={sourceFilter ?? ""}
              className="text"
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              <option value="">{t("library.sourceFilter.all")}</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="direct">{t("library.sourceFilter.direct")}</option>
              <option value="external_link">{t("library.sourceFilter.externalLink")}</option>
              <option value="google_drive">{t("library.sourceFilter.googleDrive")}</option>
            </select>
            <button type="submit" className="btn btn-sm">
              {t("library.apply")}
            </button>
          </form>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <span className="chip">{t("library.showing", { from, to, total: matching })}</span>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="card card-hi" style={{ padding: 32, color: "var(--ink-3)" }}>{t("library.empty")}</div>
        ) : (
          // One card per row on a phone, three on a desktop. An inline
          // repeat(3, 1fr) held at every width: 104 px cards on a phone,
          // their status chips clipped.
          <div className="grid grid-cols-1 gap-[14px] sm:grid-cols-2 md:grid-cols-3" data-tour="videos-list">
            {rows.map((v) => (
              <Link
                key={v.id}
                href={`/videos/${v.id}`}
                className="card card-hi"
                style={{
                  overflow: "hidden",
                  textDecoration: "none",
                  color: "var(--ink)",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <div style={{ position: "relative", aspectRatio: "16/9", background: "var(--paper-2)" }}>
                  {v.posterKey && posterUrls.get(v.posterKey) ? (
                    // lazy: about 13 KB each, fetched only when scrolled into
                    // view -- a library of 100 on a 2G phone otherwise pays for
                    // every one up front.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={posterUrls.get(v.posterKey)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : null}
                  <span
                    style={{
                      position: "absolute",
                      inset: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--ink-3)",
                      fontFamily: "var(--mono)",
                      fontSize: 11,
                    }}
                  >
                    {v.hlsKey ? t("library.clickToPlay") : t("library.noPreview")}
                  </span>
                  {v.status !== "ready" && (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        background: "rgba(28,24,22,0.65)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "var(--paper)",
                        fontFamily: "var(--mono)",
                        fontSize: 12,
                        gap: 8,
                      }}
                    >
                      {t("library.statusOverlay", { status: statusLabel(t, v.status) })}
                    </div>
                  )}
                </div>
                <div style={{ padding: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="mono" style={{ fontSize: 10, color: "var(--ink-3)" }}>{v.id.slice(0, 10)}</span>
                    <span className={`chip ${STATE_CHIP[v.status] ?? ""}`}>{statusLabel(t, v.status)}</span>
                  </div>
                  <div style={{ fontWeight: 500, marginTop: 6, fontSize: 13 }}>{contextTypeLabel(t, v.contextType)}</div>
                  <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
                    {v.durationSec
                      ? t("library.viaDuration", { source: sourceLabel(t, v.source), minutes: Math.floor(v.durationSec / 60) })
                      : t("library.via", { source: sourceLabel(t, v.source) })}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      marginTop: 8,
                      fontSize: 11,
                      color: "var(--ink-3)",
                      fontFamily: "var(--mono)",
                    }}
                  >
                    <span>
                      {v.createdAt ? cardDate(new Date(v.createdAt)) : "—"}
                    </span>
                    <span>{sourceLabel(t, v.source)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
        {lastPage > 1 ? (
          <nav aria-label={t("library.pages")} style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            {page > 1 ? (
              <Link href={pageHref(page - 1)} className="btn btn-sm">
                {t("library.previous")}
              </Link>
            ) : null}
            {page < lastPage ? (
              <Link href={pageHref(page + 1)} className="btn btn-sm">
                {t("library.next")}
              </Link>
            ) : null}
          </nav>
        ) : null}
      </div>
    </div>
  );
}
