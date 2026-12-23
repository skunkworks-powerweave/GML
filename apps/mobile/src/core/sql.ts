// The one shape of a database the app's rules use: expo-sqlite on the phone
// (src/native/db.ts), node:sqlite in the tests. Synchronous on purpose: between
// the lines of one transaction nothing else of the app can run, so an edit and
// its queue entry, or an answer and its cursor, are kept together or not at all.

export type Param = string | number | null;
export type Sql = {
  exec(sql: string): void;
  run(sql: string, ...params: Param[]): void;
  all<T>(sql: string, ...params: Param[]): T[];
};

const open = new WeakSet<Sql>();

/** All of `work` or none of it. Called inside a transaction it is part of that one. */
export function transaction<T>(db: Sql, work: () => T): T {
  if (open.has(db)) return work();
  db.exec("BEGIN IMMEDIATE");
  open.add(db);
  try {
    const out = work();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    open.delete(db);
  }
}

/**
 * One step for each version of the app's database, never edited once an app with
 * it was given to anybody. `records` and `outbox` hold her work: no step drops
 * or empties them (tests/behaviour/app-mobile-source.test.ts).
 */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
   CREATE TABLE records (kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (kind, id));
   CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, change TEXT NOT NULL, about TEXT NOT NULL,
     sent INTEGER NOT NULL DEFAULT 0, refused TEXT);
   CREATE TABLE content_versions (version_id TEXT NOT NULL, hash TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (version_id, hash));
   CREATE TABLE media_files (media_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
     paused INTEGER NOT NULL DEFAULT 0, error TEXT);`,
];

/** The database was not brought up to date. The file is as it was, and she is told. */
export class UpgradeError extends Error {
  constructor(
    readonly reason: "newer" | "failed",
    options?: ErrorOptions,
  ) {
    super(`upgrade_${reason}`, options);
  }
}

export function migrate(db: Sql, steps: readonly string[] = MIGRATIONS): void {
  const from = db.all<{ user_version: number }>("PRAGMA user_version")[0]!.user_version;
  if (from === steps.length) return;
  // Written by a newer app: an older one must not guess what is in it.
  if (from > steps.length) throw new UpgradeError("newer");
  try {
    transaction(db, () => {
      for (const step of steps.slice(from)) db.exec(step);
      db.exec(`PRAGMA user_version = ${steps.length}`);
    });
  } catch (err) {
    throw new UpgradeError("failed", { cause: err });
  }
}
