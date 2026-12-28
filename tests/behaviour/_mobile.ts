// What the phone app's rules need from a phone, for the tests: its database
// (node:sqlite instead of the encrypted one), its secure store and its folders.
// The rules themselves are the app's own (apps/mobile/src/core).

import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Local, Secrets } from "../../apps/mobile/src/core/account.ts";
import type { Moment } from "../../apps/mobile/src/core/offline.ts";
import type { Sql } from "../../apps/mobile/src/core/sql.ts";

export function sqlite(path = ":memory:"): Sql & { close(): void } {
  const db = new DatabaseSync(path);
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, ...params) => void db.prepare(sql).run(...params),
    all: <T>(sql: string, ...params: (string | number | null)[]) => db.prepare(sql).all(...params) as T[],
    close: () => db.close(),
  };
}

/**
 * The secure store and the databases of one phone. A database survives being
 * closed, as a file does; `destroy` is what removes it.
 */
export function fakePhone() {
  const secrets = new Map<string, string>();
  const databases = new Map<string, { key: string; db: ReturnType<typeof sqlite>; open: boolean }>();
  const store: Secrets = { get: (k) => secrets.get(k) ?? null, set: (k, v) => void secrets.set(k, v), delete: (k) => void secrets.delete(k) };
  const local: Local = {
    newKey: () => randomUUID(),
    open(userId, key) {
      let d = databases.get(userId);
      if (!d) databases.set(userId, (d = { key, db: sqlite(), open: false }));
      if (d.key !== key) throw new Error("file is not a database"); // as SQLCipher says to a wrong key
      const held = d;
      held.open = true;
      const usable = () => {
        if (!held.open) throw new Error("database is closed");
        return held.db;
      };
      return {
        exec: (sql) => usable().exec(sql),
        run: (sql, ...params) => usable().run(sql, ...params),
        all: (sql, ...params) => usable().all(sql, ...params),
        close: () => void (held.open = false),
      };
    },
    exists: (userId) => databases.has(userId),
    destroy: (userId) => void databases.delete(userId),
  };
  return { secrets, databases, store, local };
}

export const clockNow = (): Moment => ({ wall: Date.now(), mono: performance.now(), run: "test" });
