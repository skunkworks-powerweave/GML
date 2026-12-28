# Plan

| Part | Files |
|---|---|
| Overlay and welcome | `apps/web/src/components/ftux/FTUXTour.tsx` |
| Page tours | `components/tour/{PageTour,HelpActions,PublicHelp}.tsx`, `lib/tour/{types,registry,actions}.ts`, `lib/tour/defs/*.ts` |
| Targets | `data-tour` attributes on page components |
| Feedback and guides | `lib/uat/{feedback,guides}.ts`, `api/admin/uat-feedback`, `api/guide` |
| Remote access | `scripts/uat-remote/gateway.mjs`; start/stop scripts live with the UAT host, outside the repository |
| Browser check | `scripts/uat/verify-tours.ts` |
| Guides | `docs/user-guides/` |

Tour text travels to the browser only for the screen being toured, through a server action that
checks the sign-in and the role.
