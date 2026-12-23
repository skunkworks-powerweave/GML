// Downloaded videos and PDFs and the photos that are still to be sent, in a folder of the
// app's own for each person; a PDF that is only read, in the app's cache; and the
// system's picker for a photo or a PDF.

import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import type { Cache, Files } from "../core/downloads";
import { MAX_FILE_BYTES, type Held, type Picked } from "../core/uploads";

export const mediaFolder = (userId: string) => new Directory(Paths.document, "media", userId);
export const uriOf = (userId: string, name: string) => new File(mediaFolder(userId), name).uri;

const reading = () => new Directory(Paths.cache, "reading");

/** A PDF that may not be kept: here while its screen is open, and gone with it. */
export const readCache: Cache = {
  write(name, bytes) {
    const folder = reading();
    folder.create({ intermediates: true, idempotent: true });
    const f = new File(folder, name);
    if (f.exists) f.delete();
    f.create();
    f.write(bytes);
    return f.uri;
  },
  clear() {
    const folder = reading();
    if (folder.exists) folder.delete();
  },
};
// And at the next start, when the app was ended with the screen open.
try {
  readCache.clear();
} catch {
  // The system empties its cache itself; the app must start either way.
}

export function filesOf(userId: string): Files {
  const folder = mediaFolder(userId);
  const file = (name: string) => new File(folder, name);
  return {
    free: () => Paths.availableDiskSpace,
    size: (name) => {
      const f = file(name);
      return f.exists ? f.size : 0;
    },
    append(name, bytes) {
      folder.create({ intermediates: true, idempotent: true });
      const f = file(name);
      if (!f.exists) f.create();
      f.writeSync(bytes, { append: true });
    },
    sha256: async (name) => (await file(name).digest("SHA-256")).toLowerCase(),
    rename(from, to) {
      const target = file(to);
      if (target.exists) target.delete();
      file(from).rename(to);
    },
    remove(name) {
      const f = file(name);
      if (f.exists) f.delete();
    },
  };
}

export function heldOf(userId: string): Held {
  const folder = mediaFolder(userId);
  const file = (name: string) => new File(folder, name);
  return {
    write(name, bytes) {
      folder.create({ intermediates: true, idempotent: true });
      const f = file(name);
      if (f.exists) f.delete();
      f.create();
      f.write(bytes);
    },
    read: (name) => file(name).bytes(),
    names: () => (folder.exists ? folder.list().map((f) => f.name) : []),
    remove(name) {
      const f = file(name);
      if (f.exists) f.delete();
    },
  };
}

/** A photo or a PDF from the system's picker, which shows the gallery too. null: she chose nothing. */
export async function pickEvidence(): Promise<Picked | "too_large" | null> {
  const r = await File.pickFileAsync({ mimeTypes: ["image/jpeg", "image/png", "application/pdf"] });
  if (r.canceled) return null;
  try {
    // A photo can shrink when its notes are taken out; a file far over the limit is not read into memory at all.
    if (r.result.size > 4 * MAX_FILE_BYTES) return "too_large";
    return { name: r.result.name, bytes: await r.result.bytes() };
  } finally {
    // iOS hands over a copy of its own in this app's temporary folder, with the place in it. Android gives the file itself: never deleted.
    const app = Paths.document.parentDirectory.name;
    if (Platform.OS === "ios" && r.result.uri.includes(`/${app}/tmp/`) && r.result.exists) r.result.delete();
  }
}
