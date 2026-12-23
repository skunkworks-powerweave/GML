// One block of an activity. The kinds of the first activity are drawn here; any
// other shows its label and sends her to the website, and never stands in the
// way of saving the rest.

import { useState } from "react";
import { Pressable, View } from "react-native";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { fieldsOf, MAX_ANSWER_CHARS, type Activity, type Block, type Text } from "@gml/shared/workbook";
import type { Copy, Place, Value } from "../core/store";
import type { Open } from "../native/app";
import { Button, Card, Field, H, P, Row, Tick } from "./kit";
import { Video } from "./Video";
import type { App } from "./useApp";

export type Kit = {
  app: App;
  open: Open;
  place: Place;
  definition: Activity;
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
  const fields = new Map(fieldsOf(kit.definition).map((f) => [f.key, f]));
  return copies.map((c) => {
    const entries = c.kind === "note" ? [["", String(c.payload.body ?? "")] as const] : (Object.entries(c.payload) as [string, Value][]);
    const words = entries
      .map(([key, v]) => (Array.isArray(v) ? v.map((id) => fields.get(key)?.options?.find((o) => o.id === id)).map((o, i) => (o ? app.say(o.label, c.reviewed) : v[i])).join(", ") : String(v)))
      .join("\n\n");
    const usable = c.kind === "note" ? kit.noting && kit.definition.parts.some((p) => p.blocks.some((b) => b.id === c.blockId)) : kit.answering && entries.every(([key]) => fields.has(key));
    const joinable = entries.every(([, v]) => typeof v === "string");
    return (
      <Card key={c.id}>
        <H small>{t("copy.title")}</H>
        {c.reason === "draft_conflict" ? <P soft>{t("copy.conflict")}</P> : null}
        <P>{words}</P>
        <Row>
          {usable ? <Button title={t("copy.use")} onPress={() => open.account.store.useCopy(c, "instead")} /> : null}
          {usable && joinable ? <Button title={t("copy.both")} onPress={() => open.account.store.useCopy(c, "both")} /> : null}
          <Button title={t("copy.drop")} onPress={() => open.account.store.settle(c)} />
        </Row>
      </Card>
    );
  });
}

export function BlockView({ kit, block: b, copies }: { kit: Kit; block: Block; copies: Copy[] }) {
  const { app, open, place, definition, answers } = kit;
  const { t } = app;
  const { store } = open.account;
  const say = (x: Text) => app.say(x, definition.reviewed);
  const [openCards, setOpenCards] = useState<string[]>([]);
  const mine = copies.filter((c) => (c.kind === "note" ? c.blockId === b.id : Object.keys(c.payload)[0] === b.id));
  const after = <Copies kit={kit} copies={mine} />;
  const help = "help" in b && b.help ? <P soft>{say(b.help)}</P> : null;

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
    case "upload": {
      const files = store.activity(place)?.work?.files ?? [];
      return (
        <View style={{ gap: 8 }}>
          <H small>{say(b.label)}</H>
          {help}
          {files.map((f) => (
            <P key={f.id}>{f.name ?? t("upload.unnamed")}</P>
          ))}
          {kit.editing ? <P soft>{t("upload.website")}</P> : null}
        </View>
      );
    }
    default: {
      const label = "label" in b ? say(b.label) : "title" in b ? say(b.title) : "alt" in b ? say(b.alt) : "";
      return (
        <Card>
          {label ? <H small>{label}</H> : null}
          <P soft>{t("activity.website")}</P>
        </Card>
      );
    }
  }
}
