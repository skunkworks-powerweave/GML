// /scorm-app/<module> -- a SCORM module in the browser window the phone app opens
// (WP 7.5; lib/scorm/launch.ts). The same player as /scorm/<module>, without the
// website around it: no menu, no tour, no link that leads into the website. It
// takes the window's cookie and nothing else; without a good one the browser goes
// to the one plain page that says to open the lesson again from the app.

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { db } from "@gml/db";
import { userPrefs } from "@gml/db/schema";
import { ScormPlayer } from "@/app/(authenticated)/scorm/[id]/player";
import { clientMessages, LOCALE_FONT_FAMILY, LOCALE_HTML_LANG, normalizeLocale } from "@/i18n/config";
import { launchViewer } from "@/lib/scorm/launch";
import { playerStart } from "@/lib/scorm/serve";

export const dynamic = "force-dynamic";

export default async function ScormAppPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await launchViewer((await params).id);
  if (!viewer) redirect("/api/scorm/open");
  const { pkg } = viewer;
  const [{ src, init }, [saved]] = await Promise.all([
    playerStart(viewer.id, pkg, `/api/scorm/app/${pkg.id}/content`),
    db.select({ language: userPrefs.uiLanguage }).from(userPrefs).where(eq(userPrefs.userId, viewer.id)).limit(1),
  ]);
  // Her own saved language: this window has no session and no language cookie to go by.
  const locale = normalizeLocale(saved?.language);
  return (
    <NextIntlClientProvider locale={locale} messages={{ rtt: clientMessages(locale).rtt! }}>
      <main lang={LOCALE_HTML_LANG[locale]} style={{ fontFamily: LOCALE_FONT_FAMILY[locale], display: "grid", gap: 10, padding: 12 }}>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 20, margin: 0 }}>{pkg.title}</h1>
        {/* Whose lesson this is: a ticket may have been opened by somebody else. */}
        <p style={{ margin: 0 }}>{init.studentName}</p>
        <ScormPlayer packageId={pkg.id} src={src} title={pkg.title} commitUrl={`/api/scorm/app/${pkg.id}/attempts?of=${viewer.id}`} init={init} />
      </main>
    </NextIntlClientProvider>
  );
}
