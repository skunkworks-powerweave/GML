// Generic no-code admin grid. Renders any entity registered in ADMIN_ENTITIES.
// Server component — reads via Drizzle, gates by role, renders the table.
// Mutations live in actions.ts; the row form is row-form.tsx.
//
// SM-1 reminder: every mutation goes through withAudit() in actions.ts.
//
// Spec 114 (admin-grid-mutations) — adds:
//   • Edit row: ?edit=<rowId> swaps the create form for the edit form,
//     loaded with the row's current values. Uses updateRowAction.
//   • Delete row: client-side confirm via DeleteRowButton before posting
//     deleteRowAction (audit "admin.row.delete").
//   • Column filter UI: per-column inputs in a toolbar form that narrow the
//     grid via ?filter[<column>]=<value>. URL-driven so filters are
//     shareable / bookmarkable, ilike for text columns, equality for the
//     rest. The toolbar mirrors admin.jsx::AdminTable lines 111-114.
//
// Spec 152 (admin-grid-improvements, Workflow Run 14 MEDIUM audit closure) —
// the previous shipped filter pushed every column through ilike() including
// enums, booleans and numbers. Drizzle's pg driver may throw or coerce
// unsafely when ilike is applied to a non-text column. The fix is a
// column-type aware filter dispatcher that reads the column's Zod schema
// from `entity.formSchema._def.shape()`: ZodString → ilike (case-insensitive
// contains); ZodEnum → eq() after validating the value is in the enum;
// ZodBoolean → eq() with a true/"true" coercion; ZodNumber → eq() with a
// finite-number guard; unknown / unsupported → skip silently. The skipped
// filters are logged in `appliedFilters._skipped` so the audit-trail of a
// PII-audited entity (SM-9) still records the user's intent.
//
// Spec 157 (admin-grid-sort-and-bulk-delete, Workflow Run 15 MISS closure) —
// adds two features the JSX prototype carried but the v1 grid missed:
//   (1) Sortable columns. URL-driven `?sort=<col>&dir=<asc|desc>`. Whitelist
//       the sortable column to `entity.displayColumns[].key` so a user
//       cannot inject SQL via the search param. Default sort is
//       `createdAt DESC` when the table has that column, falling back to
//       `id ASC`. Each <th> header becomes a button that navigates to the
//       same page with the new sort params.
//   (2) Bulk row select + delete. A leftmost checkbox column per row plus a
//       header "select all" checkbox feed a small client island
//       (bulk-toolbar.tsx::BulkSelectionProvider). A sticky toolbar above
//       the table renders "Delete N selected" when ≥1 row is checked. The
//       server action `bulkDeleteAction` runs DELETE in a single transaction
//       and audits `admin.row.bulk_delete` with count + ids[0..5] in metadata.
//   Sort + bulk delete are role-gated identically to the existing single-row
//   delete (entity.mutateRoles via mutateRolesFor in actions.ts).
//
// Every word on the page is in the user's language: the grid's own (adminData
// grid.*), the entity's title, column headers and enum values
// (adminData.entities.<slug>, admin/labels.ts). Row values are data.

import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { and, asc, desc, eq, getTableName, gte, ilike, lt, type SQL } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { db } from "@gml/db";
import { ADMIN_ENTITIES } from "@/admin/registry";
import { requireRole } from "@/lib/guards";
import { assertSectionGate, getActiveGrant } from "@/lib/gates";
import { hasAnyRole } from "@gml/shared/auth/roles";
import { recordAudit } from "@/lib/audit";
import { lookupOwn } from "@/lib/lookup";
import { getDeviceType } from "@/lib/device";
import { MobileEntityCardList } from "@/admin/components/MobileEntityCardList";
import { importLinkFields, referenceLabels, referenceOptions, withCurrentValues, type RefContext } from "@/admin/references";
import { exportRolesFor, inScope } from "@/admin/access";
import { CONSTRAINT_MESSAGES, TRIGGER_RULES } from "@/admin/db-errors";
import { istDayRange, toIstDate, toIstDateTime } from "@/admin/dates";
import { dateInputType, enumOptions } from "@/admin/zod-shape";
import { adminMessage, columnLabel, entityLabel, enumLabel, fieldLabel, rowFormText, type Translate } from "@/admin/labels";
import { deleteWarning } from "@/admin/delete-effects";
import type { AdminDb, AdminMessage } from "@/admin/types";
import { RowForm } from "./row-form";
import { DeleteRowButton } from "./delete-button";
import { ImportCsv } from "./import-csv";
import {
  BulkDeleteToolbar,
  BulkRowCheckbox,
  BulkSelectAllCheckbox,
  BulkSelectionProvider,
} from "./bulk-toolbar";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ entity: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PAGE_SIZE = 50;

/**
 * Parse `?filter[<key>]=<value>` style query params into a plain object.
 * Next.js flattens bracket-notation into keys like "filter[name]"; we accept
 * both that form and the JSON-shorthand `?filters=<base64-json>` (not used yet
 * but reserved for a future "save filter set" affordance).
 */
function extractFilters(
  sp: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const m = /^filter\[(.+)\]$/.exec(k);
    if (!m) continue;
    const key = m[1];
    const raw = Array.isArray(v) ? v[0] : v;
    if (typeof raw === "string" && raw.trim() !== "") out[key] = raw.trim();
  }
  return out;
}

/**
 * Spec 152 — peel optional/nullable/default wrappers off a Zod node so we can
 * read the inner type name. Mirrors `row-form.tsx::inferInputType` (spec 114).
 */
function unwrapZod(zodType: z.ZodTypeAny): z.ZodTypeAny {
  let inner: z.ZodTypeAny = zodType;
  const peek = (z: z.ZodTypeAny) =>
    z as unknown as { _def?: { innerType?: z.ZodTypeAny } };
  while (peek(inner)._def?.innerType) inner = peek(inner)._def!.innerType!;
  return inner;
}

/**
 * Spec 152 — column-type-aware filter dispatcher.
 *
 * The previous shipped code pushed every column's value through
 * `ilike(col, "%v%")`. Drizzle's pg driver applies LOWER() to the column
 * for ilike() — on an enum, boolean or numeric column the cast fails and
 * the whole page renders an Error Boundary. The fix below reads the
 * column's Zod type from `entity.formSchema._def.shape()` and dispatches:
 *
 *   - ZodString  → ilike(col, "%v%") (case-insensitive contains)
 *   - ZodEnum    → eq(col, v) only when v ∈ enum.options
 *   - ZodBoolean → eq(col, v === "true")
 *   - ZodNumber  → eq(col, Number(v)) only when the result is finite
 *   - anything else (Zod object, array, date, …) → skip (warn in dev)
 *
 * Returns `null` for "skip this column" — the caller appends to whereClauses
 * only when the dispatcher returns an SQL fragment. The skipped-key list is
 * surfaced in `appliedFilters._skipped` so the SM-9 audit row records the
 * user's intent even when the filter didn't reach the DB.
 *
 * DISPATCH ON THE SQL COLUMN, NOT THE ZOD TYPE. Every foreign key is
 * z.string().uuid(), so the ZodString branch sent School, Mentor, Class ...
 * filters through `uuid ILIKE text`: Postgres has no such operator, and the
 * whole grid 500'd into the error boundary -- 28 filter boxes on 17 of 20
 * entities, a complete valid UUID included. sessions.scheduledDate
 * (z.string() over a DATE) did the same, and date/timestamp columns with no
 * string schema were dropped silently, returning the unfiltered table. The
 * Drizzle column's own type decides the operator now; zod only contributes
 * an enum's allowed values. A value the column cannot hold is skipped and
 * `note` records why (a grid.skip.* message), which the page shows.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `%value%` for ILIKE, with the operator's own wildcards taken literally. */
function containsPattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function buildColumnFilter(
  zodType: z.ZodTypeAny | undefined,
  col: unknown,
  value: string,
  note: (why: AdminMessage) => void = () => undefined,
  // A shown-only column's fixed values (AdminColumn.choices): an approval state.
  displayChoices?: readonly string[],
): SQL | null {
  const column = col as { columnType?: string; enumValues?: readonly string[] };
  const inner = zodType ? unwrapZod(zodType) : undefined;
  const typeName = (inner as unknown as { _def?: { typeName?: string } } | undefined)?._def?.typeName;

  // An enum -- a ZodEnum over a varchar, or a Postgres enum column -- matches
  // exactly, and only one of its values.
  const options =
    typeName === "ZodEnum"
      ? (((inner as unknown as { options?: readonly string[] }).options) ?? [])
      : column.columnType === "PgEnumColumn"
        ? (column.enumValues ?? [])
        : (displayChoices ?? null);
  if (options) {
    if (!options.includes(value)) {
      note({ key: "grid.skip.notOneOf", values: { options: options.join(", ") } });
      return null;
    }
    return eq(col as never, value as never);
  }

  switch (column.columnType) {
    case "PgUUID":
      // A link to another row: the filter's picker submits its id.
      if (!UUID_RE.test(value)) {
        // Past REF_OPTION_LIMIT there is no list to pick from, only a box.
        note({ key: "grid.skip.pasteId" });
        return null;
      }
      return eq(col as never, value as never);
    case "PgText":
    case "PgVarchar":
    case "PgChar":
      // ZodString's case: case-insensitive "contains".
      return ilike(col as never, containsPattern(value));
    case "PgBoolean": {
      // ZodBoolean's case.
      const v = value.toLowerCase();
      if (v !== "true" && v !== "false" && v !== "yes" && v !== "no") {
        note({ key: "grid.skip.yesNo" });
        return null;
      }
      return eq(col as never, (v === "true" || v === "yes") as never);
    }
    case "PgInteger":
    case "PgSmallInt":
    case "PgBigInt53":
    case "PgNumeric":
    case "PgReal":
    case "PgDoublePrecision": {
      // ZodNumber's case.
      const n = Number(value);
      if (!Number.isFinite(n)) {
        note({ key: "grid.skip.notNumber" });
        return null;
      }
      return eq(col as never, n as never);
    }
    case "PgDate":
    case "PgDateString":
      if (!istDayRange(value)) {
        note({ key: "grid.skip.notDate" });
        return null;
      }
      return eq(col as never, value.trim() as never);
    case "PgTimestamp": {
      // That calendar day in the programme's timezone.
      const day = istDayRange(value);
      if (!day) {
        note({ key: "grid.skip.notDate" });
        return null;
      }
      return and(gte(col as never, day[0] as never), lt(col as never, day[1] as never))!;
    }
    default:
      note({ key: "grid.skip.notFilterable" });
      return null;
  }
}

/** The delete refusals the grid names by `?error=`; any other code is "unknown". */
const GRID_ERRORS = ["still_referenced", "duplicate", "delete_failed"] as const;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const entity = lookupOwn(ADMIN_ENTITIES, (await params).entity);
  return entity ? { title: entityLabel((await getTranslations("adminData")) as unknown as Translate, entity) } : {};
}

export default async function AdminGridPage({ params, searchParams }: PageProps) {
  const { entity: slug } = await params;
  const sp = await searchParams;
  const entity = lookupOwn(ADMIN_ENTITIES, slug);
  if (!entity) notFound();

  // Role gate — readRoles guards the page; mutateRoles enforced in actions.ts.
  const session = await requireRole(entity.readRoles);
  // Section gate, for entities whose rows a section password protects
  // (observation-cycles, mentor-pairings): without it the grid was a way to
  // read and export them round /observation's own gate. admin/access.ts.
  if (entity.gate) {
    await assertSectionGate(session.user.id, entity.gate, `/admin/data/${slug}`);
  }
  const t = await getTranslations("adminData");
  // The same translator, as admin/labels.ts takes it.
  const tl = t as unknown as Translate;
  const tAction = await getTranslations("action");
  const title = entityLabel(tl, entity);
  const header = (key: string) => columnLabel(tl, entity, key);
  // The row form is a client component: its field labels, hints and enum
  // choices are resolved here and passed down, not shipped to every page.
  const formText = rowFormText(tl, entity);

  // Can THIS caller actually export?
  //
  // exportCsv re-gates PII-bearing entities to super_admin specifically, per
  // SM-9 -- but the button was rendered to anyone who could read the grid. So a
  // programme_admin on /admin/data/learners was shown "Export CSV", clicked it,
  // and was navigated away to /forbidden. Offering an action and then refusing
  // it reads as a broken permission rather than a deliberate one.
  const canExport =
    hasAnyRole(session.user.role, exportRolesFor(entity)) &&
    (!(entity.piiAudited && entity.slug === "learners") || session.user.role === "super_admin");

  // Same reasoning as canExport, in the other direction: readRoles gets you
  // onto this page, mutateRoles is what the import endpoint enforces. Rendering
  // "Import CSV" to an observer who can only read the grid would offer an
  // action that answers 403.
  // Mirrors the endpoint's own fallback exactly (mutateRoles ?? readRoles);
  // if these two ever disagree the button lies about what will happen.
  const mayWrite = hasAnyRole(session.user.role, entity.mutateRoles ?? entity.readRoles);
  // An entity can refuse bulk import and still be written row by row (noImport).
  const canImport = mayWrite && !entity.noImport;

  // THE SAME RULE FOR EVERY WRITE CONTROL. Add, Edit, Delete and the bulk
  // selection were rendered to every reader, and each of them posts to an
  // action that requires mutateRoles (actions.ts mutateRolesFor) -- so a
  // programme_admin on a super_admin-only table, or anyone on a read-only
  // list (approvals: mutateRoles []), was offered them and sent to /forbidden.
  // A reader who cannot write gets the rows, their details (?edit= opens a
  // read-only panel instead of the form) and nothing that writes; the phone
  // card list follows the same flag. The actions still check on their own.
  const canMutate = mayWrite;

  const pageNum = Math.max(1, Number(sp.page ?? 1) || 1);
  const offset = (pageNum - 1) * PAGE_SIZE;

  // Spec 023: choose grid (desktop) vs cards (mobile) by reading the device
  // cookie set by useDeviceType(). The client effect keeps the cookie in
  // sync with the real viewport on each navigation, so SSR picks the right
  // layout from the first request after the cookie is established.
  const device = await getDeviceType();

  // Spec 114 + Spec 152: filter UI. `filter[<column>]=<value>` narrows the
  // underlying query. Spec 152 swaps the blanket-ilike for a column-type-aware
  // dispatcher (see `buildColumnFilter` above) — ilike for ZodString,
  // equality for ZodEnum / ZodBoolean / ZodNumber, skip-with-warn for
  // anything else. The skipped keys are still surfaced in `appliedFilters`
  // (under the `_skipped` map) so the SM-9 audit row captures user intent.
  const filters = extractFilters(sp);
  const columnsByKey = new Map(entity.displayColumns.map((c) => [c.key, c]));
  const tableColumns = entity.table as unknown as Record<string, unknown>;
  // UNWRAP BEFORE READING THE SHAPE.
  //
  // `_def.shape` exists on a ZodObject and on nothing else. Three entities --
  // resources, sessions and subjects -- declare their schema as
  // `z.object({...}).refine(...)`, which produces a ZodEffects WRAPPING the
  // object, so `_def.shape` was undefined, `formShape` fell back to `{}`, and
  // every column filter on those three entities hit the "unknown column type"
  // branch and was silently discarded. The filter box accepted input, the URL
  // changed, the audit row recorded the intent -- and the grid returned the
  // unfiltered table. Exactly the entities whose tables are largest.
  //
  // `.refine()` can nest, so this unwraps to a fixed point rather than one
  // level. ZodDefault / ZodOptional are handled for the same reason.
  const formShape = (() => {
    let schema: z.ZodTypeAny = entity.formSchema as unknown as z.ZodTypeAny;
    for (let depth = 0; depth < 10; depth++) {
      const def = schema._def as unknown as {
        shape?: (() => Record<string, z.ZodTypeAny>) | Record<string, z.ZodTypeAny>;
        schema?: z.ZodTypeAny;
        innerType?: z.ZodTypeAny;
      };
      if (def.shape) {
        const raw = typeof def.shape === "function" ? def.shape() : def.shape;
        return (raw ?? {}) as Record<string, z.ZodTypeAny>;
      }
      const inner = def.schema ?? def.innerType;
      if (!inner) break;
      schema = inner;
    }
    return {} as Record<string, z.ZodTypeAny>;
  })();
  const whereClauses: SQL[] = [];
  const appliedFilters: Record<string, string> = {};
  const skippedFilters: Record<string, string> = {};
  // Why each skipped filter did not apply, shown above the grid: a filter
  // that is quietly dropped reads as "these are the matching rows".
  const skippedWhy: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (!columnsByKey.has(key)) continue; // ignore unknown columns
    const col = tableColumns[key];
    if (!col) continue;
    const clause = buildColumnFilter(
      formShape[key],
      col,
      value,
      (why) => {
        skippedWhy[key] = adminMessage(tl, why);
      },
      columnsByKey.get(key)?.choices,
    );
    if (clause === null) {
      skippedFilters[key] = value;
      continue;
    }
    appliedFilters[key] = value;
    whereClauses.push(clause);
  }
  // Only the rows this table shows (AdminEntity.rowScope): a teacher's unsent plan is not listed.
  if (entity.rowScope) whereClauses.push(entity.rowScope);

  // Spec 114: edit mode — `?edit=<rowId>` opens the inline edit form.
  const editRowId = typeof sp.edit === "string" ? sp.edit : Array.isArray(sp.edit) ? sp.edit[0] : undefined;
  let editRow: Record<string, unknown> | undefined;
  if (editRowId) {
    const idCol = (entity.table as unknown as { id: unknown }).id;
    const editRows = (await db
      .select()
      .from(entity.table as never)
      .where(inScope(entity, eq(idCol as never, editRowId)))
      .limit(1)) as Record<string, unknown>[];
    editRow = editRows[0];
  }

  // Spec 157: sort param parsing. Whitelist the `sort` column to one of the
  // entity.displayColumns[].key values so a malicious user cannot inject SQL
  // via the search param. Default sort is `createdAt DESC` when the table
  // carries that column (every v2 table does), falling back to `id ASC`.
  const rawSort = typeof sp.sort === "string" ? sp.sort : Array.isArray(sp.sort) ? sp.sort[0] : undefined;
  const rawDir = typeof sp.dir === "string" ? sp.dir : Array.isArray(sp.dir) ? sp.dir[0] : undefined;
  const sortableKeys = new Set(entity.displayColumns.map((c) => c.key));
  const hasCreatedAt = "createdAt" in tableColumns;
  const sortKey =
    rawSort && sortableKeys.has(rawSort)
      ? rawSort
      : hasCreatedAt
        ? "createdAt"
        : "id";
  const sortDir: "asc" | "desc" =
    rawDir === "asc" || rawDir === "desc"
      ? rawDir
      : sortKey === "createdAt"
        ? "desc"
        : "asc";
  const sortCol = tableColumns[sortKey] ?? tableColumns["id"];

  // Drizzle's loose table typing here is acceptable for the generic grid path.
  // Specific admin views (spec 047+) can replace this with typed selects.
  const baseQuery = db.select().from(entity.table as never);
  const filteredQuery =
    whereClauses.length > 0
      ? baseQuery.where(whereClauses.length === 1 ? whereClauses[0]! : and(...whereClauses)!)
      : baseQuery;
  const sortedQuery = sortCol
    ? filteredQuery.orderBy((sortDir === "desc" ? desc : asc)(sortCol as never))
    : filteredQuery;
  const rows = (await sortedQuery.limit(PAGE_SIZE).offset(offset)) as Record<string, unknown>[];

  // SM-9 enforcement: PII-bearing entities (e.g. learners) must record every
  // server-side read in the audit log. recordAudit is fire-and-forget so a
  // failure here never breaks the page render.
  //
  // Spec 152 — `skippedFilters` captures user intent even when the column-type
  // dispatcher rejected the value (unknown enum option, NaN on a numeric
  // column, etc.) so the audit log still tells the full story of what the
  // user tried to narrow by.
  if (entity.piiAudited) {
    void recordAudit({
      // auditName where the slug is not a valid action segment
      // (session-attendance -> session_attendance.view).
      action: entity.auditName ? `${entity.auditName}.view` : `${entity.slug}.view`,
      entityType: entity.slug,
      metadata: {
        rowCount: rows.length,
        page: pageNum,
        filters: appliedFilters,
        skippedFilters,
      },
    });
  }

  // FOREIGN KEYS BY NAME. Every link to another row used to render as its
  // UUID, in the grid and on the mobile cards alike, so "which school is this
  // teacher at?" meant copying a UUID into another grid's filter. displayRows
  // carries the referenced row's label in place of the id for rendering only;
  // `rows` keeps the ids for edit links, selection and delete.
  // (admin/references.ts derives the FK fields from the table itself.)
  // Links into a gated table are named only for a viewer holding its
  // password (admin/references.ts).
  const refCtx: RefContext = { gateOpen: async (gate) => Boolean(await getActiveGrant(session.user.id, gate)) };
  // The import panel says which columns take a name (csv.ts resolves them).
  const linkedColumns = await importLinkFields(entity, refCtx);
  // The row a read-only panel shows is named the same way as the grid's rows.
  const refLabels = await referenceLabels(db, entity, editRow && !canMutate ? [...rows, editRow] : rows, refCtx);
  // Each column's allowed values, where it is an enum -- a ZodEnum over a
  // varchar, a Postgres enum column, or a shown-only column's own list
  // (AdminColumn.choices): its filter offers them, and its cells and choices
  // show them by name (adminData.entities.<slug>.enum).
  const choicesFor = (key: string): string[] | null => {
    const col = tableColumns[key] as { columnType?: string; enumValues?: readonly string[] } | undefined;
    const shown = columnsByKey.get(key)?.choices;
    return (
      enumOptions(formShape[key]) ??
      (col?.columnType === "PgEnumColumn" ? [...(col.enumValues ?? [])] : shown ? [...shown] : null)
    );
  };
  const yesNo = (v: boolean) => (v ? t("grid.yes") : t("grid.no"));
  // The columns a row's read-only panel lists: the grid's, then the form's.
  const detailKeys = [...new Set([...entity.displayColumns.map((c) => c.key), ...entity.formFields])];
  const toDisplay = (r: Record<string, unknown>, keys: readonly string[]) => {
    const out: Record<string, unknown> = { ...r };
    for (const [field, labels] of Object.entries(refLabels)) {
      const v = r[field];
      if (typeof v === "string" && labels[v]) out[field] = labels[v];
    }
    for (const key of keys) {
      const v = r[key];
      const choices = typeof v === "string" ? choicesFor(key) : null;
      if (choices) out[key] = enumLabel(tl, entity, key, v as string, choices);
      else if (typeof v === "boolean") out[key] = yesNo(v);
    }
    // Timestamps in the programme's timezone, with their time: the cells used
    // to show the UTC date alone, so a webinar at 10:30 IST and one at 23:00
    // IST the day before looked identical (admin/dates.ts).
    for (const [field, v] of Object.entries(r)) {
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        out[field] =
          dateInputType(entity, field) === "date" ? toIstDate(v) : toIstDateTime(v).replace("T", " ");
      }
    }
    return out;
  };
  const displayRows = rows.map((r) => toDisplay(r, entity.displayColumns.map((c) => c.key)));
  // The form's pickers and the filters': every row each FK field may point
  // at, by name.
  const refOptions = await referenceOptions(db, entity, refCtx);
  // ...and the edit form offers each link it already has, even one the
  // picker would not list (an account since given another role), so the
  // select never falls back to "— none —" and unlinks it on save.
  const editOptions = editRow && canMutate ? await withCurrentValues(db, entity, refOptions, editRow) : refOptions;

  // What else a delete deletes or unlinks, from the foreign keys
  // (admin/delete-effects.ts), said in the confirmation before it happens.
  const deleteText = canMutate
    ? deleteWarning(tl, entity.table)
    : null;

  const fmt = (col: { key: string; format?: (v: unknown) => string }, row: Record<string, unknown>) => {
    const v = row[col.key];
    if (col.format) return col.format(v);
    if (v === null || v === undefined) return "—";
    if (v instanceof Date) return toIstDate(v);
    if (typeof v === "object") return JSON.stringify(v);
    if (typeof v === "boolean") return yesNo(v);
    return String(v);
  };

  // Preserve filter + sort querystring on pagination links (spec 157).
  const buildPageHref = (page: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(appliedFilters)) {
      params.set(`filter[${k}]`, v);
    }
    if (rawSort && sortableKeys.has(rawSort)) params.set("sort", sortKey);
    if (rawDir === "asc" || rawDir === "desc") params.set("dir", sortDir);
    params.set("page", String(page));
    return `?${params.toString()}`;
  };

  // Spec 157: build a sort link for a column header. Clicking cycles between
  // asc / desc (same column toggle) or sets a new column (default asc, or
  // desc for createdAt to keep recent rows on top).
  const buildSortHref = (colKey: string) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(appliedFilters)) {
      params.set(`filter[${k}]`, v);
    }
    const nextDir: "asc" | "desc" =
      sortKey === colKey
        ? sortDir === "asc"
          ? "desc"
          : "asc"
        : colKey === "createdAt"
          ? "desc"
          : "asc";
    params.set("sort", colKey);
    params.set("dir", nextDir);
    return `?${params.toString()}`;
  };

  // Row ids for the bulk-select client island. We compute server-side so the
  // "select all" checkbox knows which ids are currently rendered (page slice,
  // post-filter, post-sort).
  const allRowIds = rows
    .map((r) => (r.id != null ? String(r.id) : ""))
    .filter(Boolean);

  // The bold cell is the row's name: the first column, or the next one where
  // the first is the login account (teachers, mentors).
  const nameCol = entity.displayColumns[0]?.key === "userId" ? 1 : 0;

  // Failures from deleteRowAction / bulkDeleteAction, which used to be
  // swallowed into console.error while the page revalidated and re-rendered
  // the undeleted row -- so the button looked broken rather than refused.
  const rawError = typeof sp.error === "string" ? sp.error : undefined;
  // Only a code in GRID_ERRORS names a message: nothing typed into the URL
  // is used as a message path (an inherited name like __proto__ included).
  const knownError = (GRID_ERRORS as readonly string[]).includes(rawError ?? "") ? rawError : undefined;
  // `ref` is the table that still references the row (actions.ts
  // gridErrorQuery). Named by its entity label, so the operator knows where to
  // go; an unregistered table falls back to the generic sentence.
  const rawRef = typeof sp.ref === "string" ? sp.ref : undefined;
  const refEntity = rawRef
    ? Object.values(ADMIN_ENTITIES).find((e) => getTableName(e.table) === rawRef)
    : undefined;
  // `refused` names the constraint that refused a delete with a sentence of its
  // own (actions.ts gridErrorQuery): a phase a completion rule lists, an
  // enrolment with a completion record. The sentence is admin/db-errors.ts's,
  // so only a constraint mapped there says anything.
  const refusedKey = rawError === "refused" ? (lookupOwn(CONSTRAINT_MESSAGES, sp.constraint) ?? lookupOwn(TRIGGER_RULES, sp.constraint)?.fallback) : undefined;
  // `locked` names the row a guard refused to delete (actions.ts
  // gridErrorQuery); the sentence -- why a signed-off cycle cannot be deleted
  // -- is the entity guard's own, asked again here. Nothing typed into the
  // URL is printed.
  const lockedRowId = typeof sp.row === "string" && UUID_RE.test(sp.row) ? sp.row : undefined;
  let lockedReason: string | null = null;
  if (rawError === "locked" && lockedRowId && entity.guardMutation) {
    const idCol = (entity.table as unknown as { id: unknown }).id;
    const [locked] = (await db
      .select()
      .from(entity.table as never)
      .where(inScope(entity, eq(idCol as never, lockedRowId)))
      .limit(1)) as Record<string, unknown>[];
    // As the delete asked it: for this administrator (her own closed enrolment, AP-J).
    const reason = locked
      ? await entity.guardMutation("delete", locked, undefined, db as unknown as AdminDb, { id: session.user.id })
      : null;
    lockedReason = reason ? adminMessage(tl, reason) : null;
  }
  const gridError = rawError
    ? rawError === "locked"
      ? (lockedReason ?? t("grid.errors.locked"))
      : refusedKey
      ? tl(refusedKey)
      : rawError === "still_referenced" && refEntity
      ? t("grid.errors.stillReferencedBy", { entity: entityLabel(tl, refEntity) })
      : knownError
      ? t(`grid.errors.${knownError}`)
      : t("grid.errors.unknown")
    : null;

  // The entity's links to a page that does what a field edit cannot (a certification's revoke).
  const rowLinks = (row: Record<string, unknown>) =>
    entity.rowLinks
      ?.filter((l) => l.show?.(row) ?? true)
      .map((l) => (
        <Link
          key={l.key}
          href={l.href(row)}
          className="text-xs text-neutral-700 hover:underline"
          data-action={l.key}
        >
          {t(`entities.${slug}.actions.${l.key}`)}
        </Link>
      ));

  return (
    <div className="page-body">
      {gridError ? (
        <div
          role="alert"
          data-testid="grid-error"
          className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {gridError}
        </div>
      ) : null}
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-neutral-500">
            {t.rich("grid.crumb", {
              link: (chunks) => (
                <Link href="/admin" className="underline">
                  {chunks}
                </Link>
              ),
            })}
          </p>
          <h1 className="text-2xl font-semibold">{title}</h1>
        </div>
        <div className="relative flex flex-wrap items-center gap-2 text-xs text-neutral-500">
          <span className="whitespace-nowrap">{t("grid.pageRows", { page: pageNum, count: rows.length })}</span>
          {canImport ? (
            <ImportCsv
              entitySlug={slug}
              entityLabel={title}
              // `id` too: a row carrying one updates that row (csv.ts importCsv).
              acceptedColumns={[
                "id",
                ...entity.formFields,
                // `zone` is read as `zoneId` (csv.ts)
                ...linkedColumns.map((c) => c.replace(/Id$/, "")),
              ]}
              linkedColumns={linkedColumns}
              reportsDuplicates={Boolean(entity.duplicateKey)}
            />
          ) : null}
          {canExport ? (
            <a
              href={`/api/admin/data/${slug}/export`}
              className="gml-btn-ink inline-flex h-[38px] items-center whitespace-nowrap rounded-lg border border-neutral-300 bg-white px-3 text-[13.5px] font-semibold text-neutral-800 hover:border-neutral-400"
              title={t("grid.exportTitle")}
            >{t("grid.exportCsv")}</a>
          ) : (
            <span
              className="inline-flex h-[38px] items-center whitespace-nowrap rounded-lg border border-neutral-200 bg-white px-3 text-[13.5px] font-semibold text-neutral-500"
              title={t("grid.exportLocked")}
            >{t("grid.exportCsv")}</span>
          )}
        </div>
      </header>

      {/* Spec 114: edit panel. When ?edit=<id> is set and the row was found,
          swap the "Add new" form for an "Edit row" form prefilled with values. */}
      {editRowId && editRow ? (
        <section className="mb-8 rounded-lg border border-amber-300 bg-amber-50 p-4" data-row-panel={canMutate ? "edit" : "view"}>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-sm font-medium text-amber-900">{canMutate ? t("grid.editRow") : t("grid.viewRow")}</h2>
            <Link href={`/admin/data/${slug}`} className="text-xs text-amber-900 hover:underline">
              {t("grid.close")}
            </Link>
          </div>
          {/* The row's id, whole and selectable: what another table's UUID box
              (a link past REF_OPTION_LIMIT) and a CSV id column ask for. The
              grid shows every link by name and nowhere else shows an id. */}
          <p className="mb-3 text-xs text-amber-900">
            {t.rich("grid.rowId", {
              id: String(editRow.id),
              code: (chunks) => (
                <code data-testid="edit-row-id" className="select-all font-mono">
                  {chunks}
                </code>
              ),
            })}
          </p>
          {canMutate ? (
            <>
              <RowForm
                entitySlug={slug}
                mode="edit"
                rowId={editRowId}
                initialValues={editRow}
                options={editOptions}
                text={formText}
              />
              {/* The phone's card list has no Delete of its own: its View
                  opens this panel, so the row can be deleted from here too,
                  with the same confirmation. */}
              <div className="mt-4 flex items-center gap-3 border-t border-amber-200 pt-3">
                {rowLinks(editRow)}
                <DeleteRowButton
                  entitySlug={slug}
                  rowId={editRowId}
                  rowLabel={entity.describeRow?.(editRow)}
                  warning={deleteText ?? undefined}
                />
              </div>
            </>
          ) : (
            // A reader who cannot write: the row, named as the grid names it.
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="row-details">
              {(() => {
                const shown = toDisplay(editRow, detailKeys);
                return detailKeys.map((key) => (
                  <div key={key} className="min-w-0">
                    <dt className="text-[11px] font-medium text-amber-900">
                      {columnsByKey.has(key) ? header(key) : fieldLabel(tl, entity, key)}
                    </dt>
                    <dd className="whitespace-pre-wrap break-words text-sm text-neutral-800">{fmt({ key }, shown)}</dd>
                  </div>
                ));
              })()}
            </dl>
          )}
        </section>
      ) : canMutate ? (
        <section data-tour="data-add" className="mb-8 rounded-lg border border-neutral-200 bg-white p-4">
          {/* "Add new" (adminData.grid.addNew) */}
          <h2 className="mb-3 text-sm font-medium text-neutral-700">{t("grid.addNew")}</h2>
          <RowForm entitySlug={slug} mode="create" options={refOptions} text={formText} />
        </section>
      ) : (
        <p
          role="note"
          data-testid="grid-read-only"
          className="mb-6 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600"
        >
          {t("grid.readOnly")}
        </p>
      )}

      {/* Spec 114: column-filter toolbar. URL-driven (`?filter[<col>]=<value>`).
          Mirrors admin.jsx::AdminTable toolbar (lines 111-114). */}
      <section data-tour="data-filters" className="mb-4 rounded-lg border border-neutral-200 bg-white p-3">
        {Object.keys(skippedFilters).length > 0 ? (
          <p
            role="status"
            data-testid="grid-filters-skipped"
            className="mb-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900"
          >
            {t("grid.notApplied", {
              filters: Object.entries(skippedFilters)
                .map(([k, v]) =>
                  t("grid.notAppliedItem", {
                    column: columnsByKey.has(k) ? header(k) : k,
                    value: v,
                    why: skippedWhy[k] ?? t("grid.skip.unusable"),
                  }),
                )
                .join("; "),
              count: Object.keys(skippedFilters).length,
            })}
          </p>
        ) : null}
        <form method="get" className="flex flex-wrap items-end gap-2" data-filter-form="true">
          {entity.displayColumns.map((c) => {
            // Each column's filter is the control its type needs: a picker of
            // the linked rows for a foreign key, the allowed values for an
            // enum or a flag, a date picker for a date -- a "contains…" box on
            // a UUID column was what crashed the page.
            const name = `filter[${c.key}]`;
            const current = filters[c.key] ?? "";
            const cls =
              // i18n-ignore: CSS class list
              "h-10 rounded-lg border border-neutral-300 bg-white px-3 text-sm focus:border-teal focus:outline-none";
            const col = tableColumns[c.key] as { columnType?: string; enumValues?: readonly string[] } | undefined;
            const refs = refOptions[c.key];
            const choices = choicesFor(c.key);
            let control: ReactNode;
            if (Array.isArray(refs)) {
              control = (
                <select name={name} defaultValue={current} className={cls}>
                  <option value="">{t("grid.any")}</option>
                  {refs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              );
            } else if (choices) {
              control = (
                <select name={name} defaultValue={current} className={cls}>
                  <option value="">{t("grid.any")}</option>
                  {choices.map((v) => (
                    <option key={v} value={v}>
                      {enumLabel(tl, entity, c.key, v, choices)}
                    </option>
                  ))}
                </select>
              );
            } else if (col?.columnType === "PgBoolean") {
              control = (
                <select name={name} defaultValue={current} className={cls}>
                  <option value="">{t("grid.any")}</option>
                  <option value="true">{t("grid.yes")}</option>
                  <option value="false">{t("grid.no")}</option>
                </select>
              );
            } else if (col?.columnType === "PgTimestamp" || col?.columnType === "PgDate" || col?.columnType === "PgDateString") {
              control = <input type="date" name={name} defaultValue={current} className={cls} />;
            } else {
              // A link past REF_OPTION_LIMIT has no list: it takes a whole id.
              control = (
                <input
                  name={name}
                  defaultValue={current}
                  placeholder={refs === null ? t("grid.pasteId") : t("grid.contains")}
                  className={cls}
                />
              );
            }
            return (
              <label key={c.key} className="flex min-w-[8rem] flex-col gap-1 text-[13px] text-neutral-600">
                <span className="font-medium">{header(c.key)}</span>
                {control}
              </label>
            );
          })}
          <div className="flex gap-2">
            <button
              type="submit"
              className="h-10 rounded-lg bg-navy px-3.5 text-[13.5px] font-semibold text-white hover:bg-neutral-800"
            >
              {t("grid.applyFilters")}
            </button>
            {Object.keys(appliedFilters).length > 0 ? (
              <a
                href={`/admin/data/${slug}`}
                className="inline-flex h-10 items-center rounded-lg border border-neutral-300 px-3.5 text-[13.5px] font-semibold text-neutral-700 hover:border-neutral-400"
              >
                {t("grid.clear")}
              </a>
            ) : null}
          </div>
        </form>
      </section>

      {device === "mobile" ? (
        <>
          <section data-tour="data-rows" className="mb-4">
            <MobileEntityCardList
              entitySlug={slug}
              entityLabel={title}
              rows={displayRows}
              columns={entity.displayColumns.map((c) => ({
                key: c.key,
                label: header(c.key),
                format: c.format,
              }))}
              canExport={canExport}
              canEdit={canMutate}
            />
          </section>
          <nav
            className="mb-6 flex items-center justify-between rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-500"
            aria-label={t("grid.cardPagination")}
          >
            <div>
              {pageNum > 1 ? (
                <Link href={buildPageHref(pageNum - 1)} className="inline-flex h-[34px] items-center rounded-md border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 hover:border-neutral-400">{t("grid.prev")}</Link>
              ) : (
                <span aria-disabled="true" className="inline-flex h-[34px] items-center rounded-md border border-neutral-200 bg-neutral-50 px-3 text-[13px] text-neutral-500">{t("grid.prev")}</span>
              )}
            </div>
            <div>{t("grid.page", { page: pageNum })}</div>
            <div>
              {rows.length === PAGE_SIZE ? (
                <Link href={buildPageHref(pageNum + 1)} className="inline-flex h-[34px] items-center rounded-md border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 hover:border-neutral-400">{t("grid.next")}</Link>
              ) : (
                <span aria-disabled="true" className="inline-flex h-[34px] items-center rounded-md border border-neutral-200 bg-neutral-50 px-3 text-[13px] text-neutral-500">{t("grid.next")}</span>
              )}
            </div>
          </nav>
        </>
      ) : null}

      <section
        data-tour="data-rows"
        className="rounded-lg border border-neutral-200 bg-white"
        style={device === "mobile" ? { display: "none" } : undefined}
        aria-hidden={device === "mobile"}
      >
        <BulkSelectionProvider allRowIds={allRowIds}>
          {/* Spec 157: sticky bulk-action toolbar — only visible when ≥1 row is
              selected, and only to a role that may delete. */}
          {canMutate ? <BulkDeleteToolbar entitySlug={slug} warning={deleteText ?? undefined} /> : null}
          <div className="overflow-x-auto" tabIndex={0}>
          <table className="min-w-full text-sm">
            <thead className="gml-grid-head border-b border-neutral-200 bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                {/* Spec 157: select-all checkbox column -- the checkbox only for a
                    role that may delete; the column stays, so the layout does not
                    shift between roles. */}
                <th
                  scope="col"
                  className="w-8 px-3 py-2 font-medium"
                  data-bulk-select-col="true"
                >
                  {canMutate ? <BulkSelectAllCheckbox /> : null}
                </th>
                {entity.displayColumns.map((c) => {
                  const isActive = sortKey === c.key;
                  const arrow = isActive ? (sortDir === "asc" ? " ↑" : " ↓") : "";
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      className="px-3 py-2 font-medium"
                      aria-sort={
                        isActive
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <Link
                        href={buildSortHref(c.key)}
                        role="button"
                        data-sort-header={c.key}
                        className="inline-flex items-center gap-1 font-semibold text-neutral-600 hover:text-neutral-900"
                      >
                        {header(c.key)}
                        <span aria-hidden="true" className="text-teal">{arrow}</span>
                      </Link>
                    </th>
                  );
                })}
                <th className="px-3 py-2 font-medium text-right">{t("grid.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={entity.displayColumns.length + 2} className="px-3 py-8 text-center text-neutral-500">
                    {Object.keys(appliedFilters).length > 0
                      ? t("grid.noMatches")
                      : canMutate
                        ? t("grid.empty")
                        : t("grid.emptyReadOnly")}
                  </td>
                </tr>
              ) : (
                displayRows.map((row, i) => {
                  const rowId = row.id != null ? String(row.id) : "";
                  const rowLabel = entity.describeRow?.(row);
                  return (
                    <tr key={rowId || i} className="border-t border-neutral-100">
                      {/* Spec 157: per-row bulk-select checkbox. */}
                      <td className="px-3 py-3">
                        {rowId && canMutate ? <BulkRowCheckbox rowId={rowId} /> : null}
                      </td>
                      {entity.displayColumns.map((c, ci) => (
                        <td key={c.key} className={ci === nameCol ? "px-3 py-3 font-semibold text-neutral-900" : "px-3 py-3"}>{fmt(c, row)}</td>
                      ))}
                      <td className="px-3 py-3 text-right">
                        <div className="flex items-center justify-end gap-3">
                          {rowId ? (
                            <Link
                              href={`/admin/data/${slug}?edit=${encodeURIComponent(rowId)}`}
                              className="text-[12.5px] font-semibold text-teal-deep hover:underline"
                              data-action={canMutate ? "edit-row" : "view-row"}
                            >
                              {canMutate ? tAction("edit") : t("grid.view")}
                            </Link>
                          ) : null}
                          {rowId && canMutate ? rowLinks(rows[i]!) : null}
                          {rowId && canMutate ? (
                            <DeleteRowButton
                              entitySlug={slug}
                              rowId={rowId}
                              rowLabel={rowLabel}
                              warning={deleteText ?? undefined}
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <nav className="flex items-center justify-between border-t border-neutral-100 bg-neutral-50 px-4 py-2.5 text-xs text-neutral-500">
          <div>
            {pageNum > 1 ? (
              <Link href={buildPageHref(pageNum - 1)} className="inline-flex h-[34px] items-center rounded-md border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 hover:border-neutral-400">{t("grid.prev")}</Link>
            ) : (
              <span aria-disabled="true" className="inline-flex h-[34px] items-center rounded-md border border-neutral-200 bg-neutral-50 px-3 text-[13px] text-neutral-500">{t("grid.prev")}</span>
            )}
          </div>
          <div>
            {rows.length === PAGE_SIZE ? (
              <Link href={buildPageHref(pageNum + 1)} className="inline-flex h-[34px] items-center rounded-md border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 hover:border-neutral-400">{t("grid.next")}</Link>
            ) : (
              <span aria-disabled="true" className="inline-flex h-[34px] items-center rounded-md border border-neutral-200 bg-neutral-50 px-3 text-[13px] text-neutral-500">{t("grid.next")}</span>
            )}
          </div>
        </nav>
        </BulkSelectionProvider>
      </section>
    </div>
  );
}
