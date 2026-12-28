// A photo or a PDF for her answers (plan F7, F9; api-contracts/app/files.ts). On
// the phone a photo is written again without what its camera said about it, most
// of all where it was taken, before a byte is kept. It stays in the account's own
// folder until the server has it.

import type { Spot, Store } from "./store";

export const MAX_FILE_BYTES = 9 * 1024 * 1024;
export const MAX_FILES = 10;

/** Her files that are still to be sent, in the account's folder (src/native/files.ts). */
export type Held = { write(name: string, bytes: Uint8Array): void; read(name: string): Promise<Uint8Array>; remove(name: string): void; names(): string[] };
export const heldName = (fileId: string) => `up-${fileId}`;

export type Prepared = { ok: true; bytes: Uint8Array; type: string } | { ok: false; error: "unsupported" | "truncated" | "too_large" };

const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Which way up the camera was held, 1 to 8, from an EXIF block; 0 when it does not say. */
function orientationOf(b: Uint8Array): number {
  if (!ascii(b, 0, "Exif\0\0")) return 0;
  const t = b.subarray(6);
  const little = ascii(t, 0, "II");
  const u16 = (o: number) => (little ? t[o]! | (t[o + 1]! << 8) : (t[o]! << 8) | t[o + 1]!);
  const u32 = (o: number) => (little ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2));
  const first = u32(4);
  for (let i = 0; i < u16(first); i++) if (u16(first + 2 + 12 * i) === 0x0112) return u16(first + 10 + 12 * i);
  return 0;
}

/** An EXIF block that says only which way up: without it a photo would lie on its side. */
const turned = (o: number) =>
  new Uint8Array([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

/**
 * The picture of a JPEG and nothing else its camera wrote: no EXIF (with the place), XMP, IPTC, comment or vendor note,
 * and nothing after the picture, where a phone puts a second picture or a film. null: it is not whole.
 */
function cleanJpeg(b: Uint8Array): Uint8Array | null {
  const kept: Uint8Array[] = [];
  let orientation = 0;
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      return join([b.subarray(0, 2), ...(orientation > 1 && orientation <= 8 ? [turned(orientation)] : []), ...kept, b.subarray(at, at + 2)]);
    }
    const end = at + 2 + ((b[at + 2]! << 8) | b[at + 3]!);
    if (!(end >= at + 4 && end <= b.length)) return null;
    if (marker === 0xe1) orientation ||= orientationOf(b.subarray(at + 4, end));
    // JFIF, the colour profile and Adobe's colour flag belong to the picture; every other note is the camera's.
    const note = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef && marker !== 0xe0 && marker !== 0xee && !(marker === 0xe2 && ascii(b, at + 4, "ICC_PROFILE")));
    if (!note) kept.push(b.subarray(at, end));
    at = end;
    if (marker === 0xda) {
      // The picture's data runs to the next marker that is neither a stuffed byte nor a restart.
      while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && b[at + 1] !== 0xff && (b[at + 1]! < 0xd0 || b[at + 1]! > 0xd7))) at++;
      kept.push(b.subarray(end, at));
    }
  }
  return null;
}

/** A PNG without its EXIF, texts and time, and nothing after its end. */
function cleanPng(b: Uint8Array): Uint8Array | null {
  const kept = [b.subarray(0, 8)];
  for (let at = 8; at + 12 <= b.length; ) {
    const end = at + 12 + (((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0);
    if (end > b.length) return null;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (!["eXIf", "tEXt", "zTXt", "iTXt", "tIME"].includes(type)) kept.push(b.subarray(at, end));
    if (type === "IEND") return join(kept);
    at = end;
  }
  return null;
}

const pdfEnds = (b: Uint8Array) => String.fromCharCode(...b.subarray(Math.max(0, b.length - 1024))).includes("%%EOF");

/** What goes onto the phone, by the server's rules: PDF, JPEG or PNG by the bytes, whole, at most 9 MB. */
export function prepare(bytes: Uint8Array): Prepared {
  const type = ascii(bytes, 0, "%PDF-")
    ? "application/pdf"
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      ? "image/jpeg"
      : ascii(bytes, 0, "\x89PNG\r\n\x1a\n")
        ? "image/png"
        : null;
  if (!type) return { ok: false, error: "unsupported" };
  // shortcut: a photo over 9 MB is not made smaller (that needs an image library, expo-image-manipulator); add it if phones in the field take such photos.
  const made = type === "image/jpeg" ? cleanJpeg(bytes) : type === "image/png" ? cleanPng(bytes) : pdfEnds(bytes) ? bytes : null;
  if (!made) return { ok: false, error: "truncated" };
  return made.length > MAX_FILE_BYTES ? { ok: false, error: "too_large" } : { ok: true, bytes: made, type };
}

/** A multipart form, as the files route reads it. Built here so that the phone and the tests send the same bytes. */
export function multipart(boundary: string, fields: Record<string, string>, file: { name: string; type: string; bytes: Uint8Array }): Uint8Array {
  const text = new TextEncoder();
  const head = (name: string, more = "") => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"${more}\r\n`;
  const before = Object.entries(fields)
    .map(([name, value]) => `${head(name)}\r\n${value}\r\n`)
    .join("");
  const filename = file.name.replace(/[\u0000-\u001f"\\]/g, "_");
  return join([
    text.encode(`${before}${head("file", `; filename="${filename}"`)}Content-Type: ${file.type}\r\n\r\n`),
    file.bytes,
    text.encode(`\r\n--${boundary}--\r\n`),
  ]);
}

const ENDING: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };
/** The name she knows it by, or a plain one: a picker on a phone may give a number. */
const named = (name: string | null, type: string) => (name && /\.(jpe?g|png|pdf)$/i.test(name) ? name.slice(-200) : `${type === "application/pdf" ? "document" : "photo"}.${ENDING[type]}`);

export type Picked = { name: string | null; bytes: Uint8Array };
export type AttachError = Extract<Prepared, { ok: false }>["error"] | "too_many" | "storage";

/** Put a picked photo or PDF with her answers or a task: cleaned, kept in her folder, queued. It needs no network. */
export function attach(store: Store, held: Held, newId: () => string, p: Spot, picked: Picked): { ok: true; fileId: string } | { ok: false; error: AttachError } {
  const made = prepare(picked.bytes);
  if (!made.ok) return made;
  if (store.attached(p).length >= MAX_FILES) return { ok: false, error: "too_many" };
  const fileId = newId();
  try {
    held.write(heldName(fileId), made.bytes);
  } catch {
    held.remove(heldName(fileId)); // half of it may be there
    return { ok: false, error: "storage" };
  }
  if (!store.addFile(p, { fileId, name: named(picked.name, made.type), type: made.type, size: made.bytes.length })) {
    held.remove(heldName(fileId));
    return { ok: false, error: "storage" };
  }
  return { ok: true, fileId };
}

/** Take a file off her answers, also without a network. */
export function detach(store: Store, held: Held, p: Spot, fileId: string): void {
  if (store.removeFile(p, fileId)) held.remove(heldName(fileId));
}

/** She has seen a refused change and lets it go, with the bytes of a refused file. */
export function discard(store: Store, held: Held, changeId: string): void {
  const step = store.kept().find((r) => r.change.id === changeId)?.change;
  if (store.dismiss(changeId) && step?.kind === "file") held.remove(heldName(step.fileId));
}

/** When her account is opened: a file the queue does not name goes. The app was killed between writing the one and the other. */
export function sweep(store: Store, held: Held): void {
  const named = new Set([...store.waiting(), ...store.kept()].flatMap((r) => (r.change.kind === "file" ? [heldName(r.change.fileId)] : [])));
  for (const name of held.names()) if (name.startsWith(heldName("")) && !named.has(name)) held.remove(name);
}
