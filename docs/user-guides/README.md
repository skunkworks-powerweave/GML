# User guides (PDF)

Nine PDFs for testers and stakeholders, built from `content/` and from screenshots of a running
test site. The app offers them under **Help > Download my user guide**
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
| Screenshots and `manifest.json` | `D:/GML/lx/ws/user-guides/screens/`, not in Git (`GUIDES_OUT`) |
| PDFs | `D:/GML/lx/ws/user-guides/` (`GUIDES_OUT`) |
| Logins and section passwords | env files in `D:/GML/lx/uat/state/` (`GUIDES_STATE`) |
| Intermediate HTML | `D:/GML/.tmp/guides/html/` (`GUIDES_TMP`) |

`capture.mjs` takes name prefixes to retake a few shots, for example `capture.mjs t- a-403`.

## Rules

- **Read only.** The capture opens pages and draws marks. It never saves, sends, marks or
  dismisses anything. Opening a quiz or an activity records a start, so those two shots use the
  throw-away probe account (`GUIDES_PROBE`), never a tester's.
- **Nothing private.** E-mail addresses and phone numbers are replaced before each shot, and the
  build stops if a password, access code, login or server address appears in the text. Pictures
  are not checked by the build: look at every page after a rebuild.
- **One source.** Each test and how-to is written once in `content/tests.mjs`. Test numbers match
  the UAT feedback tracker.
