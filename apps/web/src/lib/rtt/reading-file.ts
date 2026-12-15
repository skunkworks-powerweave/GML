// The Storage key of a reading's PDF. The admin upload route mints it
// (admin/pdf-upload.ts storePdf: `<entity slug>/<uuid>.pdf`) and the entity's
// form accepts nothing else, so a reading can only ever name an object this
// product put there for it. The serving route and the viewer page check the
// same shape again, so a key written some other way (a CSV, SQL) is never
// streamed from the bucket.

export const READING_FILE_KEY = /^rtt-readings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/i;

export const isReadingFileKey = (key: unknown): key is string => typeof key === "string" && READING_FILE_KEY.test(key);
