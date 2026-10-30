# Goldenmile LMS demo: runbook

How to start, use and stop the local RTT + ASCEND demonstration. The demo script
(what to show, step by step) is [DEMO-SCRIPT.md](DEMO-SCRIPT.md).

**Branch.** Run the demo and the browser tests from `integration/redesign-programmes`: it is
`feat/programme-foundation` plus the redesigned screens these documents describe (Home's
Programmes panel, the new navigation). `feat/programme-foundation` alone has the earlier screens.

## What runs, and what is real

| Part | In the demo | Real or simulated |
|---|---|---|
| Web app | `integration/redesign-programmes` (redesign + spec 172), production build on http://localhost:3000 | Real |
| Database | Postgres 17 inside a **local** Supabase stack, project `gml-demo` | Real Postgres, disposable, synthetic data only |
| Sign-in | Supabase Auth (GoTrue v2.196) in that stack, with the app's access-token hook, 900 s tokens, public sign-up off | Real service, **local**; not the hosted Supabase project |
| File storage | Supabase Storage (v1.72) in that stack: consent forms, assignment evidence, the six private buckets the migrations create | Real service, **local**, files on the Docker volume |
| E-mail | Not sent (`AUTH_EMAIL_ENABLED=false`); the stack's Mailpit catches anything on http://127.0.0.1:56424 | Simulated |
| Video transcoding | The worker (ffmpeg) is **not** started: an uploaded video is stored but does not become playable | Not part of the demo |
| WhatsApp | Not connected | Not part of the demo |
| Hosted staging / production | **Not used.** Nothing here touches a hosted Supabase project or lms.goldenmilelearning.org | — |

Everything the demo writes stays on this machine. The stack sits on ports
56420–56424, beside any other local Supabase stack (it does not touch `gml-local`).

## Requirements

- Docker Desktop running.
- Node 22 and pnpm (as for development), with `pnpm install` done.
- The Supabase CLI 2.x. `scripts/demo/up.sh` runs `npx --no-install supabase`; set
  `SUPABASE_CLI` to another command if the CLI is installed elsewhere. The stack is
  pinned to images v2.196.0 (Auth), v1.72.1 (Storage), 17.6.1.167 (Postgres); a
  machine without them pulls them on first start.

## Start

```bash
bash scripts/demo/up.sh --reset
```

`--reset` starts from an empty database (use it before every presentation; it
takes about a minute plus the build). The script:

1. starts the `gml-demo` stack;
2. runs the app's migrations and its own seed (Ladakh geography, ten schools and
   teachers, RTT phases, terms and subjects, observation and mentoring forms,
   grade scales; no RTT learning material);
3. creates the demo cast and data (`pnpm --filter @gml/db seed:demo`), Reading
   comprehension's learning material included, refusing anything that is not
   localhost;
4. builds the web app and serves it on http://localhost:3000.

Options: `--dev` serves `next dev` instead of a production build; `--no-app`
stops after the data (build and start the app yourself, as in "Browser tests"
below).

Passwords for every demo account, and the three section passwords (Observation,
Mentorship, Admin audit), are written to `workspace/demo/accounts.json`
(git-ignored). Account passwords are new on each `--reset`; the section passwords
are kept in `workspace/demo/.env` (git-ignored) and written again to `accounts.json`.

## Before presenting

1. `bash scripts/demo/up.sh --reset` from a checkout of
   `integration/redesign-programmes` at its final commit, with the demo documents
   of the same checkout open. It writes fresh account passwords.
2. Open `workspace/demo/accounts.json` on this machine only; never copy a
   password into a slide, a chat or a document.
3. Sign in once as `superadmin`, open **Management → Audit log** (or **More →
   Audit log**), and unlock it with `sectionPasswords.admin` from `accounts.json`
   (read it from the file; never write the value down). This confirms the reset
   restored the section passwords.
4. Skip each account's tour once. Do not mark anything before presenting: steps
   1.1, 2.2 and 3.1 expect Webinar 1 unmarked. During the demo, do step 3.1 on
   the laptop, not on a phone (the phone cards of the admin tables have no Take
   attendance).
5. Have the generated password of step 12.5 noted before pressing **Create
   account**: the form empties afterwards.

## Browser tests

`tests/e2e` drives a real browser through the roles and the journeys of
[DEMO-SCRIPT.md](DEMO-SCRIPT.md) (specs 01 and 02 read only, on a phone and on
desktop; 03 to 05 write to the data on desktop; 06 then opens their screens on a
phone). It covers the journeys of the approved rules (PLAN section 9.3 in
`specs/172-programme-foundation/approved-rules/`): 119 tests, which passed twice
on the final integration commit (`specs/172-programme-foundation/test-evidence.md`).
It expects the app on http://localhost:3000 and
the accounts file above, and it needs a fresh `--reset` every time (and another
before a presentation):

```bash
bash scripts/demo/up.sh --reset --no-app
set -a; . workspace/demo/.env; set +a
pnpm --filter @gml/web build && (PORT=3000 pnpm --filter @gml/web start &)
cd tests/e2e && pnpm install --ignore-workspace && pnpm test
```

The projects run in a chain: `phone` (01, 02), then `desktop` (01 to 05), then
`phone-pages` (06). A failure skips everything after it in the chain, and asking
for one project also runs the ones before it, which write to the data. To rerun
only spec 06 on data the journeys have already written, add `--no-deps`
(`npx playwright test --project=phone-pages --no-deps`).

## Stop

```bash
bash scripts/demo/down.sh          # keeps the data for the next up.sh
bash scripts/demo/down.sh --wipe   # throws the demo data away
```

## Demo accounts

All addresses are `<key>@demo.gml.test`. Passwords: `workspace/demo/accounts.json`.

| Key | Name | System role | Persona | Main journeys |
|---|---|---|---|---|
| `superadmin` | Demo Super Admin | super_admin | Super admin | admin index and data tables, approve an assignment, record completion, programme reports, create a login |
| `progadmin` | Demo Programme Admin | programme_admin | Programme admin | take attendance, enrol a participant, staff a session, verify consent, transfer a teacher, turn a completion rule on, onboard participants, cohort report |
| `tsering` | Tsering Dolma | teacher | RTT teacher (GMS Khaltsi), mentee of Dr. Anjali Bhatt | dashboard, RTT phase and subjects, My teaching, observation cycle |
| `anjali` | Dr. Anjali Bhatt | mentor | Mentor of five teachers | mentorship pairings, meeting outcome |
| `observer` | Lobzang Tundup | observer | Classroom observer for OBS-2026-001 to 004 | observation cycles |
| `stanzin` | Stanzin Dorjey | member | ASCEND trainer for ASCEND 0.1; his role has "Reviews submissions" ticked | /training, view attendance (read only), review ASCEND submissions, never on his own roster |
| `deachen` | Deachen Angmo | member | ASCEND assistant trainer | /training, view attendance (read only, no consent status) |
| `rinchen` | Rinchen Angmo | teacher | RTT teacher (GHS Leh) and certified indigenous trainer | teacher pages plus Training, view RTT webinar attendance (read only), session material |
| `karma` | Karma Yangzom | member | Volunteer training observer (RTT) | observe Rinchen's webinar, training feedback |
| `tashi` | Tashi Palmo | member | ASCEND participant: ZEO, Nyoma zone | My programmes, consent, assignment, resubmission |
| `padma` | Padma Lhamo | teacher | Multi-role: RTT teacher (GMS Nyoma) and ASCEND participant (headmistress) | teacher pages plus My programmes |
| `iqbal` | Prof. Iqbal Hussain | mentor | Multi-role: mentor and RTT trainer | mentorship plus Training |
| `dawa` | Dawa Chondol | teacher | Teacher whose record is closed but who is an RTT trainer: a kept login | Home, Inbox and Settings plus Training; no teacher pages; trainer on the Activity-based EVS webinar |
| `nawang` | Nawang Gyalson | member | Member whose only programme role was revoked: a locked login | sign-in is refused |

Also in the data, without a login: **Phuntsog Wangyal** (Principal, GHS Kargil),
an ASCEND participant with no e-mail whose paper consent the admin uploads;
**Sonam Dolkar** (Headmaster, GHS Leh), the participant of cohort ASCEND 0.1
demo B; and **Fatima Bano**, a teacher at GMS Drass who is transferred in the
script.

## Demo data at a glance

- **ASCEND 0.1** (running): Webinar 1 three days ago (held, attendance not yet
  taken: an admin takes it), Webinar 2 in five days, an in-person day in Leh in
  twelve days; trainer Stanzin, assistant Deachen; three participants; assignments
  "School improvement plan" (reviewed, required) and "Reflection on Webinar 1"
  (not reviewed). The closing rule "ASCEND 0.1 completion" (80%; Phase 1,
  Webinar 1, Webinar 2, the in-person day and the School improvement plan) is
  **off**.
- **ASCEND 0.1 demo B** (running): Sonam Dolkar, Phase 1 completed; two held
  sessions, present at the first and unmarked at the second. The closing rule
  "Demo B completion" (80%; both sessions and Phase 1) is **off**, so the script
  can turn it on and complete her live.
- **RTT**: every active teacher (ten) is enrolled automatically, four of them
  since 200 days ago, and no enrolment is made by hand; "Reading comprehension"
  webinar two days ago (held; Rinchen trains, Karma observes as a volunteer);
  "CPA in mathematics" webinar in four days (Prof. Iqbal trains); "Activity-based
  EVS" webinar in eight days (Dawa trains). "Multigrade teaching in Drass", a
  subject of the Drass zone only, with a held webinar where the programme admin
  marked Fatima Bano present.
- RTT learning material, on "Reading comprehension" only: the module "Reading
  for meaning in Classes 3 to 5" with two lessons, one required reading (a link)
  and the live quiz "Reading comprehension: check your understanding" (four
  questions, pass mark 60%). Nobody has marked anything done or taken the quiz,
  so Home counts one open quiz for Tsering, Rinchen and Padma.
- Rinchen's indigenous-trainer certification (GML-IT-2026-001). Only Stanzin's
  role reviews submissions; Prof. Iqbal's and Rinchen's do not.
- Tsering's unsent lesson plan "Fractions, Grade 4, Term 2", with one lesson.
- Designations are free text (ZEO, Headmaster, Principal); the seed writes no
  rows to the old designations list.
- The base seed's mentor pairings and observation cycles OBS-2026-001 to 008;
  the observer is assigned to 001 to 004; a meeting next week for Tsering's
  pairing, so her card reads "1 meeting" with no last date until a meeting is
  held.
- No demo school has a school type, so the trainer-certification warning fires
  for every demo teacher (an open question for the owner).
- Only demo data: nothing here reaches a hosted project, and no migration adds
  any of it.

## Troubleshooting

- **"Email logins are disabled"**: `[auth.email] enable_signup` must stay `true`
  in `scripts/demo/supabase/config.toml` (it is the e-mail provider switch);
  public sign-up is `[auth] enable_signup = false`.
- **Nobody can sign in, no error**: the migrations have not run, so the
  access-token hook function does not exist yet. Re-run `up.sh`.
- **Port 3000 busy**: stop the other server, or run the app yourself with
  `PORT=3001` and `APP_URL=http://localhost:3001`.
- **A section is locked** (Observation, Mentorship): its password is in
  `workspace/demo/accounts.json` under `sectionPasswords`.
