// Downloaded videos, in a folder of the app's own for each person.

import { Directory, File, Paths } from "expo-file-system";
import type { Files } from "../core/downloads";

export const mediaFolder = (userId: string) => new Directory(Paths.document, "media", userId);
export const uriOf = (userId: string, name: string) => new File(mediaFolder(userId), name).uri;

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
