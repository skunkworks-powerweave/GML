// CSV import/export for the generic admin grid.
// Export: streams rows as text/csv with displayColumns as headers.
// Import: parses CSV, validates each row via entity.formSchema, batch-inserts via withAudit.
//
// The column names in the header of an export, and the ones an import reads,
// are a data contract with spreadsheets (the form fields' keys) and stay as
// they are in every language. What the importer reports about each row, and
// the marker row of a truncated export, are in the user's language
// (adminData.import).

import "server-only";
import Papa from "papaparse";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ADMIN_ENTITIES } from "@/admin/registry";
import type { AdminDb, AdminEntity, RowLookups } from "@/admin/types";
import { exportColumnKeys } from "@/admin/export-columns";
import { entityFilledColumns, entityRowProblems, exportRolesFor, inScope } from "@/admin/access";
import { CSV_EXPORT_OPTIONS, unescapeFormulaCell } from "@/admin/csv-safety";
import { eq, getTableColumns, inArray, sql, type AnyColumn } from "drizzle-orm";
import { describeWriteError } from "@/admin/db-errors";
import { issueLine } from "@/admin/issues";
import { adminMessage, problemsText, type Translate } from "@/admin/labels";
import { auditRowLabel, MutationRefused, updateAudit } from "@/admin/audit-image";
import { acceptsNull, coerceFormValues, unwrapShape } from "@/admin/zod-shape";
import { keepStoredPrecision } from "@/admin/dates";
import { keepDerivedCounts } from "@/admin/derived-counts";
import { actorTransaction } from "@/admin/actor-transaction";
import { requireRole } from "@/lib/guards";
import { getActiveGrant } from "@/lib/gates";
import { nameKeySql, referenceFields, resolveReferenceNames, type RefContext } from "@/admin/references";
import { recordAuditTx, withAudit, type AuditInput } from "@/lib/audit";
import { lookupOwn } from "@/lib/lookup";

/**
 * Bind parameters per INSERT statement. Postgres' wire protocol allows
 * 65,535; staying well under leaves room for the columns Drizzle adds.
 */
const IMPORT_PARAMETER_BUDGET = 60_000;

/** How many imported updates' from/to diffs the bulk_import audit row keeps. */
const IMPORT_AUDITED_UPDATES = 200;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids per lookup of the rows a file names (a bind parameter each). */
const ID_LOOKUP_CHUNK = 10_000;

function getEntityOrThrow(slug: string) {
  const e = lookupOwn(ADMIN_ENTITIES, slug);
  if (!e) throw new Error(`Unknown admin entity: ${slug}`);
  return e;
}

function mutateRolesFor(entity: ReturnType<typeof getEntityOrThrow>) {
  return entity.mutateRoles ?? entity.readRoles;
}

/** The adminData translator for the user making the request. */
async function translator(): Promise<Translate> {
  return (await getTranslations("adminData")) as unknown as Translate;
}

/**
 * PapaParse's complaint about a file, in the user's language: its message is
 * English, so a known code is said again from the bundle (with the counts its
 * message carries); an unknown one is passed on as Papa wrote it.
 */
function parseErrorText(t: Translate, e: { code?: string; message: string }): string {
  switch (e.code) {
    case "MissingQuotes":
    case "InvalidQuotes":
      return t(`import.parse.${e.code}`);
    case "UndetectableDelimiter":
      return t("import.parse.UndetectableDelimiter", { delimiter: `'${Papa.DefaultDelimiter}'` });
    case "TooFewFields":
    case "TooManyFields": {
      const m = /expected (\d+) fields but parsed (\d+)/.exec(e.message);
      return m ? t(`import.parse.${e.code}`, { expected: m[1]!, parsed: m[2]! }) : e.message;
    }
    default:
      return e.message;
  }
}

/**
 * The stored row's values for the form fields a file does NOT carry, so an
 * update is validated as the whole row it will become. A null is passed on
 * only where the field takes null; otherwise it is left out, as an untouched
 * input would be.
 */
function storedFormValues(
  fields: readonly string[],
  shape: ReturnType<typeof unwrapShape>,
  before: Record<string, unknown>,
  carried: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (carried.has(field)) continue;
    const v = before[field];
    if (v === null || v === undefined) {
      if (acceptsNull(shape[field])) out[field] = null;
    } else {
      out[field] = v;
    }
  }
  return out;
}

/** A duplicateKey value as compared: trimmed, case-folded, spaces collapsed. */
function keyText(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).trim().replace(/\s+/g, " ").toLowerCase();
}

/** Whether two rows agree on `key`: its first field equal, each later one equal where both have it. */
function sameRecord(key: readonly string[], a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return key.every((field, i) => {
    const x = keyText(a[field]);
    const y = keyText(b[field]);
    return i === 0 ? x === y : !x || !y || x === y;
  });
}

/**
 * The lines among `rows` -- rows to be ADDED, without an id -- that look like
 * a record the table already holds, or like an earlier line of the same file,
 * each with the sentence to report (AdminEntity.duplicateKey). Stored rows are
 * read by the key's first field, in chunks, so a large roster costs a few
 * queries rather than one per line.
 *
 * They are read by nameKeySql (admin/references.ts), which takes as
 * whitespace exactly what keyText does, so a name stored with a no-break space
 * is read. Its case-folding is Postgres' lower(), which differs from
 * toLowerCase on a few capitals (İ, a final Σ), so a stored row is read when
 * its fold equals a line's value as keyText folds it or as nameKeySql folds
 * it: the same text is always read, and keyText decides below (spec 172
 * security review, SX-ONB follow-up).
 */
async function likelyDuplicates(
  t: Translate,
  entity: AdminEntity,
  key: readonly string[],
  rows: ReadonlyArray<{ line: number; data: Record<string, unknown> }>,
): Promise<Map<number, string>> {
  const columns = getTableColumns(entity.table) as Record<string, AnyColumn>;
  const firstField = key[0]!;
  const wanted = [...new Set(rows.map((r) => r.data[firstField]).filter((v) => keyText(v) !== "").map(String))];
  const stored = new Map<string, Array<Record<string, unknown>>>();
  for (let start = 0; start < wanted.length; start += ID_LOOKUP_CHUNK) {
    const chunk = wanted.slice(start, start + ID_LOOKUP_CHUNK);
    const read = [...new Set(chunk.map(keyText)), ...chunk.map((v) => nameKeySql(sql`${v}`))];
    const found = (await db
      .select(Object.fromEntries(["id", ...key].map((f) => [f, columns[f]!])) as never)
      .from(entity.table as never)
      .where(
        // A row outside the entity's scope is no record to match (nor to name by its id).
        inScope(
          entity,
          inArray(nameKeySql(columns[firstField]!), read),
        ),
      )) as Array<Record<string, unknown>>;
    for (const r of found) {
      const k = keyText(r[firstField]);
      const list = stored.get(k);
      if (list) list.push(r);
      else stored.set(k, [r]);
    }
  }

  const out = new Map<number, string>();
  const earlier = new Map<string, Array<{ line: number; data: Record<string, unknown> }>>();
  for (const row of rows) {
    const k = keyText(row.data[firstField]);
    const match = stored.get(k)?.find((s) => sameRecord(key, row.data, s));
    if (match) {
      out.set(row.line, t("import.likelyDuplicate", { id: String(match.id) }));
      continue;
    }
    const repeat = earlier.get(k)?.find((e) => sameRecord(key, row.data, e.data));
    if (repeat) {
      // A string, not a number: line 1234, not 1,234.
      out.set(row.line, t("import.repeatsLine", { line: String(repeat.line) }));
      continue;
    }
    const seen = earlier.get(k);
    if (seen) seen.push(row);
    else earlier.set(k, [row]);
  }
  return out;
}

/**
 * Export entity rows as CSV. Returns a Response with text/csv body suitable
 * for a download link. SM-9: learners.bulk_export is recorded by the caller route.
 */
/**
 * Row ceiling for a CSV download.
 *
 * 50,000 rows of the widest entity here is a few tens of megabytes -- large,
 * but survivable in one request. Beyond that the answer is a paginated export
 * or a direct database query, not a bigger number.
 */
export const EXPORT_ROW_LIMIT = 50_000;

export async function exportCsv(slug: string): Promise<Response> {
  const entity = getEntityOrThrow(slug);
  // Administrators among the readers only; see admin/access.ts exportRolesFor.
  await requireRole(exportRolesFor(entity));

  // Audit bulk export — special action for SM-9 PII-bearing entities.
  // For non-PII entities, the action is `<slug>.bulk_export`.
  if (entity.piiAudited && entity.slug === "learners") {
    // Require super_admin specifically for learners CSV per SM-9 docs.
    await requireRole(["super_admin"]);
  }

  // BOUNDED. This read the entire table with no LIMIT and then materialised the
  // whole CSV as a second copy in heap. On `learners` -- the largest table and
  // the one carrying children's names, ages and guardian details -- that is two
  // full copies of the most sensitive data in the system resident at once, on a
  // box sized for 8 GiB total, triggered by one click from any administrator.
  //
  // The cap is not a limitation of the export so much as an admission that a
  // browser download is the wrong shape for an unbounded table. A truncated
  // export is dangerous in a different way -- someone analyses it believing it
  // is complete -- so the response says so explicitly in a header AND in a
  // final CSV row, because whoever opens the file in Excel will not see headers.
  // The rows the grid shows (AdminEntity.rowScope): a teacher's unsent plan is not exported.
  const rows = (await db
    .select()
    .from(entity.table as never)
    .where(inScope(entity))
    .limit(EXPORT_ROW_LIMIT + 1)) as Record<string, unknown>[];

  const truncated = rows.length > EXPORT_ROW_LIMIT;
  if (truncated) rows.length = EXPORT_ROW_LIMIT;

  // `id` first, then the entity's displayColumns. Without the id a parent's
  // export gave the operator nothing to paste into a child CSV's schoolId /
  // classId column -- see admin/export-columns.ts.
  const headers = exportColumnKeys(entity);
  const data = rows.map((r) => {
    const out: Record<string, string> = {};
    for (const k of headers) {
      const v = r[k];
      if (v === null || v === undefined) out[k] = "";
      else if (v instanceof Date) out[k] = v.toISOString();
      else if (typeof v === "object") out[k] = JSON.stringify(v);
      else out[k] = String(v);
    }
    return out;
  });

  if (truncated) {
    // A row inside the file itself. A header is invisible to anyone who opens
    // the download in a spreadsheet, which is everyone. In the language of
    // whoever downloaded it; the column names stay the data contract.
    const t = await translator();
    const marker: Record<string, string> = {};
    for (const k of headers) marker[k] = "";
    marker[headers[0] ?? "id"] = t("import.truncated", { limit: String(EXPORT_ROW_LIMIT) });
    data.push(marker);
  }

  const csv = Papa.unparse({ fields: headers, data }, CSV_EXPORT_OPTIONS);
  const filename = `${entity.slug}-${new Date().toISOString().slice(0, 10)}.csv`;

  // Fire-and-forget audit row.
  const audited = withAudit(async () => {}, {
    // auditName where the slug is not a valid action segment (docs/audit-actions.md).
    action: entity.auditName ? `${entity.auditName}.bulk_export` : `${entity.slug}.bulk_export`,
    entityType: entity.slug,
    metadata: { rowCount: rows.length, filename, truncated },
  });
  void audited();

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      // For any programmatic caller. The in-file marker row is for the human
      // who opens it in a spreadsheet and never sees a header.
      ...(truncated ? { "X-Export-Truncated": String(EXPORT_ROW_LIMIT) } : {}),
    },
  });
}

/**
 * Import CSV — parses raw CSV string, validates rows via formSchema, bulk-inserts.
 * A row whose `id` names an existing row updates the columns the file carries.
 * Returns a summary: { ok, inserted, updated, skipped, errors }.
 */
export async function importCsv(slug: string, csv: string): Promise<{
  ok: boolean;
  inserted: number;
  /** Rows whose `id` named an existing row, which were updated in place. */
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
}> {
  const entity = getEntityOrThrow(slug);
  const session = await requireRole(mutateRolesFor(entity));
  const t = await translator();
  if (entity.noImport) return { ok: false, inserted: 0, updated: 0, skipped: 0, errors: [{ row: -1, message: t("import.disabled") }] };
  // The columns the server sets itself on each row it writes (AdminEntity.writeStamp).
  const stamp =(op: "create" | "update", change?: { before: Record<string, unknown>; after: Record<string, unknown> }) =>
    entity.writeStamp?.({ userId: session.user.id, op, ...change }) ?? {};

  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: true,
  });
  if (parsed.errors.length > 0) {
    return {
      ok: false,
      inserted: 0,
      updated: 0,
      skipped: parsed.data.length,
      // Papa's `row` is the 0-based data row; the operator's spreadsheet line
      // is that + 2 (the header is line 1), the same numbering as below.
      errors: parsed.errors.map((e) => ({ row: e.row != null ? e.row + 2 : -1, message: parseErrorText(t, e) })),
    };
  }

  const errors: { row: number; message: string }[] = [];
  // Each valid row keeps its spreadsheet line, so a refusal from the database
  // can be reported against it.
  const validRows: Array<{ line: number; data: Record<string, unknown>; id?: string; update?: boolean }> = [];
  const shape = unwrapShape(entity.formSchema);
  const hasIdColumn = "id" in (getTableColumns(entity.table) as Record<string, unknown>);
  const idCol = (entity.table as unknown as { id: unknown }).id;
  // LINKS MAY BE NAMED, AND THEIR COLUMN MAY DROP THE `Id`. A link field (a
  // school's zoneId) takes a name as the form's drop-down shows it, or an id;
  // see admin/references.ts resolveReferenceNames. A file whose header says
  // `zone` is read as `zoneId` when it has no `zoneId` column of its own.
  const linkFields = entity.formFields.filter((f) => f in referenceFields(entity));
  const headerNames = parsed.meta.fields ?? [];
  const aliases = new Map<string, string>();
  for (const h of headerNames) {
    if (h === "id" || entity.formFields.includes(h)) continue;
    const field = linkFields.find((f) => f.toLowerCase() === `${h.trim().toLowerCase()}id`);
    if (field && !headerNames.includes(field) && ![...aliases.values()].includes(field)) aliases.set(h, field);
  }
  if (aliases.size > 0) {
    parsed.meta.fields = headerNames.map((h) => aliases.get(h) ?? h);
    parsed.data = parsed.data.map((row) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(row)) out[aliases.get(k) ?? k] = v;
      return out;
    });
  }
  // The columns this file carries. An update writes those and nothing else.
  const carried = new Set(parsed.meta.fields ?? []);

  // AN `id` MEANS "THIS ROW". The export writes every row's id first
  // (admin/export-columns.ts), and the import used to ignore it and only ever
  // INSERT -- so the ordinary spreadsheet round trip (export the roster, fix
  // phone numbers in Excel, import it back) made a second copy of every row,
  // updated nothing and reported ok:true. A row whose id exists is now updated
  // in place; a row with an unknown id is inserted under that id, so
  // importing the same file twice does not duplicate it either. The rows the
  // file names are read first: an update is checked against the row it
  // changes (below). A row outside the entity's scope (a teacher's unsent
  // plan) is not found, so its id is refused as a new row's taken key.
  const idOf = (raw: Record<string, string>) =>
    hasIdColumn ? raw.id?.trim().toLowerCase() || undefined : undefined;
  const named = [...new Set(parsed.data.map(idOf).filter((id): id is string => Boolean(id && UUID_RE.test(id))))];
  const existing = new Map<string, Record<string, unknown>>();
  for (let start = 0; start < named.length; start += ID_LOOKUP_CHUNK) {
    const found = (await db
      .select()
      .from(entity.table as never)
      .where(inScope(entity, inArray(idCol as never, named.slice(start, start + ID_LOOKUP_CHUNK) as never[])))) as Array<
      Record<string, unknown>
    >;
    for (const r of found) existing.set(String(r.id), r);
  }

  // The names this file uses in its link columns, resolved in one query per
  // column. The ids it already uses are left alone.
  const wantedNames: Record<string, Set<string>> = {};
  for (const raw of parsed.data) {
    for (const field of linkFields) {
      const cell = raw[field];
      if (typeof cell !== "string") continue;
      const value = unescapeFormulaCell(cell).trim();
      if (value && !UUID_RE.test(value)) (wantedNames[field] ??= new Set()).add(value);
    }
  }
  const refCtx: RefContext = { gateOpen: async (gate) => Boolean(await getActiveGrant(session.user.id, gate)) };
  const names = Object.keys(wantedNames).length ? await resolveReferenceNames(db, entity, refCtx, wantedNames) : null;

  // What the rules read about other rows (a student's class), once for the file.
  const lookups: RowLookups = new Map();
  for (const [i, original] of parsed.data.entries()) {
    const line = i + 2; // header is line 1
    // A copy of the row with each named link replaced by its id, or the row as it is.
    let raw = original;
    if (names) {
      let problem: string | null = null;
      for (const field of linkFields) {
        const cell = original[field];
        if (typeof cell !== "string" || !(field in names.fields)) continue;
        const value = unescapeFormulaCell(cell).trim();
        if (!value || UUID_RE.test(value)) continue;
        const found = names.match(field, value);
        if (found.kind === "found") {
          if (raw === original) raw = { ...original };
          raw[field] = found.id;
        } else if (found.kind === "none") {
          problem = t("import.referenceNone", { field, value });
          break;
        } else {
          problem = t("import.referenceMany", {
            field,
            value,
            count: String(found.total),
            options: found.candidates.map((c) => c.label).join("; "),
          });
          break;
        }
      }
      if (problem) {
        errors.push({ row: line, message: problem });
        continue;
      }
    }
    const id = idOf(raw);
    if (id && !UUID_RE.test(id)) {
      errors.push({ row: line, message: t("import.notRowId") });
      continue;
    }
    const before = id ? existing.get(id) : undefined;
    // The SAME coercion as the grid's form (admin/zod-shape.ts). importCsv
    // used to keep its own, which knew only lowercase true/false: array
    // columns (expertiseAreas, tags) were "Expected array, received string"
    // in every format, Excel's TRUE/FALSE was rejected, and dates went
    // through JS Date guessing (05/10/2026 read as 10 May). Cells are
    // un-escaped first (admin/csv-safety.ts), so an edited export imports as
    // it was. On a new row an empty cell is an untouched field, as on create;
    // on an update it is the operator CLEARING the field, as in the grid's
    // edit: null where the column takes null, an empty list for a list, and
    // "required" for a field that cannot be empty.
    const coerced = coerceFormValues(
      entity.formFields,
      shape,
      (field) => {
        const cell = raw[field];
        if (typeof cell !== "string") return null; // not a column of this file
        if (cell === "") return before ? "" : null;
        return unescapeFormulaCell(cell);
      },
      { emptyMeansNull: Boolean(before) },
    );
    // AN UPDATE SETS THE COLUMNS THE FILE CARRIES, AND NOTHING ELSE. It used
    // to write the whole zod result, which includes the schema's defaults for
    // every column the file does not carry -- and no export carries every
    // form field. So the round trip itself reset data while reporting
    // ok:true: the mentors export (its own route, no `active` column)
    // re-activated every deactivated mentor, and the course-outlines export
    // zeroed sessionsCount and emptied learningOutcomes. The row is validated
    // whole, with the stored values for the columns the file leaves out (so a
    // file of `id,phone` does not fail "fullName: Required", and a cross-field
    // rule still sees the real row), and only the file's values are written.
    const candidate = before ? { ...storedFormValues(entity.formFields, shape, before, carried), ...coerced } : coerced;
    const parse = entity.formSchema.safeParse(candidate);
    if (!parse.success) {
      const issue = parse.error.issues[0];
      errors.push({ row: line, message: issue ? issueLine(t, issue) : t("import.invalidRow") });
      continue;
    }
    // What the entity fills in where the row leaves a column blank (a student's
    // school and grade, from her class), as the grid's form does. On an update
    // that is a column the file carries and leaves empty: the columns it does
    // not carry were taken from the stored row above, so they are not blank.
    const parsedRow = parse.data as Record<string, unknown>;
    const filled = await entityFilledColumns(entity, parsedRow, undefined, lookups);
    const valid = { ...parsedRow, ...filled };
    // The entity's database-backed rules, which the grid's form enforces too
    // (a cycle's observer must be a live observer account). An update is
    // judged against the row it changes, so a stored value the file does not
    // change (an observer deactivated since) does not refuse it.
    const problems = await entityRowProblems(entity, valid, before, undefined, lookups, session.user.id);
    if (problems) {
      errors.push({ row: line, message: problemsText(t, problems).summary });
      continue;
    }
    const data = before
      ? Object.fromEntries([...Object.keys(coerced), ...Object.keys(filled)].map((k) => [k, valid[k]]))
      : valid;
    validRows.push({ line, data, ...(id ? { id } : {}), ...(before ? { update: true } : {}) });
  }

  // A ROW ADDED WITHOUT AN ID THAT IS ALREADY THERE IS REPORTED, NOT ADDED
  // AGAIN. The id round trip above only helps a file that carries ids, and a
  // hand-made roster does not. So the ordinary recovery from a partial import
  // -- fix the three rejected rows, upload the whole file again -- inserted
  // every row that had already landed a second time and reported ok:true
  // (17 teacher rows for 10 people): nothing in teachers, learners or mentors
  // is unique without a login link. The entity names what identifies a
  // record (AdminEntity.duplicateKey); a match is reported with the stored
  // row's id, so the operator can update it instead.
  if (entity.duplicateKey) {
    const dupes = await likelyDuplicates(t, entity, entity.duplicateKey, validRows.filter((r) => !r.id));
    for (const [line, message] of dupes) errors.push({ row: line, message });
    const kept = validRows.filter((r) => !dupes.has(r.line));
    validRows.length = 0;
    validRows.push(...kept);
  }

  if (validRows.length === 0) {
    return { ok: errors.length === 0, inserted: 0, updated: 0, skipped: parsed.data.length, errors };
  }

  // ROW BY ROW, IN CHUNKS, IN ONE TRANSACTION.
  //
  // This was ONE multi-row INSERT for the whole file. So a single duplicate
  // code or unknown parent id aborted every row -- contradicting the panel's
  // "rows that fail are reported and skipped, and the rest still land" -- and
  // the result replaced the per-row validation errors with one
  // "bulk_insert failed: <raw driver text>" at row -1. And a statement is
  // limited to 65,535 bind parameters, so any file over rows x columns of
  // that (about 6,500 learners) always failed with "bind message has N
  // parameter formats but 0 parameters".
  //
  // Now each chunk stays under the parameter limit and runs in its own
  // savepoint; a chunk the database refuses is retried row by row, each in
  // its own savepoint, so exactly the offending rows are reported -- by line,
  // in words (admin/db-errors.ts) -- and every other row lands.
  // A bind parameter per field, the id, and each stamped column.
  const perRow = entity.formFields.length + 1 + Object.keys(stamp("create")).length;
  const chunkSize = Math.max(1, Math.floor(IMPORT_PARAMETER_BUDGET / perRow));
  const errorsBefore = errors.length;
  const newRows = validRows.filter((r) => !r.id);
  const idRows = validRows.filter((r) => r.id);

  // An entity flagged auditInTransaction gets one audit row per imported record,
  // written in that record's own savepoint: a row cannot land without it.
  const auditRow = async (sp: Parameters<typeof recordAuditTx>[0], input: Omit<AuditInput, "entityType">) => {
    if (entity.auditInTransaction) await recordAuditTx(sp, { ...input, entityType: entity.slug });
  };
  const created = (id: unknown, data: Record<string, unknown>): Omit<AuditInput, "entityType"> => ({
    action: "admin.row.create",
    entityId: String(id),
    metadata: { op: "import", row: auditRowLabel(entity, data) },
  });

  const audited = withAudit(
    async () =>
      actorTransaction(session.user.id, async (tx) =>
        // The numbers the rows move (a student's attendance: its session's
        // counts), brought up to date in the same transaction
        // (admin/derived-counts.ts): the rows as the file gives them, and as
        // stored before an update.
        keepDerivedCounts(
          entity.slug,
          tx as unknown as AdminDb,
          [
            ...validRows.map((r) => (r.id ? { ...r.data, id: r.id } : r.data)),
            ...idRows.flatMap((r) => (r.id && existing.has(r.id) ? [existing.get(r.id)!] : [])),
          ],
          async () => {
            let inserted = 0;
            let updated = 0;
            // What each update changed, for the audit row, as the grid's own
            // update records it (admin/audit-image.ts). Capped: a file can
            // carry thousands of rows.
            const updates: Array<Record<string, unknown>> = [];

            // Rows naming an id: that row, updated through the same read-lock-
            // guard-write as the grid's edit (a signed-off observation cycle
            // keeps its teacher here too), or inserted under that id.
            for (const row of idRows) {
              try {
                await tx.transaction(async (sp) => {
                  const [before] = (await sp
                    .select()
                    .from(entity.table as never)
                    .where(inScope(entity, eq(idCol as never, row.id!)))
                    .for("update")) as Record<string, unknown>[];
                  // Checked above as a new row or as a change to this one; a row
                  // that appeared or vanished since is refused, not guessed at.
                  if (!before) {
                    if (row.update) throw new MutationRefused(t("write.rowGone"));
                    await sp.insert(entity.table as never).values({ ...row.data, ...stamp("create"), id: row.id } as never);
                    await auditRow(sp, created(row.id, row.data));
                    inserted += 1;
                    return;
                  }
                  if (!row.update) {
                    throw new MutationRefused(t("import.addedMeanwhile"));
                  }
                  // Judged above against the row as read before this
                  // transaction. A row another write has changed since is
                  // judged again as it now is, so the file does not overwrite
                  // that change unseen (her own outcome, recorded meanwhile: AP-J).
                  if (JSON.stringify(before) !== JSON.stringify(existing.get(row.id!))) {
                    const again = entity.formSchema.safeParse({ ...storedFormValues(entity.formFields, shape, before, carried), ...row.data });
                    if (!again.success) {
                      const issue = again.error.issues[0];
                      throw new MutationRefused(issue ? issueLine(t, issue) : t("import.invalidRow"));
                    }
                    const whole = { ...(again.data as Record<string, unknown>), ...row.data };
                    const problems = await entityRowProblems(entity, whole, before, sp as unknown as AdminDb, lookups, session.user.id);
                    if (problems) throw new MutationRefused(problemsText(t, problems).summary);
                  }
                  // As the grid's edit: a hand-typed minute equal to the stored
                  // time keeps its seconds.
                  const next = keepStoredPrecision(before, row.data);
                  const reason = await entity.guardMutation?.("update", before, { ...before, ...next }, sp as unknown as AdminDb, {
                    id: session.user.id,
                  });
                  if (reason) throw new MutationRefused(adminMessage(t, reason));
                  // A file of ids alone changes nothing, and UPDATE needs a column.
                  if (Object.keys(next).length > 0) {
                    await sp
                      .update(entity.table as never)
                      .set({ ...next, ...stamp("update", { before, after: { ...before, ...next } }) } as never)
                      .where(eq(idCol as never, row.id!));
                  }
                  await auditRow(sp, {
                    action: "admin.row.update",
                    entityId: row.id!,
                    metadata: { op: "import", row: auditRowLabel(entity, row.data), ...updateAudit(entity, before, next) },
                  });
                  updated += 1;
                  if (updates.length < IMPORT_AUDITED_UPDATES) {
                    updates.push({ id: row.id, ...updateAudit(entity, before, next) });
                  }
                });
              } catch (err) {
                errors.push({
                  row: row.line,
                  message: err instanceof MutationRefused ? err.message : describeWriteError(t, entity, err).text,
                });
              }
            }

            for (let start = 0; start < newRows.length; start += chunkSize) {
              const chunk = newRows.slice(start, start + chunkSize);
              try {
                await tx.transaction(async (sp) => {
                  const rows = await (sp.insert(entity.table as never).values(chunk.map((r) => ({ ...r.data, ...stamp("create") })) as never) as unknown as {
                    returning: () => Promise<Array<Record<string, unknown>>>;
                  }).returning();
                  for (const r of rows) await auditRow(sp, created(r.id, r));
                });
                inserted += chunk.length;
                continue;
              } catch {
                // Fall through: find the rows the database refuses.
              }
              for (const row of chunk) {
                try {
                  await tx.transaction(async (sp) => {
                    const [one] = await (sp.insert(entity.table as never).values({ ...row.data, ...stamp("create") } as never) as unknown as {
                      returning: () => Promise<Array<Record<string, unknown>>>;
                    }).returning();
                    await auditRow(sp, created(one?.id, one ?? row.data));
                  });
                  inserted += 1;
                } catch (err) {
                  errors.push({ row: row.line, message: describeWriteError(t, entity, err).text });
                }
              }
            }
            return { inserted, updated, updates };
          },
        ),
      ),
    {
      action: entity.auditName ? `${entity.auditName}.bulk_import` : `${entity.slug}.bulk_import`,
      entityType: entity.slug,
      metadata: {},
      metadataFrom: ({ inserted, updated, updates }) => ({
        inserted,
        updated,
        skipped: parsed.data.length - inserted - updated,
        updates,
        ...(updated > updates.length ? { updatesTruncated: true } : {}),
      }),
    },
  );

  let result: { inserted: number; updated: number };
  try {
    result = await audited();
  } catch (err) {
    // Not a row's fault (the connection, the transaction itself): nothing
    // was committed. The driver text goes to the log, not the operator.
    console.error(`[${entity.slug}.bulk_import] failed`, err);
    return {
      ok: false,
      inserted: 0,
      updated: 0,
      skipped: parsed.data.length,
      errors: [...errors.slice(0, errorsBefore), { row: -1, message: t("import.failed") }],
    };
  }

  errors.sort((a, b) => a.row - b.row);
  const { inserted, updated } = result;
  return { ok: errors.length === 0, inserted, updated, skipped: parsed.data.length - inserted - updated, errors };
}
