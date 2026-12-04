# @gml/web

The GML LMS web app: Next.js (App Router), served as a standalone build in the
`app` container. It is one workspace of the monorepo and is not run on its own.

- Setup, local development and tests: the root [README.md](../../README.md).
- Deploying, upgrading, backups and rollback: [README-deploy.md](../../README-deploy.md).
- What IT sets up and how a release reaches staging and production:
  [docs/handover/IT-HANDOVER.md](../../docs/handover/IT-HANDOVER.md).

Use pnpm from the repository root (`pnpm dev`, `pnpm --filter @gml/web build`);
npm, yarn and bun are not used here.
