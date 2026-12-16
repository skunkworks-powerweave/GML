// /repo/resource/[id]/view — in-browser PDF viewer (SM-4 deterrence stack).
//
// Server responsibilities:
//   1. auth() gate → /login redirect for anon.
//   2. Resolve the resource by id (must be active, must have a fileKey).
//   3. Point the viewer at /api/media/pdf/[id], a route that re-checks the
//      session on every request and streams the bytes. It used to mint a
//      5-minute HMAC token instead -- over a bucket named `gml-resources` that
//      nothing ever created, so every view 502'd, and as a bearer capability
//      that kept working after the viewer's session ended.
//   4. recordAudit({ action: "resource.pdf.view", entityType: "resource",
//      entityId: id }) — required by SM-9. Best-effort (the helper swallows
//      errors so a broken audit table can't take the viewer down).
//   5. Render <PdfViewer> + the SM-4 disclosure footer.
//
// Anti-download is a deterrent, not DRM — we say so out loud in the footer.

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { and, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { resources } from "@gml/db/schema";
import { auth } from "@/auth";
import { uuidOrNotFound } from "@/lib/ids";
import { recordAudit } from "@/lib/audit";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import { enumLabel } from "@/components/repo/repo-i18n";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("repo");
  return { title: t("view.metaTitle") };
}

export default async function RepoResourceViewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  // A malformed id names no record: 404, not a Postgres 22P02 and a 500.
  const id = uuidOrNotFound((await params).id);

  const [res] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.active, true)))
    .limit(1);
  if (!res) notFound();
  if (!res.fileKey) notFound();


  // SM-9 audit — every PDF view is recorded with user + entity + IP.
  // piiAudited=false because resources themselves don't carry learner PII;
  // the audit row's own metadata captures who viewed which document.
  void recordAudit({
    action: "resource.pdf.view",
    entityType: "resource",
    entityId: id,
    metadata: { piiAudited: false, kind: res.kind, fileKey: res.fileKey },
  });

  // Proxied through the app rather than redirected to a signed Storage URL, so
  // the document cannot be reopened from browser history without a session.
  // This also corrects the bucket: the old token named `gml-resources`, which
  // nothing ever created, so every PDF view 502'd.
  const signedUrl = `/api/media/pdf/${res.id}`;

  const t = await getTranslations("repo");
  // The tag is a fixed code burned into screenshots; only the fallback for a
  // viewer with neither email nor name is a word, in their language.
  const watermark = `${session.user.email ?? session.user.name ?? t("view.watermarkFallback")} · OBS-CONFIDENTIAL`;
  const kindLabel = enumLabel(t, "resourceKind", res.kind);

  return (
    <div>
      <header style={{ marginBottom: 18 }}>
        <Link
          href={`/repo/resource/${res.id}`}
          style={{ fontSize: 12, color: "var(--ink-3)", textDecoration: "none" }}
        >
          ← {res.name}
        </Link>
        <div
          style={{
            fontSize: 10,
            textTransform: "uppercase",
            letterSpacing: "0.08em",
            color: "var(--ink-3)",
            marginTop: 8,
          }}
        >
          {kindLabel}{" "}
          <span style={{ fontFamily: "var(--mono)", textTransform: "none", letterSpacing: 0 }}>
            · {res.id.slice(0, 8)}
          </span>
        </div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 24, marginTop: 4 }}>
          {res.name}
        </h1>
        <p style={{ color: "var(--ink-3)", fontSize: 12, marginTop: 4 }}>
          {t("view.note")}
        </p>
      </header>

      <section data-tour="pdf-viewer" style={{ maxWidth: 1080 }}>
        <PdfViewer src={signedUrl} watermark={watermark} resourceId={res.id} />
      </section>

      {/* SM-4 disclosure footer — anti-download deterrent is honest about its limits. */}
      <footer data-tour="pdf-note"
        style={{
          marginTop: 14,
          maxWidth: 1080,
          padding: "10px 14px",
          background: "var(--card-hi)",
          border: "1px solid var(--line)",
          borderRadius: "var(--r-2)",
          fontSize: 12,
          color: "var(--ink-3)",
          lineHeight: 1.55,
        }}
      >
        {t("view.footer")}
      </footer>
    </div>
  );
}
