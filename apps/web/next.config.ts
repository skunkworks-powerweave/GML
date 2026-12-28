import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Points next-intl at src/i18n/request.ts. Without this wrapper the request
// config is never loaded and every server-side getTranslations() call throws
// "Couldn't find next-intl config file" AT REQUEST TIME -- `next build` passes.
// That is what made /login return HTTP 500 in the production image (B12).
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Required for the production Docker image — bundles only runtime deps into .next/standalone.
  output: "standalone",
  // No "X-Powered-By: Next.js" header: it tells a scanner which advisories to try.
  poweredByHeader: false,
  // `next dev` prints every server action with its arguments: a participant's private note among them.
  logging: { serverFunctions: false },
  // forbidden(): the only way to send the refusal page with a real 403. Next resets the status of a
  // page reached by a proxy rewrite to 200 (app/forbidden/page.tsx; e2e 02 asserts the 403).
  experimental: { authInterrupts: true },
};

export default withNextIntl(nextConfig);
