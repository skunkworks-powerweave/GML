// What happens to a photo before it leaves the browser (spec 174; plan E6).

/** The largest file the server takes (lib/documents.ts). */
export const MAX_FILE_BYTES = 9 * 1024 * 1024;
/** The longest side of a photo sent: some phones draw nothing on a larger canvas. */
const MAX_SIDE = 4096;

/** A photo drawn again, so that what the camera wrote into it (where it was taken) stays behind. A PDF goes as it is. */
export async function withoutLocation(file: File): Promise<Blob> {
  if (file.type !== "image/jpeg" && file.type !== "image/png") return file;
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("toBlob"))), file.type, 0.9));
}
