// One block of an activity, with the website's meaning
// (apps/web/src/components/workbook). A kind from a newer server shows its label
// and sends her to the website, and never stands in the way of saving the rest.

import { useEffect, useState } from "react";
import { Image, Linking, Pressable, Text as Glyph, View } from "react-native";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { fieldsOf, labelText, MAX_ANSWER_CHARS, tableRows, type Activity, type Block, type Text } from "@gml/shared/workbook";
import { blockOfCopy, pickOf, siteOf, verdict } from "../core/blocks";
import type { Copy, Place, Value } from "../core/store";
import type { AttachError } from "../core/uploads";
import { besideCopy } from "../core/words";
import { addFile, removeFile, type Open } from "../native/app";
import { uriOf } from "../native/files";
import { Button, Card, colors, confirm, Field, H, P, Row, Tick } from "./kit";
import { Download, OpenFile } from "./parts";
import { Video } from "./Video";
import type { App } from "./useApp";

export type Kit = {
  app: App;
  open: Open;
  place: Place;
  definition: Activity;
  /** Blocks of a kind this app does not know, with their label (core/blocks.ts). */
  unknown: ReadonlyMap<string, Text | undefined>;
  media: VersionResponse["media"];
  answers: Record<string, Value>;
  /** May she work on it (tick), answer, and write her private note. */
  editing: boolean;
  answering: boolean;
  noting: boolean;
};

/** A version of her own words that did not become her work, next to where it belongs. */
export function Copies({ kit, copies }: { kit: Kit; copies: Copy[] }) {
  const { app, open } = kit;
  const { t } = app;
  const { store } = open.account;
  const fields = new Map(fieldsOf(kit.definition).map((f) => [f.key, f]));
  return copies.map((c) => {
    const entries = c.kind === "note" ? [[c.blockId ?? "", String(c.payload.body ?? "")] as const] : (Object.entries(c.payload) as [string, Value][]);
    const words = (key: string, v: Value) =>
      Array.isArray(v) ? v.map((id) => fields.get(key)?.options?.find((o) => o.id === id)).map((o, i) => (o ? app.say(o.label, c.reviewed) : v[i])).join(", ") : String(v);
    const usable = c.kind === "note" ? kit.noting && kit.definition.parts.some((p) => p.blocks.some((b) => b.id === c.blockId)) : kit.answering && entries.every(([key]) => fields.has(key));
    const joinable = entries.every(([, v]) => typeof v === "string");
    const use = (how: "instead" | "both") => store.useCopy(c, how);
    const drop = () => store.settle(c);
    // Written in two places (plan F8 case 5): both texts side by side, and she chooses.
    const two = c.reason === "draft_conflict" ? besideCopy(store, c) : null;
    return (
      <Card key={c.id}>
        <H small>{t("copy.title")}</H>
        {two ? (
          <>
            <P>{t("copy.conflict")}</P>
            {two.lines.map((line) => {
              const field = fields.get(line.key);
              return (
                <View key={line.key} style={{ gap: 4 }}>
                  {two.lines.length > 1 && field ? <P soft>{app.say(labelText(field.labels), c.reviewed)}</P> : null}
                  <H small>{t(two.mine ? "copy.fromThisPhone" : "copy.inAnswerNow")}</H>
                  <P>{words(line.key, two.mine ? line.other : line.now) || t("activity.blank")}</P>
                  <H small>{t("copy.otherOne")}</H>
                  <P>{words(line.key, two.mine ? line.now : line.other) || t("activity.blank")}</P>
                </View>
              );
            })}
          </>
        ) : (
          <P>{entries.map(([key, v]) => words(key, v)).join("\n\n")}</P>
        )}
        <Row>
          {!usable ? (
            <Button title={t("copy.drop")} onPress={drop} />
          ) : two?.mine ? (
            <>
              <Button title={t("copy.keepMine")} onPress={() => use("instead")} />
              <Button title={t("copy.keepOther")} onPress={drop} />
            </>
          ) : (
            <>
              <Button title={t("copy.use")} onPress={() => use("instead")} />
              <Button title={t("copy.drop")} onPress={drop} />
            </>
          )}
          {usable && joinable ? <Button title={t("copy.both")} onPress={() => use("both")} /> : null}
        </Row>
      </Card>
    );
  });
}

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;
/** What a block is drawn with, and her language of the content. */
function tools(kit: Kit) {
  const { app, open, definition } = kit;
  return { t: app.t, store: open.account.store, say: (x: Text) => app.say(x, definition.reviewed) };
}

/** A table: each row a card. With one column the table's title once, then the row names. */
function Rows({ kit, block: b, copies }: { kit: Kit; block: Of<"rows">; copies: Copy[] }) {
  const { place, answers, answering } = kit;
  const { t, store, say } = tools(kit);
  const [opened, setOpened] = useState(1);
  const held = new Set(copies.flatMap((c) => Object.keys(c.payload)));
  const table = tableRows(b, answers, answering, opened, (key) => held.has(key));
  const one = b.columns.length === 1;
  return (
    <View style={{ gap: 8 }}>
      <H small>{say(b.label)}</H>
      {b.help ? <P soft>{say(b.help)}</P> : null}
      {b.minRows ? <P soft>{t("block.minRows", { count: b.minRows })}</P> : null}
      {answering ? <P soft>{t("activity.shared")}</P> : null}
      {table.rows.map((row) => {
        const name = row.name ? say(row.name) : t("block.rowNumber", { number: row.number! });
        return (
          <Card key={row.id}>
            {one ? null : <H small>{name}</H>}
            {row.cells.map((f) => {
              const label = one ? name : say(f.labels[2]!);
              const value = (answers[f.key] ?? "") as string;
              return answering ? (
                <Field key={f.key} label={label} spoken={one ? undefined : `${name}, ${label}`} value={value} onChangeText={(next) => (setOpened(table.rows.length), store.type(place, f.key, next))} multiline maxLength={f.max} />
              ) : (
                <View key={f.key}>
                  <P soft>{label}</P>
                  <P>{value || t("activity.blank")}</P>
                </View>
              );
            })}
            <Copies kit={kit} copies={copies.filter((c) => row.cells.some((f) => f.key === Object.keys(c.payload)[0]))} />
          </Card>
        );
      })}
      {table.more ? <Button title={t("block.addRow")} label={`${t("block.addRow")}: ${say(b.label)}`} onPress={() => setOpened(table.more!)} /> : null}
    </View>
  );
}

/** Practice: her picks, "Check", and the result in words beside the item. No total and no score. */
function Practice({ kit, block: b }: { kit: Kit; block: Of<"practice"> }) {
  const { place, editing } = kit;
  const { t, store, say } = tools(kit);
  const [checked, setChecked] = useState<string[]>([]);
  /** "Try again" takes the mark off the screen; her next pick replaces the kept one. */
  const [cleared, setCleared] = useState<string[]>([]);
  return (
    <View style={{ gap: 8 }}>
      <H small>{say(b.label)}</H>
      {b.help ? <P soft>{say(b.help)}</P> : null}
      {editing ? <P soft>{t("practice.help")}</P> : null}
      {b.items.map((item) => {
        const pick = !editing || cleared.includes(item.id) ? undefined : pickOf(store.resume(place), b.id, item.id);
        const done = pick !== undefined && checked.includes(item.id);
        const result = done ? verdict(item, pick) : null;
        const not = (ids: string[]) => ids.filter((x) => x !== item.id);
        return (
          <Card key={item.id}>
            <P>{say(item.prompt)}</P>
            {item.options.map((o) =>
              editing ? (
                <Tick
                  key={o.id}
                  one
                  title={say(o.label)}
                  on={pick === o.id}
                  onPress={() => {
                    setChecked(not(checked));
                    setCleared(not(cleared));
                    store.position(place, { practice: { [b.id]: { [item.id]: o.id } } });
                  }}
                />
              ) : (
                <P key={o.id} soft>{`• ${say(o.label)}`}</P>
              ),
            )}
            {editing && (item.correct || item.explanation) ? (
              <Button
                title={t(done ? "practice.again" : "practice.check")}
                disabled={pick === undefined}
                onPress={() => {
                  setChecked(done ? not(checked) : [...checked, item.id]);
                  if (done) setCleared([...cleared, item.id]);
                }}
              />
            ) : null}
            {result ? <P live>{t(`practice.${result}`)}</P> : null}
            {(done || !editing) && item.explanation ? <P live>{say(item.explanation)}</P> : null}
          </Card>
        );
      })}
    </View>
  );
}

function ClassActivity({ kit, block: b }: { kit: Kit; block: Of<"classActivity"> }) {
  const { t, say } = tools(kit);
  return (
    <Card>
      <H small>{say(b.title)}</H>
      {b.group ? <P>{`${t("block.group")}: ${say(b.group)}`}</P> : null}
      {b.materials ? <P>{`${t("block.materials")}: ${say(b.materials)}`}</P> : null}
      {b.steps.map((step, i) => (
        <P key={step.id}>{`${i + 1}. ${say(step.text)}${step.minutes ? ` (${t("block.minutes", { count: step.minutes })})` : ""}`}</P>
      ))}
      {b.roles?.length ? <H small>{t("block.roles")}</H> : null}
      {b.roles?.map((role) => (
        <View key={role.id}>
          <P>{say(role.label)}</P>
          <P soft>{say(role.text)}</P>
        </View>
      ))}
    </Card>
  );
}

/** Its boxes as text, level by level in reading order, then what they mean. */
function Diagram({ kit, block: b }: { kit: Kit; block: Of<"diagram"> }) {
  const { say } = tools(kit);
  return (
    <Card>
      <H small>{say(b.title)}</H>
      {b.levels.map((level, i) => (
        <View key={i} style={{ gap: 4 }}>
          {i ? (
            <Glyph accessibilityElementsHidden importantForAccessibility="no" style={{ textAlign: "center", color: colors.soft }}>
              ↓
            </Glyph>
          ) : null}
          <Row>
            {level.boxes.map((box, j) => (
              <View key={j} style={{ flexGrow: 1, flexShrink: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 8 }}>
                <P>{say(box)}</P>
              </View>
            ))}
          </Row>
        </View>
      ))}
      <P>{say(b.explanation)}</P>
    </Card>
  );
}

function LinkOut({ kit, block: b }: { kit: Kit; block: Of<"link"> }) {
  const { t, say } = tools(kit);
  const site = siteOf(b.url);
  return (
    <Card>
      <H small>{say(b.title)}</H>
      <P soft>{say(b.source)}</P>
      {site ? (
        <>
          <P soft>{t("block.otherSite", { host: site })}</P>
          <P soft>{t("block.needsInternet")}</P>
          <Button title={t("block.open", { title: say(b.title) })} onPress={() => void Linking.openURL(b.url).catch(() => {})} />
        </>
      ) : null}
    </Card>
  );
}

/**
 * A picture: from the phone when she keeps it (only one that may be kept), else
 * while she is connected, held in memory and never written to the phone.
 */
function Picture({ kit, block: b }: { kit: Kit; block: Of<"image"> }) {
  const { app, open, media } = kit;
  const { t, say } = tools(kit);
  const medium = media.find((m) => m.id === b.mediaId);
  const file = open.downloads.ready(b.mediaId);
  const kept = file && !app.lock ? uriOf(open.account.user.id, file) : null;
  const info = open.account.store.media().find((m) => m.id === b.mediaId);
  const wanted = !kept && app.online && Boolean(medium?.available);
  /** undefined: not here yet; null: it did not come. */
  const [uri, setUri] = useState<string | null>();
  const [ratio, setRatio] = useState(4 / 3);
  useEffect(() => {
    let current = true;
    if (wanted) void open.account.api.picture(`media/${b.mediaId}/file`).then((got) => current && setUri(got));
    return () => {
      current = false;
    };
  }, [wanted, b.mediaId]);
  const alt = say(b.alt);
  if (!medium?.available) {
    return (
      <View style={{ gap: 8 }}>
        <P>{alt}</P>
        <P soft>{t("activity.unavailable")}</P>
      </View>
    );
  }
  const shown = kept ?? (app.online ? uri : null);
  return (
    <View style={{ gap: 8 }}>
      {shown ? (
        <Image
          source={{ uri: shown }}
          accessible
          accessibilityRole="image"
          accessibilityLabel={alt}
          resizeMode="contain"
          style={{ width: "100%", aspectRatio: ratio }}
          onLoad={({ nativeEvent: { source } }) => source.height && setRatio(source.width / source.height)}
        />
      ) : (
        <P>{alt}</P>
      )}
      {wanted && uri === null ? <P soft>{t("block.pictureFailed")}</P> : null}
      {kept ? null : <P soft>{t("block.online")}</P>}
      {info?.download || file ? <Download app={app} open={open} mediaId={b.mediaId} /> : null}
      {b.caption ? <P>{say(b.caption)}</P> : null}
      {medium.attribution ? <P soft>{medium.attribution}</P> : null}
    </View>
  );
}

/** A photo or a PDF with her answers: what is there, what is on its way, and adding and removing, also without a network. */
function Uploads({ kit, block: b }: { kit: Kit; block: Of<"upload"> }) {
  const { app, open, place, answering } = kit;
  const { t, store, say } = tools(kit);
  const [failed, setFailed] = useState<AttachError | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    setFailed(null);
    setFailed(await addFile(open, place));
    setBusy(false);
  };
  return (
    <View style={{ gap: 8 }}>
      <H small>{say(b.label)}</H>
      {b.help ? <P soft>{say(b.help)}</P> : null}
      {store.attached(place).map((f) => {
        const name = f.name ?? t("upload.unnamed");
        return (
          <Card key={f.id}>
            <P>{f.pending ? t("upload.notSent", { name }) : name}</P>
            {f.pending ? null : <OpenFile app={app} from="documents" id={f.id} title={name} type={f.type} />}
            {answering ? (
              <Button
                title={t("upload.remove")}
                label={`${t("upload.remove")}: ${name}`}
                onPress={() => confirm(t("upload.removeConfirm"), t("upload.remove"), t("cancel"), () => removeFile(open, place, f.id))}
              />
            ) : null}
          </Card>
        );
      })}
      {answering ? (
        <>
          <P soft>{t("upload.limits")}</P>
          {store.again(place) ? <P soft>{t("upload.again")}</P> : null}
          <Button title={t("upload.add")} disabled={busy} onPress={() => void add()} />
          {failed ? <P bad live>{t(`upload.${failed}`)}</P> : null}
        </>
      ) : null}
    </View>
  );
}

export function BlockView({ kit, block: b, copies }: { kit: Kit; block: Block; copies: Copy[] }) {
  const { app, open, place, definition, answers } = kit;
  const { t } = app;
  const { store } = open.account;
  const say = (x: Text) => app.say(x, definition.reviewed);
  const [openCards, setOpenCards] = useState<string[]>([]);
  const mine = copies.filter((c) => blockOfCopy(c, definition) === b.id);
  const after = <Copies kit={kit} copies={mine} />;
  const help = "help" in b && b.help ? <P soft>{say(b.help)}</P> : null;

  if (kit.unknown.has(b.id)) {
    const label = kit.unknown.get(b.id);
    return (
      <Card>
        {label ? <H small>{say(label)}</H> : null}
        <P soft>{t("activity.website")}</P>
      </Card>
    );
  }

  switch (b.type) {
    case "text":
      return <P>{say(b.body)}</P>;
    case "reading": {
      const medium = b.mediaId ? kit.media.find((m) => m.id === b.mediaId) : undefined;
      const gone = medium !== undefined && !medium.available;
      return (
        <View style={{ gap: 8 }}>
          <H small>{say(b.title)}</H>
          {!b.sections.length || gone ? (
            <P soft>{t(medium?.available && !medium.offlineAllowed ? "activity.onlineOnly" : "activity.unavailable")}</P>
          ) : (
            b.sections.map((section, i) => (
              <View key={i} style={{ gap: 6 }}>
                {section.heading ? <H small>{say(section.heading)}</H> : null}
                {section.paragraphs.map((paragraph, j) => (
                  <P key={j}>{say(paragraph)}</P>
                ))}
              </View>
            ))
          )}
          {medium?.attribution ? <P soft>{medium.attribution}</P> : null}
        </View>
      );
    }
    case "video":
      return <Video app={app} open={open} block={b} medium={kit.media.find((m) => m.id === b.mediaId)} place={place} reviewed={definition.reviewed} writable={kit.noting} />;
    case "cards":
      return (
        <View style={{ gap: 8 }}>
          {b.cards.map((c) => {
            const shown = openCards.includes(c.id);
            return (
              <Card key={c.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: shown }}
                  onPress={() => setOpenCards(shown ? openCards.filter((x) => x !== c.id) : [...openCards, c.id])}
                  style={{ minHeight: 48, justifyContent: "center" }}
                >
                  <H small>{`${say(c.title)}  ${shown ? "−" : "+"}`}</H>
                </Pressable>
                {shown
                  ? c.body.map((row, i) => (
                      <View key={i}>
                        <P soft>{say(row.label)}</P>
                        <P>{say(row.text)}</P>
                      </View>
                    ))
                  : null}
              </Card>
            );
          })}
        </View>
      );
    case "acknowledge": {
      const ticked = store.done(place).includes(b.id);
      return <Tick title={say(b.label)} on={ticked} disabled={ticked || !kit.editing} onPress={() => store.tick(place, b.id)} />;
    }
    case "choice": {
      const chosen = (answers[b.id] ?? []) as string[];
      const full = b.multiple && b.max !== undefined && chosen.length >= b.max;
      const option = (o: (typeof b.options)[number]) => {
        const on = chosen.includes(o.id);
        return (
          <Tick
            key={o.id}
            one={!b.multiple}
            title={say(o.label)}
            on={on}
            disabled={!kit.answering || (full && !on)}
            onPress={() => store.type(place, b.id, !b.multiple ? [o.id] : on ? chosen.filter((x) => x !== o.id) : [...chosen, o.id])}
          />
        );
      };
      return (
        <View style={{ gap: 8 }}>
          <H small>
            {say(b.label)}
            {b.required ? ` (${t("learning.required")})` : ""}
          </H>
          {help}
          <P soft>{!b.multiple ? t("activity.chooseOne") : b.max ? t("activity.chooseUpTo", { max: b.max }) : t("activity.chooseMany")}</P>
          <P soft>{t("activity.shared")}</P>
          {b.groups
            ? b.groups.map((g) => (
                <View key={g.id} style={{ gap: 8 }}>
                  <H small>{say(g.label)}</H>
                  {g.options.map((id) => option(b.options.find((o) => o.id === id)!))}
                </View>
              ))
            : b.options.map(option)}
          {after}
        </View>
      );
    }
    case "shortText":
    case "longText":
    case "note": {
      const note = b.type === "note";
      const value = note ? (store.shownNote(place, b.id)?.body ?? "") : ((answers[b.id] ?? "") as string);
      const editable = note ? kit.noting : kit.answering;
      const max = note ? MAX_ANSWER_CHARS : (fieldsOf(definition).find((f) => f.key === b.id)?.max ?? MAX_ANSWER_CHARS);
      const write = (next: string) => (note ? store.note(place, b.id, next) : store.type(place, b.id, next));
      const length = Array.from(value).length;
      return (
        <View style={{ gap: 8 }}>
          {editable ? (
            <Field
              label={`${say(b.label)}${"required" in b && b.required ? ` (${t("learning.required")})` : ""}`}
              hint={t(note ? "activity.private" : "activity.shared")}
              value={value}
              onChangeText={write}
              multiline={b.type !== "shortText"}
              maxLength={max}
            />
          ) : (
            <>
              <H small>{say(b.label)}</H>
              {note ? <P soft>{t("activity.private")}</P> : null}
              <P>{value}</P>
            </>
          )}
          {help}
          {editable && !note ? <P soft>{t("activity.counter", { count: length, max })}</P> : null}
          {b.type === "note" && editable
            ? b.words?.map((list) => (
                <View key={list.id} style={{ gap: 6 }}>
                  <P soft>{say(list.label)}</P>
                  <Row>
                    {list.words.map((word, i) => (
                      <Button key={i} title={say(word)} onPress={() => write(value && !/\s$/.test(value) ? `${value} ${say(word)}` : value + say(word))} />
                    ))}
                  </Row>
                </View>
              ))
            : null}
          {after}
        </View>
      );
    }
    case "upload":
      return <Uploads kit={kit} block={b} />;
    case "rows":
      return <Rows kit={kit} block={b} copies={mine} />;
    case "practice":
      return <Practice kit={kit} block={b} />;
    case "classActivity":
      return <ClassActivity kit={kit} block={b} />;
    case "diagram":
      return <Diagram kit={kit} block={b} />;
    case "link":
      return <LinkOut kit={kit} block={b} />;
    case "image":
      return <Picture kit={kit} block={b} />;
    case "file": {
      const medium = kit.media.find((m) => m.id === b.mediaId);
      return (
        <Card>
          <H small>{say(b.title)}</H>
          {medium?.available ? (
            <>
              <OpenFile app={app} from="media" id={b.mediaId} title={say(b.title)} kept={!app.lock && open.downloads.ready(b.mediaId) !== null} />
              {medium.offlineAllowed ? <Download app={app} open={open} mediaId={b.mediaId} /> : null}
            </>
          ) : (
            <P soft>{t("activity.unavailable")}</P>
          )}
          {medium?.attribution ? <P soft>{medium.attribution}</P> : null}
        </Card>
      );
    }
    default:
      b satisfies never;
      return null;
  }
}
