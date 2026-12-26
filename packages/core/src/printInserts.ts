/**
 * Inserts: things only the print has, placed between Blocks: a page break, a
 * blank page, an image. They live in the edition of the Prayer layout
 * (`{id}.layout.json`), never in the Prayer JSON (content ≠ design).
 *
 * An insert sits after a Block (`after`: its id) or before the first one
 * (`after: null`); several after the same Block keep their list order. There
 * is no free placement: an image is a block in the text flow, or a page of its
 * own. Images are kept in the file as data URLs, so a layout moves alone.
 */
import type { PrintPropDef, PrintProblem } from "./printProps.js";
import { coercePrintValue, resolvePrintSection } from "./printProps.js";

export type PrintInsertType = "pageBreak" | "blankPage" | "image";

export type InsertSettings = {
  /** Page break: on the next page, or the next right-hand page. */
  to: "next" | "right";
  /** Image: in the text flow, centred on a page of its own, or filling a page to the bleed. */
  placement: "flow" | "page" | "bleed";
  /** Image width in % of the space it takes (text area, or one column). */
  width: number;
  /** Two columns: across both, or in one of them. */
  column: "all" | "first" | "second";
  align: "start" | "center" | "end";
  spaceBefore: number;
  spaceAfter: number;
  keepWithNext: boolean;
};

export type PrintInsert = Partial<InsertSettings> & {
  id: string;
  type: PrintInsertType;
  /** The Block it follows; null = before the first Block. */
  after: string | null;
  /** Image: `data:<mime>;base64,…`. */
  data?: string;
  /** Image: the file name it came from (shown in the pane). */
  name?: string;
};

type InsertPropDef = PrintPropDef<InsertSettings, PrintInsertType> & {
  /** Insert types that have this setting. */
  types: readonly PrintInsertType[];
};

const flow = (v: InsertSettings) => v.placement === "flow";

export const INSERT_PROPS: readonly InsertPropDef[] = [
  {
    key: "to",
    label: "Start on",
    group: "Page",
    type: "enum",
    options: [
      { value: "next", label: "Next page" },
      { value: "right", label: "Next right-hand page" },
    ],
    types: ["pageBreak"],
    fallback: () => "next",
  },
  {
    key: "placement",
    label: "Placement",
    group: "Image",
    type: "enum",
    options: [
      { value: "flow", label: "In the text" },
      { value: "page", label: "Own page" },
      { value: "bleed", label: "Full page to the edge" },
    ],
    types: ["image"],
    fallback: () => "flow",
  },
  {
    key: "width",
    label: "Width",
    group: "Image",
    type: "number",
    unit: "%",
    min: 10,
    max: 100,
    step: 5,
    types: ["image"],
    fallback: () => 100,
    when: (v) => v.placement !== "bleed",
  },
  {
    key: "column",
    label: "Columns",
    group: "Image",
    type: "enum",
    options: [
      { value: "all", label: "Across both" },
      { value: "first", label: "First column" },
      { value: "second", label: "Second column" },
    ],
    types: ["image"],
    fallback: () => "all",
    when: flow,
  },
  {
    key: "align",
    label: "Alignment",
    group: "Image",
    type: "enum",
    options: [
      // Start and end: in a right-to-left Prayer they are the other sides.
      { value: "start", label: "Start" },
      { value: "center", label: "Center" },
      { value: "end", label: "End" },
    ],
    types: ["image"],
    fallback: () => "center",
    when: (v) => v.placement === "flow" && v.width < 100,
  },
  {
    key: "spaceBefore",
    label: "Space before",
    group: "Spacing",
    type: "number",
    unit: "pt",
    min: 0,
    max: 72,
    step: 1,
    types: ["image"],
    fallback: () => 6,
    when: flow,
  },
  {
    key: "spaceAfter",
    label: "Space after",
    group: "Spacing",
    type: "number",
    unit: "pt",
    min: 0,
    max: 72,
    step: 1,
    types: ["image"],
    fallback: () => 6,
    when: flow,
  },
  {
    key: "keepWithNext",
    label: "Keep with next",
    group: "Spacing",
    type: "bool",
    types: ["image"],
    fallback: () => false,
    when: flow,
  },
];

export const INSERT_LABELS: Record<PrintInsertType, string> = {
  pageBreak: "Page break",
  blankPage: "Blank page",
  image: "Image",
};

export function insertPropsFor(type: PrintInsertType): InsertPropDef[] {
  return INSERT_PROPS.filter((d) => d.types.includes(type));
}

export function resolveInsert(insert: PrintInsert): InsertSettings {
  return resolvePrintSection(INSERT_PROPS, insert, insert.type);
}

// ── Images ──────────────────────────────────────────────────────────────

/** Image types Typst sets, by MIME type, with the file extension it needs. */
export const INSERT_IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
};

/** Largest image the app takes (bytes). Larger ones make the layout file slow. */
export const MAX_INSERT_IMAGE_BYTES = 25 * 1024 * 1024;
/** Images print sharp from this effective resolution. */
export const MIN_PRINT_DPI = 300;

const DATA_URL = /^data:([a-z]+\/[a-z0-9.+-]+);base64,/;

/** MIME type of a data URL the print can use, else null. */
export function insertImageMime(data: string): string | null {
  const mime = DATA_URL.exec(data)?.[1];
  return mime && mime in INSERT_IMAGE_TYPES ? mime : null;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_INDEX[B64.charCodeAt(i)] = i;

/** Bytes of base64 text (stops at the first character that is not base64). */
export function decodeBase64(text: string, maxBytes = Infinity): Uint8Array {
  const out = new Uint8Array(Math.min(Math.floor((text.length * 3) / 4), maxBytes));
  let n = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < text.length && n < out.length; i++) {
    const code = text.charCodeAt(i);
    const v = code < 128 ? B64_INDEX[code]! : -1;
    if (v < 0) break;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? "=" : B64[c & 63]!;
  }
  return out;
}

/** The bytes of a data URL. */
export function decodeDataUrl(data: string): Uint8Array {
  const comma = data.indexOf(",");
  return decodeBase64(comma < 0 ? "" : data.slice(comma + 1));
}

/** MIME type of image bytes by their signature (null: not an image the print takes). */
export function sniffImageMime(bytes: Uint8Array): string | null {
  const at = (i: number, ...sig: number[]) => sig.every((v, j) => bytes[i + j] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  const head = String.fromCharCode(...bytes.subarray(bytes[0] === 0xef ? 3 : 0, 1024)).trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

/** Pixel size of a PNG, JPEG, GIF or WebP (null: vector or unknown). */
export function imagePixelSize(bytes: Uint8Array): { width: number; height: number } | null {
  const u16be = (i: number) => (bytes[i]! << 8) | bytes[i + 1]!;
  const u16le = (i: number) => bytes[i]! | (bytes[i + 1]! << 8);
  const u32be = (i: number) => ((bytes[i]! << 24) >>> 0) + (bytes[i + 1]! << 16) + (bytes[i + 2]! << 8) + bytes[i + 3]!;
  const mime = sniffImageMime(bytes);
  if (mime === "image/png" && bytes.length >= 24) return { width: u32be(16), height: u32be(20) };
  if (mime === "image/gif" && bytes.length >= 10) return { width: u16le(6), height: u16le(8) };
  if (mime === "image/webp" && bytes.length >= 30) {
    const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
    if (chunk === "VP8 ") return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === "VP8L") {
      const b = bytes.subarray(21, 25);
      return { width: 1 + (((b[1]! & 0x3f) << 8) | b[0]!), height: 1 + (((b[3]! & 0xf) << 10) | (b[2]! << 2) | ((b[1]! & 0xc0) >> 6)) };
    }
    if (chunk === "VP8X") {
      return { width: 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)), height: 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) };
    }
    return null;
  }
  if (mime === "image/jpeg") {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1]!;
      // Start of frame (not DHT, JPG, DAC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: u16be(i + 7), height: u16be(i + 5) };
      }
      i += 2 + u16be(i + 2);
    }
  }
  return null;
}

/** Bytes to read from the start of an image to find its size (JPEG headers can be long). */
const HEADER_BYTES = 256 * 1024;

/** Pixel size of a data URL's image, from its first bytes only. */
export function dataUrlPixelSize(data: string): { width: number; height: number } | null {
  const comma = data.indexOf(",");
  if (comma < 0) return null;
  return imagePixelSize(decodeBase64(data.slice(comma + 1, comma + 1 + Math.ceil(HEADER_BYTES / 3) * 4)));
}

/** An SVG or PDF: it has no pixels, and prints sharp at any size. */
export function isVectorImage(data: string): boolean {
  const mime = insertImageMime(data);
  return mime === "image/svg+xml" || mime === "application/pdf";
}

/** Rough size in bytes of a data URL's image. */
export function dataUrlBytes(data: string): number {
  const comma = data.indexOf(",");
  return Math.floor(((data.length - comma - 1) * 3) / 4);
}

/** Two 32-bit FNV-1a hashes of a string, as 16 hex digits. */
function hashText(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

const pathCache = new Map<string, string>();

/**
 * The engine's file path for an image (`img/<hash>.<ext>`): the same image
 * has the same path, so the engine keeps what it has already read.
 */
export function insertImagePath(data: string): string | null {
  const known = pathCache.get(data);
  if (known) return known;
  const mime = insertImageMime(data);
  if (!mime) return null;
  const path = `img/${hashText(data)}.${INSERT_IMAGE_TYPES[mime]}`;
  if (pathCache.size > 64) pathCache.clear();
  pathCache.set(data, path);
  return path;
}

// ── Sanitize ────────────────────────────────────────────────────────────

const INSERT_ID = /^[A-Za-z0-9_-]{1,40}$/;
const TYPES = new Set<PrintInsertType>(["pageBreak", "blankPage", "image"]);
/** Base64 of the largest image, with room for the header. */
const MAX_DATA_LENGTH = Math.ceil(MAX_INSERT_IMAGE_BYTES / 3) * 4 + 100;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for image data a layout may hold: a data URL of a known type, not too large. */
export function isPrintImageData(data: unknown): data is string {
  return typeof data === "string" && data.length <= MAX_DATA_LENGTH && insertImageMime(data) !== null;
}

/** The inserts of a layout file that the app can use; the rest go to `problems`. */
export function sanitizeInserts(raw: unknown, path: string, problems: PrintProblem[]): PrintInsert[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    problems.push({ path, message: "Expected a list" });
    return [];
  }
  const out: PrintInsert[] = [];
  const ids = new Set<string>();
  raw.forEach((entry, i) => {
    const at = `${path}.${i}`;
    if (
      !isObject(entry) ||
      typeof entry.id !== "string" ||
      !INSERT_ID.test(entry.id) ||
      ids.has(entry.id) ||
      !TYPES.has(entry.type as PrintInsertType) ||
      !(entry.after === null || (typeof entry.after === "string" && entry.after !== ""))
    ) {
      problems.push({ path: at, message: "Not an insert" });
      return;
    }
    const type = entry.type as PrintInsertType;
    const insert: PrintInsert = { id: entry.id, type, after: entry.after as string | null };
    if (type === "image") {
      const data = entry.data;
      if (!isPrintImageData(data)) {
        problems.push({ path: at, message: "Image data missing or not a PNG, JPEG, GIF, WebP, SVG or PDF" });
        return;
      }
      insert.data = data;
      if (typeof entry.name === "string" && entry.name.trim()) insert.name = entry.name.trim().slice(0, 120);
    }
    for (const def of insertPropsFor(type)) {
      const value = entry[def.key];
      if (value === undefined) continue;
      const coerced = coercePrintValue(def, value);
      if (coerced === undefined) problems.push({ path: `${at}.${def.key}`, message: `Not a valid ${def.label.toLowerCase()}` });
      else (insert as Record<string, unknown>)[def.key] = coerced;
    }
    ids.add(insert.id);
    out.push(insert);
  });
  return out;
}

// ── Placing ─────────────────────────────────────────────────────────────

export type PlacedInserts = {
  /** Inserts by the Block they follow (`null`: before the first), in order. */
  after: Map<string | null, PrintInsert[]>;
  /** Inserts whose Block is gone: set at the end, and named in the pane. */
  orphans: PrintInsert[];
};

export function placeInserts(inserts: readonly PrintInsert[] | undefined, blockIds: readonly string[]): PlacedInserts {
  const known = new Set(blockIds);
  const after = new Map<string | null, PrintInsert[]>();
  const orphans: PrintInsert[] = [];
  for (const insert of inserts ?? []) {
    if (insert.after !== null && !known.has(insert.after)) {
      orphans.push(insert);
      continue;
    }
    const list = after.get(insert.after) ?? [];
    list.push(insert);
    after.set(insert.after, list);
  }
  return { after, orphans };
}

/** Inserts in reading order: before the first Block, after each Block, then orphans. */
export function insertsInOrder(inserts: readonly PrintInsert[] | undefined, blockIds: readonly string[]): PrintInsert[] {
  const { after, orphans } = placeInserts(inserts, blockIds);
  return [null, ...blockIds].flatMap((id) => after.get(id) ?? []).concat(orphans);
}

// ── Edits ───────────────────────────────────────────────────────────────

/** A free insert id (`i1`, `i2`, …). */
export function newInsertId(inserts: readonly PrintInsert[] | undefined): string {
  const used = new Set((inserts ?? []).map((i) => i.id));
  let n = used.size + 1;
  while (used.has(`i${n}`)) n++;
  return `i${n}`;
}

/** `inserts` with `insert` added as the last one after its Block. */
export function addInsert(inserts: readonly PrintInsert[] | undefined, insert: PrintInsert): PrintInsert[] {
  const list = [...(inserts ?? [])];
  let at = list.length;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]!.after === insert.after) {
      at = i + 1;
      break;
    }
  }
  list.splice(at, 0, insert);
  return list;
}

export function updateInsert(
  inserts: readonly PrintInsert[] | undefined,
  id: string,
  change: (insert: PrintInsert) => PrintInsert,
): PrintInsert[] {
  return (inserts ?? []).map((i) => (i.id === id ? change(i) : i));
}

/** One setting of an insert set, or with `undefined` back to its default. */
export function setInsertValue(insert: PrintInsert, key: keyof InsertSettings, value: unknown): PrintInsert {
  const next = { ...insert } as Record<string, unknown>;
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next as PrintInsert;
}

export function removeInsert(inserts: readonly PrintInsert[] | undefined, id: string): PrintInsert[] {
  return (inserts ?? []).filter((i) => i.id !== id);
}

/**
 * The insert one step up or down in reading order: past the other inserts at
 * the same place first, then past one Block. Orphans move to the last Block.
 */
export function moveInsert(
  inserts: readonly PrintInsert[] | undefined,
  id: string,
  direction: -1 | 1,
  blockIds: readonly string[],
): PrintInsert[] {
  const list = [...(inserts ?? [])];
  const index = list.findIndex((i) => i.id === id);
  const insert = list[index];
  if (!insert) return list;
  const slots: (string | null)[] = [null, ...blockIds];
  const slot = slots.indexOf(insert.after);
  if (slot < 0) {
    list.splice(index, 1);
    return addInsert(list, { ...insert, after: blockIds[blockIds.length - 1] ?? null });
  }
  const peers = list.map((x, i) => [x, i] as const).filter(([x]) => x.after === insert.after);
  const pos = peers.findIndex(([x]) => x.id === id);
  const neighbour = peers[pos + direction];
  if (neighbour) {
    list[index] = neighbour[0];
    list[neighbour[1]] = insert;
    return list;
  }
  const target = slots[slot + direction];
  if (target === undefined) return list;
  list.splice(index, 1);
  const moved = { ...insert, after: target };
  if (direction === 1) {
    // First at the next place.
    const first = list.findIndex((x) => x.after === target);
    list.splice(first < 0 ? list.length : first, 0, moved);
    return first < 0 ? addInsert(list.slice(0, -1), moved) : list;
  }
  return addInsert(list, moved);
}
