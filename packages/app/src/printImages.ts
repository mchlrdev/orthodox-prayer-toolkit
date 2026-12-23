import { MAX_INSERT_IMAGE_BYTES, sniffImageMime } from "@orthodox-prayer-toolkit/core";

/** File types offered when picking an image for the print. */
export const PRINT_IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,application/pdf,.svg,.pdf";

/**
 * A picked file as a data URL for an image insert, or why it cannot be one.
 * The type comes from the file's content, not its name.
 */
export async function readPrintImage(file: File): Promise<{ data: string; name: string } | { error: string }> {
  if (file.size > MAX_INSERT_IMAGE_BYTES) {
    return { error: `${file.name} is larger than ${MAX_INSERT_IMAGE_BYTES / 1024 / 1024} MB. Make it smaller first.` };
  }
  const mime = sniffImageMime(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  if (!mime) return { error: `${file.name} is not an image the print can use (PNG, JPEG, GIF, WebP, SVG or PDF).` };
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
  return { data: `data:${mime};base64,${url.slice(url.indexOf(",") + 1)}`, name: file.name };
}
