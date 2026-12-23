// The phone's databases: one for each person, encrypted with a key that is only
// in the secure store (expo-sqlite built with SQLCipher, app.json).

import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import type { Local } from "../core/account";
import { mediaFolder } from "./files";

const nameOf = (userId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("bad_user");
  return `user-${userId}.db`;
};

export const local: Local = {
  newKey: () => Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, "0")).join(""),

  open(userId, key) {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("bad_key");
    const db = SQLite.openDatabaseSync(nameOf(userId), { useNewConnection: true });
    try {
      db.execSync(`PRAGMA key = "x'${key}'"`);
      // Without SQLCipher the key is ignored and everything would be written in the clear.
      if (!db.getFirstSync("PRAGMA cipher_version")) throw new Error("no_cipher");
      db.getFirstSync("SELECT count(*) FROM sqlite_master"); // a wrong key fails here
      db.execSync("PRAGMA journal_mode = WAL");
    } catch (err) {
      db.closeSync();
      throw err;
    }
    return {
      exec: (sql) => db.execSync(sql),
      run: (sql, ...params) => void db.runSync(sql, params),
      all: <T>(sql: string, ...params: (string | number | null)[]) => db.getAllSync<T>(sql, params),
      close: () => db.closeSync(),
    };
  },

  exists: (userId) => new File(Paths.document, "SQLite", nameOf(userId)).exists, // expo-sqlite's own folder

  destroy(userId) {
    try {
      SQLite.deleteDatabaseSync(nameOf(userId));
    } catch {
      // Not there. Its key is removed in any case, and without it the file cannot be read.
    }
    const media = mediaFolder(userId);
    if (media.exists) media.delete();
  },
};
