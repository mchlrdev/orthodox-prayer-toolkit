/** What a file is by its first bytes, whatever its ending says. */
export type Sniffed = "pdf" | "docx" | "image" | "binary" | "text";

export function sniff(bytes: Uint8Array): Sniffed {
  const starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf"; // %PDF
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "docx"; // a zip: Word, or nothing the reader takes
  if (starts(0x89, 0x50, 0x4e, 0x47) || starts(0xff, 0xd8, 0xff) || starts(0x47, 0x49, 0x46, 0x38)) return "image";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return "image"; // RIFF … WEBP
  // UTF-16 text is full of zero bytes, and says so first.
  if (starts(0xff, 0xfe) || starts(0xfe, 0xff)) return "text";
  return bytes.subarray(0, 4096).includes(0) ? "binary" : "text";
}
