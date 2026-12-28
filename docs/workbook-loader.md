# Workbook content loader

Turns a folder of JSON files into workbook **drafts**. It never publishes and never changes a published version. An administrator reads each draft, previews it and publishes it at `/admin/programmes/workbook`.

The folder is kept **outside the repository** (the repository is public). The command refuses a folder inside it.

## Run

```bash
DATABASE_URL=... pnpm --filter @gml/web exec tsx scripts/load-workbook.ts <full path of the folder> --as <administrator's e-mail>
```

| Option | Meaning |
|---|---|
| `--as` | The programme administrator or super administrator the changes are made and audited as. |
| `--only M2-A01,M2-A02` | Load only these activity codes. |
| `--media name=<id>` | The media record for `"mediaId": "@name"` (repeat for each name). |
| `--allow-host <host>` | Needed when the database is not on this machine. Name the host exactly. |

Exit code `0`: everything was loaded. `1`: some files were skipped; each is listed with its problem. `2`: nothing was done (refused or failed).

The command needs the development installation (Node 22.15 or newer; it runs from `apps/web` with `tsx`). The production images do not carry it.

## The folder

- `modules.json`: `{ "source", "programme", "modules": [{ "code", "position", "title": {"en"}, "outcomes": [{"en"}] }] }`
- one file for each activity: `source`, `module`, `code`, `position`, `phase` (`before`, `in`, `after` or none), `minutes`, `required`, `donePolicy` (`confirm`, `submit`, `approve`), `label`, `definition` (the activity definition, schema 1)
- `media.json` (optional): `{ "source", "media": [{ "kind": "text" | "link", "title", "attribution", "licence", "rightsNote" }] }`. The records are created as **pending**; an administrator approves rights. Videos and files are uploaded on the Media page, not loaded.

`source` is `demo` or `gml-approved`. A file without it is refused. A `demo` file needs a `label`, which is added to the activity title. A `gml-approved` file has none.

## Named media

A file cannot know the id of a media record, because an administrator makes it later. It writes a name instead: `"mediaId": "@eight-styles"`.

- Without `--media eight-styles=<id>`, the block is left out of the draft and printed as `left out`. The file is skipped if that would leave a part empty, if only text blocks would be left of the whole task (a page that is a film and a sentence about it), or if another block depends on it.
- With it, the block is in the draft. For an activity already published, this makes a new draft version.
- A name no file uses, or an id that does not exist, stops the run before anything is written.

**Give every `--media` on every run.** A run without one takes that block out of the draft again.

## Running it again

The same content changes nothing. Changed content updates the draft. The folder is the source: a draft that was edited on the administrator pages is **overwritten**, and the order of activities in a module follows the files.
