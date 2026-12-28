"use client";

// The editor's forms (spec 174, WP 4.3), drawn from `FIELDS`. Functions, not components, so that the editor stays one
// component (as blocks.tsx does for the player). Every id on the page is made from where a field is, and no id of the
// definition is ever written where it can be read.

import type { ChangeEvent, ReactNode } from "react";
import type { useTranslations } from "next-intl";
import { MEDIA } from "@gml/shared/workbook";
import { ConfirmButton } from "@/components/ui/ConfirmDialog";
import {
  controllersBefore,
  domId,
  FIELDS,
  firstWords,
  get,
  hasText,
  LANGUAGES,
  list,
  move,
  newId,
  newItem,
  obj,
  prune,
  put,
  ROWS,
  setGroup,
  setText,
  str,
  type BlockType,
  type Field,
  type Json,
  type ListField,
  type Path,
} from "./model";

export type MediaChoice = { id: string; kind: string; title: string; rights: string; mimeType: string | null };

export type Kit = {
  t: ReturnType<typeof useTranslations>;
  /** The draft as it is when a handler runs. */
  update: (change: (draft: Json) => Json) => void;
  draft: Json;
  translations: boolean;
  media: MediaChoice[];
};

export const STACK = { display: "grid", gap: 8, minWidth: 0 } as const;
export const ROW = { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", minWidth: 0 } as const;
export const FIELD = { display: "grid", gap: 3, fontSize: 13, color: "var(--ink-2)", minWidth: 0 } as const;
export const INPUT = { minHeight: 44, width: "100%", minWidth: 0 } as const;
export const BUTTON = { minHeight: 44, minWidth: 44, maxWidth: "100%" } as const;
export const GROUP = { border: "1px solid var(--line-2)", borderRadius: 6, padding: 10, margin: 0, display: "grid", gap: 8, minWidth: 0 } as const;
export const HINT = { margin: 0, fontSize: 13, color: "var(--ink-3)" } as const;
export const TICK = { display: "flex", gap: 10, alignItems: "center", minHeight: 44, minWidth: 0 } as const;
export const BOX = { width: 20, height: 20, flex: "none" } as const;

type Typed = ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;

export const button = (label: string, onClick: () => void, more: { id?: string; disabled?: boolean; "aria-label"?: string; className?: string } = {}) => (
  <button type="button" {...more} className={more.className ?? "btn btn-sm"} style={BUTTON} onClick={onClick}>
    {label}
  </button>
);

/** Taking away what has writing in it asks first. */
export const remover = ({ t }: Kit, written: boolean, name: string, onRemove: () => void) =>
  written ? (
    <ConfirmButton action="workbookDelete" className="btn btn-sm btn-ghost" style={BUTTON} aria-label={t("remove", { name })} onConfirm={onRemove}>
      {t("removeShort")}
    </ConfirmButton>
  ) : (
    button(t("removeShort"), onRemove, { "aria-label": t("remove", { name }), className: "btn btn-sm btn-ghost" })
  );

export const movers = ({ t }: Kit, name: string, first: boolean, last: boolean, onMove: (by: -1 | 1) => void, id?: string) => (
  <>
    {button(t("up"), () => onMove(-1), { id: id && `${id}-up`, disabled: first, "aria-label": t("moveUp", { name }) })}
    {button(t("down"), () => onMove(1), { id: id && `${id}-down`, disabled: last, "aria-label": t("moveDown", { name }) })}
  </>
);

export function textField(kit: Kit, path: Path, value: unknown, name: string, more: { long?: boolean; optional?: boolean } = {}) {
  const { t, translations } = kit;
  const v = obj(value);
  return (
    <div key={path.join(".")} style={STACK}>
      {(translations ? LANGUAGES : (["en"] as const)).map((language) => {
        const id = domId([...path, language]);
        const named = translations ? t("labelIn", { label: name, language: t(`language.${language}`) }) : name;
        const props = {
          id,
          className: "text",
          style: INPUT,
          lang: language,
          value: str(v[language]),
          onChange: (e: Typed) => kit.update((d) => setText(d, path, language, e.target.value, more.optional)),
        };
        return (
          <label key={language} htmlFor={id} style={FIELD}>
            {more.optional ? t("labelOptional", { label: named }) : named}
            {more.long ? <textarea {...props} rows={3} /> : <input {...props} />}
          </label>
        );
      })}
    </div>
  );
}

function textsField(kit: Kit, f: Extract<Field, { kind: "texts" }>, path: Path, items: unknown[]) {
  const { t } = kit;
  const name = t(`item.${f.key}`);
  return (
    <fieldset key={f.key} style={GROUP}>
      <legend>{t(`field.${f.as ?? f.key}`)}</legend>
      {items.map((value, i) => {
        const numbered = t("numbered", { name, number: i + 1 });
        return (
          <div key={i} style={STACK}>
            {textField(kit, [...path, i], value, numbered, { long: f.long })}
            <div style={ROW}>
              {movers(kit, numbered, i === 0, i === items.length - 1, (by) => kit.update((d) => put(d, path, move(get(d, path) as unknown[], i, by))))}
              {remover(kit, hasText(value), numbered, () => kit.update((d) => put(d, [...path, i], undefined)))}
            </div>
          </div>
        );
      })}
      {button(t("add", { name }), () => kit.update((d) => put(d, path, [...((get(d, path) as unknown[]) ?? []), { en: "" }])), { id: domId(path) })}
    </fieldset>
  );
}

function listField(kit: Kit, f: ListField, path: Path, items: Json[], block: Json) {
  const { t } = kit;
  const name = t(`item.${f.name}`);
  return (
    <fieldset key={f.key} style={GROUP}>
      <legend>{t(`field.${f.as ?? f.key}`)}</legend>
      {items.map((item, i) => {
        const numbered = t("numbered", { name, number: i + 1 });
        return (
          <fieldset key={str(item.id) || i} style={GROUP}>
            <legend>{numbered}</legend>
            {fields(kit, f.of, [...path, i], item, block)}
            <div style={ROW}>
              {movers(kit, numbered, i === 0, i === items.length - 1, (by) => kit.update((d) => put(d, path, move(get(d, path) as unknown[], i, by))))}
              {remover(kit, hasText(item), numbered, () =>
                kit.update((d) => {
                  const without = put(d, [...path, i], undefined);
                  // An optional list with nothing in it is not there at all.
                  return prune(f.optional && !list(get(without, path)).length ? put(without, path, undefined) : without);
                }),
              )}
            </div>
          </fieldset>
        );
      })}
      {button(t("add", { name }), () => kit.update((d) => put(d, path, [...list(get(d, path)), newItem(f)])), { id: domId(path) })}
    </fieldset>
  );
}

function numberField(kit: Kit, path: Path, value: unknown, name: string) {
  const { t } = kit;
  const id = domId(path);
  return (
    <label key={path.join(".")} htmlFor={id} style={FIELD}>
      {t("labelOptional", { label: name })}
      <input
        id={id}
        className="text"
        style={{ ...INPUT, maxWidth: 160 }}
        inputMode="numeric"
        value={typeof value === "number" ? String(value) : ""}
        onChange={(e: Typed) => {
          const typed = e.target.value.trim();
          if (typed === "" || /^\d{1,6}$/.test(typed)) kit.update((d) => put(d, path, typed === "" ? undefined : Number(typed)));
        }}
      />
    </label>
  );
}

function mediaField(kit: Kit, path: Path, value: unknown, name: string, block: Json) {
  const { t, media } = kit;
  const id = domId(path);
  const wants = MEDIA[block.type as BlockType]!;
  const chosen = str(value);
  // Only what publishing would take, by its own rule; what is chosen already stays in the list whatever it has become.
  const fits = media.filter((m) => m.id === chosen || (m.rights !== "withdrawn" && m.kind === wants.kind && (!wants.mimeType || wants.mimeType.test(m.mimeType ?? ""))));
  return (
    <div key="media" style={STACK}>
      <label htmlFor={id} style={FIELD}>
        {name}
        <select id={id} className="text" style={INPUT} value={chosen} onChange={(e: Typed) => kit.update((d) => put(d, path, e.target.value || undefined))}>
          <option value="">{t("media.none")}</option>
          {fits.map((m) => (
            <option key={m.id} value={m.id}>
              {t("media.line", { title: m.title, rights: t(`media.rights.${m.rights}`) })}
            </option>
          ))}
          {chosen && !fits.some((m) => m.id === chosen) ? <option value={chosen}>{t("media.gone")}</option> : null}
        </select>
      </label>
      <a href="/admin/programmes/workbook/media" target="_blank" rel="noopener" style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>
        {t("media.add")}
      </a>
    </div>
  );
}

export const tick = (label: ReactNode, checked: boolean, onChange: () => void, key?: string, id?: string, disabled?: boolean) => (
  <label key={key} style={TICK}>
    <input type="checkbox" id={id} checked={checked} disabled={disabled} onChange={onChange} style={BOX} />
    <span>{label}</span>
  </label>
);

/** Which options of a practice item are right. None: the item only shows its explanation. */
function correctField(kit: Kit, path: Path, item: Json) {
  const { t } = kit;
  const correct = Array.isArray(item.correct) ? (item.correct as string[]) : [];
  return (
    <fieldset key="correct" style={GROUP} id={domId([...path, "correct"])}>
      <legend>{t("field.correct")}</legend>
      {list(item.options).map((o, i) => {
        const id = str(o.id);
        return tick(
          str(obj(o.label).en) || t("numbered", { name: t("item.option"), number: i + 1 }),
          correct.includes(id),
          () => {
            const next = correct.includes(id) ? correct.filter((c) => c !== id) : [...correct, id];
            kit.update((d) => put(d, [...path, "correct"], next.length ? next : undefined));
          },
          id,
        );
      })}
    </fieldset>
  );
}

/** Groups that open, over the choices: each choice in one of them. */
function groupsField(kit: Kit, path: Path, block: Json) {
  const { t } = kit;
  const groups = list(block.groups);
  const options = list(block.options);
  const at = [...path, "groups"];
  const name = t("item.group");
  return (
    <fieldset key="groups" style={GROUP}>
      <legend>{t("field.groups")}</legend>
      {groups.map((g, i) => {
        const numbered = t("numbered", { name, number: i + 1 });
        return (
          <div key={str(g.id)} style={STACK}>
            {textField(kit, [...at, i, "label"], g.label, numbered)}
            {remover(kit, hasText(g.label), numbered, () =>
              kit.update((d) => {
                const without = put(d, [...at, i], undefined);
                return list(get(without, at)).length ? without : put(without, at, undefined);
              }),
            )}
          </div>
        );
      })}
      {groups.length
        ? options.map((o, i) => {
            const id = domId([...path, "groupOf", i]);
            const held = groups.find((g) => Array.isArray(g.options) && g.options.includes(o.id));
            return (
              <label key={str(o.id)} htmlFor={id} style={FIELD}>
                {t("groupOf", { option: str(obj(o.label).en) || t("numbered", { name: t("item.option"), number: i + 1 }) })}
                <select id={id} className="text" style={INPUT} value={str(held?.id)} onChange={(e: Typed) => kit.update((d) => put(d, path, setGroup(obj(get(d, path)), o.id, e.target.value)))}>
                  <option value="">{t("noGroup")}</option>
                  {groups.map((g, k) => (
                    <option key={str(g.id)} value={str(g.id)}>
                      {str(obj(g.label).en) || t("numbered", { name, number: k + 1 })}
                    </option>
                  ))}
                </select>
              </label>
            );
          })
        : null}
      {button(
        t("add", { name }),
        () =>
          kit.update((d) => {
            const b = obj(get(d, path));
            // The first group takes every choice, so that none is left out.
            const first = !list(b.groups).length;
            return put(d, at, [...list(b.groups), { id: newId(), label: { en: "" }, options: first ? list(b.options).map((o) => o.id) : [] }]);
          }),
        { id: domId(at) },
      )}
    </fieldset>
  );
}

/** A table's rows: each with a name, or numbered. */
function tableRows(kit: Kit, path: Path, block: Json) {
  const { t } = kit;
  const named = block.rows !== undefined;
  const at = [...path, "rows"];
  const change = (next: (b: Json) => Json) => kit.update((d) => put(d, path, next(obj(get(d, path)))));
  const toNumbered = () =>
    change((b) => {
      const { rows, ...rest } = b;
      return { ...rest, slots: Math.min(Math.max(list(rows).length, 1), 15) };
    });
  const toNamed = () =>
    change((b) => {
      const { slots: _gone, ...rest } = b;
      return { ...rest, rows: [newItem(ROWS)] };
    });
  return (
    <div key="rows" style={STACK}>
      <p style={HINT}>{t(named ? "rowsNamed" : "rowsNumbered")}</p>
      {named ? (
        <>
          {hasText(block.rows) ? (
            <ConfirmButton action="workbookDelete" className="btn btn-sm" style={BUTTON} onConfirm={toNumbered}>
              {t("useNumbered")}
            </ConfirmButton>
          ) : (
            button(t("useNumbered"), toNumbered)
          )}
          {listField(kit, ROWS, at, list(block.rows), block)}
        </>
      ) : (
        <>
          {button(t("useNamed"), toNamed, { id: domId(at) })}
          {numberField(kit, [...path, "slots"], block.slots, t("field.slots"))}
        </>
      )}
    </div>
  );
}

/** The fields `specs` of the item at `path`. `block` is the block they are in. */
export function fields(kit: Kit, specs: Field[], path: Path, value: Json, block: Json): ReactNode {
  const { t } = kit;
  return specs.map((f) => {
    const at = [...path, f.key];
    const name = t(`field.${f.as ?? f.key}`);
    switch (f.kind) {
      case "text":
        return textField(kit, at, value[f.key], name, f);
      case "texts":
        return textsField(kit, f, at, (Array.isArray(value[f.key]) ? value[f.key] : []) as unknown[]);
      case "list":
        return listField(kit, f, at, list(value[f.key]), block);
      case "number":
        return numberField(kit, at, value[f.key], name);
      case "flag":
        return tick(name, value[f.key] === true, () => kit.update((d) => put(d, at, get(d, at) !== true)), f.key, domId(at));
      case "url":
        return (
          <label key={f.key} htmlFor={domId(at)} style={FIELD}>
            {name}
            <input id={domId(at)} type="url" className="text" style={INPUT} value={str(value[f.key])} onChange={(e: Typed) => kit.update((d) => put(d, at, e.target.value))} />
          </label>
        );
      case "media":
        return mediaField(kit, at, value[f.key], name, block);
      case "correct":
        return correctField(kit, path, value);
      case "groups":
        return groupsField(kit, path, value);
      case "tableRows":
        return tableRows(kit, path, value);
    }
  });
}

/** "Show only if": an earlier choice and its options, by their words. */
export function showIfField(kit: Kit, path: Path, block: Json) {
  const { t } = kit;
  const controllers = controllersBefore(kit.draft, block.id);
  const showIf = obj(block.showIf);
  const at = [...path, "showIf"];
  const id = domId(at);
  if (!controllers.length && !block.showIf) return null;
  const chosen = controllers.find((c) => c.id === showIf.block);
  const is = Array.isArray(showIf.is) ? (showIf.is as string[]) : [];
  return (
    <fieldset style={GROUP}>
      <legend>{t("showIf.title")}</legend>
      <label htmlFor={id} style={FIELD}>
        {t("showIf.question")}
        <select id={id} className="text" style={INPUT} value={str(showIf.block)} onChange={(e: Typed) => kit.update((d) => put(d, at, e.target.value ? { block: e.target.value, is: [] } : undefined))}>
          <option value="">{t("showIf.always")}</option>
          {controllers.map((c, i) => (
            <option key={str(c.id)} value={str(c.id)}>
              {firstWords(c) || t("numbered", { name: t("type.choice"), number: i + 1 })}
            </option>
          ))}
          {block.showIf && !chosen ? <option value={str(showIf.block)}>{t("showIf.gone")}</option> : null}
        </select>
      </label>
      {chosen ? (
        <fieldset style={{ ...GROUP, border: 0, padding: 0 }}>
          <legend>{t("showIf.answers")}</legend>
          {list(chosen.options).map((o, i) => {
            const option = str(o.id);
            return tick(
              str(obj(o.label).en) || t("numbered", { name: t("item.option"), number: i + 1 }),
              is.includes(option),
              () => {
                // Only options the question still has are kept.
                const known = list(chosen.options).map((x) => str(x.id));
                const next = is.includes(option) ? is.filter((x) => x !== option) : [...is, option];
                kit.update((d) => put(d, [...at, "is"], next.filter((x) => known.includes(x))));
              },
              option,
            );
          })}
        </fieldset>
      ) : null}
    </fieldset>
  );
}

/** An item in words, settings and all, for choosing between two of them. */
export function describe(kit: Kit, value: unknown, specs: Field[] | null = null): string[] {
  const { t, media } = kit;
  const o = obj(value);
  if ("en" in o) return LANGUAGES.flatMap((l) => (str(o[l]) ? [l === "en" ? str(o[l]) : t("labelIn", { label: str(o[l]), language: t(`language.${l}`) })] : []));
  const type = o.type as BlockType | undefined;
  const of = specs ?? (type ? FIELDS[type] : []);
  const line = (name: string, words: string) => (words ? [t("valueLine", { name, value: words })] : []);
  const out: string[] = type && !specs ? [t(`type.${type}`)] : [];
  const optionWords = (options: unknown, ids: unknown) =>
    list(options)
      .filter((x) => Array.isArray(ids) && ids.includes(x.id))
      .map((x) => str(obj(x.label).en))
      .join(", ");
  for (const f of of) {
    const name = t(`field.${f.as ?? f.key}`);
    const v = o[f.key];
    if (f.kind === "text") out.push(...line(name, describe(kit, v).join(" / ")));
    if (f.kind === "texts") out.push(...(Array.isArray(v) ? v : []).flatMap((x) => line(t(`item.${f.key}`), describe(kit, x).join(" / "))));
    if (f.kind === "flag") out.push(...line(name, t(v === true ? "yes" : "no")));
    if (f.kind === "number") out.push(...line(name, typeof v === "number" ? String(v) : ""));
    if (f.kind === "url") out.push(...line(name, str(v)));
    if (f.kind === "media") out.push(...line(name, v ? (media.find((m) => m.id === v)?.title ?? t("media.gone")) : ""));
    if (f.kind === "correct") out.push(...line(name, optionWords(o.options, v)));
    if (f.kind === "groups") out.push(...list(v).flatMap((g) => line(describe(kit, g.label).join(" / ") || t("item.group"), optionWords(o.options, g.options))));
    if (f.kind === "tableRows") out.push(...(o.rows ? list(o.rows).flatMap((x) => describe(kit, x, ROWS.of)) : line(t("field.slots"), String(o.slots ?? ""))));
    if (f.kind === "list") out.push(...list(v).flatMap((x) => describe(kit, x, f.of)));
  }
  if (type && o.showIf) {
    const showIf = obj(o.showIf);
    const controller = controllersBefore(kit.draft, o.id).find((c) => c.id === showIf.block);
    out.push(t("valueLine", { name: t("showIf.title"), value: controller ? `${firstWords(controller)}: ${optionWords(controller.options, showIf.is)}` : t("showIf.gone") }));
  }
  return out;
}
