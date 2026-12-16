// /rtt/subject/[id]/reading/[readingId] -- a reading's PDF in the watermarked viewer.
//
// The reading is loaded through the same scope predicate as the subject page (lib/rtt/scope.ts), and
// must belong to THE subject in the URL and have an uploaded PDF, so a subject the viewer is not shown,
// a reading of another subject and a reading that is only a link are all a 404. The bytes come from
// /api/media/reading/[id], which checks the scope again and audits the read, so this page writes no
// audit row of its own and sends no client ping (resourceId is left out on purpose).
//
// Test: tests/behaviour/rtt-reading-pdf.test.ts.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@gml/db";
import { rttReadings, rttSubjects } from "@gml/db/schema";
import { auth } from "@/auth";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import { uuidOrNotFound } from "@/lib/ids";
import { isReadingFileKey } from "@/lib/rtt/reading-file";
import { rttScope } from "@/lib/rtt/scope";
import { actorFrom } from "@/lib/visibility";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("repo"))("view.metaTitle") };
}

export default async function ReadingViewPage({ params }: { params: Promise<{ id: string; readingId: string }> }) {
  const session = await auth();
  const actor = actorFrom(session);
  if (!actor) redirect("/login");
  const raw = await params;
  const subjectId = uuidOrNotFound(raw.id);
  const readingId = uuidOrNotFound(raw.readingId);

  const scope = await rttScope(db, actor);
  const [row] = await db
    .select({ title: rttReadings.title, fileKey: rttReadings.fileKey, subject: rttSubjects.name })
    .from(rttReadings)
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttReadings.rttSubjectId))
    .where(and(eq(rttReadings.id, readingId), eq(rttReadings.rttSubjectId, subjectId), isNotNull(rttReadings.fileKey), scope.subjectWhere))
    .limit(1);
  if (!row || !isReadingFileKey(row.fileKey)) notFound();

  const t = await getTranslations("repo");
  const watermark = `${session?.user?.email ?? session?.user?.name ?? t("view.watermarkFallback")} · OBS-CONFIDENTIAL`;
  return (
    <div>
      <header style={{ marginBottom: 18 }}>
        <Link data-tour="reading-back" href={`/rtt/subject/${subjectId}`} style={{ fontSize: 12, color: "var(--ink-3)", textDecoration: "none" }}>
          ← {row.subject}
        </Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 24, marginTop: 8 }}>{row.title}</h1>
      </header>
      <section style={{ maxWidth: 1080 }}>
        <PdfViewer src={`/api/media/reading/${readingId}`} watermark={watermark} />
      </section>
      <footer data-tour="reading-note"
        style={{ marginTop: 14, maxWidth: 1080, padding: "10px 14px", background: "var(--card-hi)", border: "1px solid var(--line)", borderRadius: "var(--r-2)", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.55 }}
      >
        {t("view.footer")}
      </footer>
    </div>
  );
}
