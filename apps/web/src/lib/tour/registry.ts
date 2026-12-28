// Which tour belongs to the page at a path. tests/behaviour/tour-coverage.test.ts
// holds every signed-in page.tsx to having one.

import { LEARNER_TOURS } from "./defs/learner";
import { ADMIN_TOURS } from "./defs/admin";
import { STAFF_TOURS } from "./defs/staff";
import type { TourDef } from "./types";

export const TOURS: readonly TourDef[] = [...LEARNER_TOURS, ...ADMIN_TOURS, ...STAFF_TOURS];

const parts = (p: string) => p.split("?")[0]!.split("/").filter(Boolean);

/** The route that matches, a fixed segment beating a [variable] one. */
export function tourForPath(pathname: string, tours: readonly TourDef[] = TOURS): TourDef | null {
  const path = parts(pathname);
  let best: TourDef | null = null;
  let bestFixed = -1;
  for (const tour of tours) {
    const route = parts(tour.route);
    if (route.length !== path.length) continue;
    let fixed = 0;
    const fits = route.every((seg, i) => {
      if (seg.startsWith("[")) return true;
      fixed += 1;
      return seg === path[i];
    });
    if (fits && fixed > bestFixed) {
      best = tour;
      bestFixed = fixed;
    }
  }
  return best;
}
