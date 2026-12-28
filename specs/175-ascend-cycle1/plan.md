# Plan

| Part | Where |
|---|---|
| Migration `0058_ascend_cycle1`, `_post/033_ascend_cycle1_guards` | `packages/db` |
| Username, codes, renewal, session check, busy service | `apps/web/src/lib/ascend/`, `auth.ts`, `proxy.ts`, `lib/supabase/`, `app/login/` |
| List check, rights | `lib/programmes/onboarding.ts`, `lib/mel/membership.ts`, `admin/entities/`, `admin/users/` |
| Trainer review | `programmes/review/`, `lib/programmes/review.ts` |
| Labels and readers of each task | `components/workbook/`, `programmes/learn/` |
| Numbers, paper completion, averages | `lib/workbook/metrics.ts`, `lib/mel/dashboard.ts` |
| Photo | `programmes/profile/`, `lib/documents.ts` |

Order: migration, sign-in, rights and list check; beside them review, then labels, numbers and photo.

The migration only adds. An older version of the application keeps running on the new database, but it gives back rights that
this spec takes away (see `quickstart.md`, "The way back").
