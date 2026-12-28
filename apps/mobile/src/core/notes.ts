// Her private notes in one list (plan D3, "My notes"), each as it stands on this phone: what the server holds, under
// what is still on its way. The question is there when the activity is on the phone. Changed in the activity itself.

import type { Text } from "@gml/shared/workbook";
import type { Place, Store } from "./store";

export type MyNote = { place: Place; blockId: string; title: Text | null; label: Text | null; reviewed: readonly string[] | undefined; body: string };

export function myNotes(store: Store): MyNote[] {
  const [notes, waiting] = [store.notes(), store.waiting()];
  const boxes = [...notes, ...waiting.flatMap(({ change }) => (change.kind === "note" ? [change] : []))];
  const once = new Map(boxes.map((b) => [`${b.enrolmentId}/${b.activityId}/${b.blockId}`, b]));
  const activities = store.activities();
  // Read once for each activity: this list is drawn again at every change.
  const contents = new Map<string, ReturnType<Store["content"]>>();
  const at = (n: MyNote) => {
    const i = activities.findIndex((a) => a.enrolmentId === n.place.enrolment && a.id === n.place.activity);
    return i < 0 ? activities.length : i;
  };
  return [...once.values()]
    .flatMap(({ enrolmentId, activityId, blockId }): MyNote[] => {
      const place = { enrolment: enrolmentId, activity: activityId };
      const body = store.shownNote(place, blockId, notes, waiting)?.body;
      if (!body) return [];
      const spot = `${enrolmentId}/${activityId}`;
      if (!contents.has(spot)) contents.set(spot, store.content(place));
      const content = contents.get(spot);
      const block = content?.definition.parts.flatMap((p) => p.blocks).find((b) => b.id === blockId);
      return [{ place, blockId, title: activities.find((a) => a.enrolmentId === enrolmentId && a.id === activityId)?.title ?? null, label: block?.type === "note" ? block.label : null, reviewed: content?.definition.reviewed, body }];
    })
    .sort((a, b) => at(a) - at(b));
}
