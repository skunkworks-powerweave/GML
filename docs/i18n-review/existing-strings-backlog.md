# Hindi and Bhoti review: redesign register and existing-strings backlog

Two separate pieces of review work. They have different owners and timelines, and they gate different things.

| | Redesign register | Existing-strings backlog |
|---|---|---|
| What | Every key the Goldenmile redesign adds or changes | Every Hindi and Bhoti string that existed before the redesign |
| Where | [`redesign-l10n-register.csv`](redesign-l10n-register.csv), one row per key | This file (the counts below) and the locale files themselves |
| Gates | **The multilingual production release of the redesign** | Nothing. It is reviewed on its own schedule |
| Checked by | `tests/governance/test_redesign_l10n_register.test.mjs`. The register and the bundles must agree. It does **not** require the rows to be reviewed | — |

All current Hindi and Bhoti text was machine-drafted and is unreviewed ([`../i18n-glossary.md`](../i18n-glossary.md)). Nothing in either list may be described as approved until a qualified reviewer has signed it off.

## The redesign register

**Columns**

| Column | Meaning |
|---|---|
| `key` | The message key, for example `nav.more` |
| `file` | The locale file the key lives in |
| `english` | The approved English (the design's label) |
| `hi_draft`, `bo_draft` | The text the bundles ship. The governance test keeps it identical to the locale files |
| `hi_origin`, `bo_origin` | Where the draft came from. See the table below |
| `screen` | Where the string appears |
| `glossary_terms` | Glossary terms the string contains |
| `hi_status`, `bo_status` | `draft-unreviewed`, `changes-requested` or `reviewed` |
| `reviewer`, `review_date` | Required once a row is marked `reviewed` |
| `notes` | Anything the reviewer should know |

**Origins**

| Origin | Meaning |
|---|---|
| `existing-key` | The same words already ship under another key. Copied, not re-translated |
| `prototype-draft` | Taken from the Claude Design prototype's machine drafts, after a glossary check |
| `claude-draft` | No usable draft existed, or the prototype's draft broke the glossary. Written for this change. Unreviewed |
| `glossary-latin` | A code that stays in Latin script in every language (RTT, CSV, PDF, Q1–Q4) |

**Review process.** The reviewer works through the CSV against the glossary:
1. Correct the draft in the three locale files and in the register, in the same change.
2. Set the row's status to `reviewed`, with the reviewer's name and the date (YYYY-MM-DD).
3. If a term conflicts with the glossary, the glossary owner decides. The existing term wins unless the glossary is changed.

### Release gate

The redesign may go to production in Hindi or Bhoti only when every register row has both `hi_status=reviewed` and `bo_status=reviewed`. To list the rows still open:

```bash
node -e "const t=require('fs').readFileSync('docs/i18n-review/redesign-l10n-register.csv','utf8').trim().split('\n').slice(1);console.log(t.filter(l=>!/,reviewed,reviewed,/.test(l)).length+' of '+t.length+' rows not reviewed in both languages')"
```

Attach that output to the release pull request.

The reviews needed are:
- **Hindi:** a qualified reviewer for the school-education register.
- **Bhoti:** a qualified reviewer for Ladakhi usage (Leh, Kargil).
- **QA:** checks the reviewed strings at 360 px and 1440 px, including Tibetan line height.

## Existing-strings backlog

These are the strings in the bundles before the redesign (BASE `fcf6535`). They are reviewed namespace by namespace. Counts are message leaves per language.

| Namespace | Strings |
|---|---|
| `brand`, `nav`, `navSection`, `crumb`, `role`, `action`, `status`, `gate`, `dashboard`, `language`, `login`, `password` (top-level `<locale>.json`) | 256 |
| `admin` | 330 |
| `adminData` | 744 |
| `approvals` | 82 |
| `grading` | 235 |
| `help` | 198 |
| `home` | 276 |
| `mentorship` | 247 |
| `observation` | 185 |
| `repo` | 351 |
| `rtt` | 419 |
| `teaching` | 346 |
| `video` | 255 |
| **Total** | **3,924** |

Suggested order: the chrome and login first (what every user reads), then `teaching` and `rtt` (teachers), then the admin namespaces.

## Strings added since BASE (spec 172 and the integration)

Spec 172 (programmes, training, ASCEND) and the redesign integration add or change these Hindi leaves (the Bhoti counts match, by the parity tests). The nav labels and the Home to-dos and Programmes panel are also rows of the register above; everything else is reviewed from this list. All are `claude-draft` until a reviewer signs them off, and the multilingual release gate applies to them as to the rest.

| Namespace | Added | Changed |
|---|---|---|
| chrome (`<locale>.json`: nav, crumb, brand ...) | 33 | 0 |
| `admin` | 258 | 0 |
| `adminData` | 370 | 0 |
| `approvals` | 2 | 0 |
| `help` | 76 | 10 |
| `home` | 27 | 0 |
| `mentorship` | 11 | 2 |
| `programmes` | 161 | 0 |
| `repo` | 27 | 1 |
| `rtt` | 14 | 0 |
| `teaching` | 4 | 0 |
| `training` | 33 | 0 |
| `video` | 1 | 0 |
| **Total** | **1,017** | **13** |

Suggested order: the participant's and trainer's pages (`programmes`, `training`, `home`) first, the consent wording before anything else in `programmes`, then `admin` and `adminData`.

