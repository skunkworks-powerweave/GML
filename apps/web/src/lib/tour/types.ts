// Page tours: what each screen's walkthrough points at and says.
//
// A step is its own words in the three interface languages, kept beside the
// selector it points at, and only the server reads this folder: a screen's copy
// reaches the browser when its tour is asked for, not with every page.

import type { RoleName } from "@gml/shared/auth/roles";

/** [heading, explanation]. Plain words, and the button names as the screen shows them. */
export type Words = readonly [string, string];

export type TourStep = {
  /** A CSS selector: prefer [data-tour='…'] on the page's own element. A missing one is skipped. */
  target: string;
  /** Only these roles see the step (its part of the page is theirs alone). Default: everyone. */
  roles?: readonly RoleName[];
  en: Words;
  hi: Words;
  bo: Words;
};

export type TourDef = {
  /** Stable name, used to remember progress: change `v` when the steps change. */
  id: string;
  v?: number;
  /** The page file's route without its group, e.g. "/rtt/subject/[id]". */
  route: string;
  /** Who can open the page at all (the proxy's rule). Default: any signed-in user. */
  roles?: readonly RoleName[];
  steps: readonly TourStep[];
};
