// iOS copies an app's documents to iCloud. Her encrypted work could not be opened from there, because its key stays on
// this phone, and the learning material can be fetched again. Android's part: plugins/nothing-to-copy.js.
// The Swift part (modules/leave-out-of-backup) was written without a Mac: never compiled and never run.

import { requireOptionalNativeModule } from "expo";
import { Directory, Paths } from "expo-file-system";

const native = requireOptionalNativeModule<{ leaveOut(folder: string): void }>("LeaveOutOfBackup"); // null on Android

/** At every start: the databases (expo-sqlite's folder) and the files. */
export function leaveOutOfBackup(): void {
  if (!native) return;
  try {
    for (const name of ["SQLite", "media"]) {
      const folder = new Directory(Paths.document, name);
      folder.create({ intermediates: true, idempotent: true });
      native.leaveOut(folder.uri);
    }
  } catch {
    // The app must start either way. Copied would be: databases nobody can open, learning material, and photos that still wait to be sent.
  }
}
