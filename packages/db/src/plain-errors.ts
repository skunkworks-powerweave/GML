// A failed query throws Postgres's own error, with its code and constraint.
//
// Since 0.44 drizzle wraps it in a DrizzleQueryError whose message lists the
// query's values, so every log line with an error's message would carry names,
// telephone numbers and answers, and the refusals that read `err.code` would
// not find it. There is no setting for this; drizzle keeps the one place where
// it wraps out of its types. tests/behaviour/db-error-shape.test.ts fails if an
// update of drizzle moves it.
//
// Imported for its effect by ./client and by the tests' harness.

import { DrizzleQueryError } from "drizzle-orm";
import { PgPreparedQuery } from "drizzle-orm/pg-core";

type Prepared = { queryWithCache(...args: unknown[]): Promise<unknown> };

const prepared = PgPreparedQuery.prototype as unknown as Prepared;
const wrapping = prepared.queryWithCache;
prepared.queryWithCache = async function (this: Prepared, ...args) {
  try {
    return await wrapping.apply(this, args);
  } catch (err) {
    throw err instanceof DrizzleQueryError && err.cause ? err.cause : err;
  }
};
