# User guides (PDF)

PDFs for the people who use the platform and for testers, built from `content/` and from screenshots of a
running test site. The app offers them under **Help > Download my user guide**
(names: `apps/web/src/lib/uat/guides.ts`).

## Regenerate

Both commands run from the repository root, on the machine that hosts the test site.

```bash
bash D:/GML/.tmp/lead-scripts/heavy.sh node docs/user-guides/capture.mjs
bash D:/GML/.tmp/lead-scripts/heavy.sh node docs/user-guides/build.mjs
```

The Help panel lists a guide only once its PDF exists, so on a first run capture, build, then
`capture.mjs q-help` and build again.

| What | Where (change with) |
|---|---|
| Test site | `http://localhost:3202` (`GUIDES_BASE_URL`) |
| Browser | Playwright's own; an installed one with `GUIDES_CHANNEL=msedge` |
| Screenshots and `manifest.json` | `D:/GML/lx/ws/user-guides/screens/`, not in Git (`GUIDES_OUT`) |
| PDFs | `D:/GML/lx/ws/user-guides/` (`GUIDES_OUT`) |
| Logins and section passwords | env files in `D:/GML/lx/uat/state/` (`GUIDES_STATE`) |
| Intermediate HTML | `D:/GML/.tmp/guides/html/` (`GUIDES_TMP`) |

`capture.mjs` takes name prefixes to retake a few shots, for example `capture.mjs t- a-403`.

## The guide for each role

Eight PDFs: who does what (2 pages), and one guide each for participant, trainer, Programme Admin, Super Admin,
teacher, mentor and observer. One job on one page, in simple words. Texts: `content/roles.mjs`; pictures:
`content/role-shots.mjs` (names begin with `g-`); the form of the pages: `role-layout.mjs`. The build stops if a link leads
nowhere or a page is too full.

The pictures need invented people with names that end in "Example", so they come from a throwaway copy of the test site,
never from a site with real people:

| Variable | Meaning |
|---|---|
| `GUIDES_MENTEE` | The participant whose page is shown |
| `GUIDES_PASSWORD_AS` | Account key whose password the participant of the first day also has |
| `GUIDES_LIST` | An invented CSV list for the pages about new people |
| `GUIDES_HELP_PHONE` | Prints the help number on page 1 of the participants' and trainers' guides. Without it there is a line to write on |

```bash
node docs/user-guides/capture.mjs g-
node docs/user-guides/build.mjs Who_Does GML_Guide_
```

On the server the PDFs lie in the folder that `UAT_GUIDES_DIR` names (`docker/guides`). The PDFs and pictures never go into Git.

## Quick Start and the ASCEND workbook guides

The workbook page of the Quick Start and the four workbook guides (`content/workbook.mjs`, `content/cycle1.mjs`) need the local `gml-ascend` stack (app on port 3222) with a demo activity released
to cohort 0.2. From the repository root:

```bash
export GUIDES_BASE_URL=http://localhost:3222 GUIDES_STATE=D:/GML/ascend/uat/state GUIDES_OUT=D:/GML/ascend/uat/state/user-guides
bash D:/GML/.tmp/lead-scripts/heavy.sh node docs/user-guides/capture.mjs q-login q-welcome q-help w-
bash D:/GML/.tmp/lead-scripts/heavy.sh node docs/user-guides/build.mjs Quick Workbook
```

The pictures of ASCEND Cycle 1 (names that begin with `c-`) come from its own stack, app on port 3232:

```bash
export GUIDES_BASE_URL=http://localhost:3232 GUIDES_STATE=D:/GML/ascend/cycle1/uat/state GUIDES_OUT=D:/GML/ascend/cycle1/uat/state/user-guides
```

## Rules

- **Read only.** The capture opens pages and draws marks. It never saves, sends, marks or
  dismisses anything. Opening a quiz or an activity records a start, so those two shots use the
  throw-away probe account (`GUIDES_PROBE`), never a tester's.
- **Nothing private.** E-mail addresses and phone numbers are replaced before each shot, and the
  build stops if a password, access code, login or server address appears in the text. Pictures
  are not checked by the build: look at every page after a rebuild.
- **One source.** Each test and how-to is written once in `content/tests.mjs`. Test numbers match
  the UAT feedback tracker.
