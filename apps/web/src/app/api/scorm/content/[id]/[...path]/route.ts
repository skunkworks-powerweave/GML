// GET /api/scorm/content/<package id>/<path...> -- one file of a SCORM
// package, served from the application's OWN origin.
//
// WHY SAME-ORIGIN. A SCO finds the LMS runtime by walking window.parent for
// `API` (the player page defines it, app/(authenticated)/scorm/[id]). That is
// a same-origin DOM access; content served from a Supabase URL could not make
// it, and would silently run untracked.
//
// WHY ITS OWN POLICY. SCORM content is built on inline <script> and often
// eval(). The application's nonce policy would block both, so this route --
// and only this route -- sends buildScormContentCsp, and proxy.ts's matcher
// excludes it so the nonce policy is not also sent (two policies are both
// enforced). Because the proxy does not run here, the baseline headers it
// would have set are set below.
//
// WHAT IS SERVED. Only a path the upload registered (scorm_package_files),
// looked up exactly; only for a viewer who may launch the package
// (lib/scorm/store.ts); only with the Content-Type the allowlist gives its
// extension (lib/scorm/files.ts), never Storage's or a sniffed one. A miss of
// any kind is a 404, so a package outside the viewer's place is not revealed
// to exist.

import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { refuseServiceWorker, serveScormFile } from "@/lib/scorm/serve";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; path: string[] }> }) {
  const refused = refuseServiceWorker(req);
  if (refused) return refused;

  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const { id, path } = await params;
  return serveScormFile(req, { id: session.user.id, role: session.user.role }, id, path);
}
