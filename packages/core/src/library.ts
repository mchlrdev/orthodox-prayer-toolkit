import type { IdCollision, LibraryManifest } from "./types.js";
import { isValidStylePrefixStem } from "./stylePrefix.js";

/**
 * The names of the app's own files: no Prayer takes one, and a file of one is
 * left out of the Prayers, in any folder and any case (macOS and Windows see one
 * file in `Manifest.json` and `manifest.json`).
 */
const OWN_FILE_NAMES = new Set(["manifest", "styles", "templates"]);

/** What every read and write says while the Library's folder is not there. */
export const LIBRARY_GONE_MESSAGE = "The Library folder is not there";

const SYSTEM_NAMES = new Set(["node_modules", "system volume information", "$recycle.bin"]);

/**
 * A file or folder name that is a system's or a tool's, never the Library's:
 * what starts with "." (but the toolkit's own folder) and the folders above.
 * Listings and watchers leave it out; toolkit-native's `left_out` is its twin.
 */
export function isSystemName(name: string): boolean {
  return (name.startsWith(".") && name !== ".orthodox-prayer-toolkit") || SYSTEM_NAMES.has(name.toLowerCase());
}

/**
 * True if a relative path points at a prayer JSON file
 * (excludes manifest.json and toolkit style files).
 */
export function isPrayerFilename(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  const parts = normalized.split("/");
  if (parts.some(isSystemName)) return false;
  const base = parts[parts.length - 1]!;
  if (!base.endsWith(".json")) return false;
  // `{id}.layout.json`: the Prayer's print layout (ids cannot hold a dot).
  if (base.toLowerCase().endsWith(".layout.json")) return false;
  if (OWN_FILE_NAMES.has(base.slice(0, -".json".length).toLowerCase())) return false;
  if (normalized.includes("/.orthodox-prayer-toolkit/")) return false;
  if (normalized.startsWith(".orthodox-prayer-toolkit/")) return false;
  return true;
}

/**
 * Expected filename for a prayer id (flat layout).
 */
export function prayerFilename(id: string): string {
  return `${id}.json`;
}

/**
 * Prayer id (= file name without `.json`): ASCII letters, digits, spaces,
 * `_` and `-`; starts and ends with a letter or digit; at most 120 characters.
 * Kept to ASCII so names survive every file system unchanged (macOS stores
 * accents decomposed). Same as the schema's `id` pattern.
 */
export const PRAYER_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9 _-]{0,118}[A-Za-z0-9])?$/;

/** Windows refuses these as file names, with or without an extension. */
const RESERVED_FILE_NAMES = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** Why `id` cannot be a prayer file name, or null when it can. */
export function prayerIdProblem(id: string): string | null {
  if (id === "") return "Required";
  if (!PRAYER_ID_PATTERN.test(id)) {
    return "Letters, digits, spaces, _ and - only; start and end with a letter or digit.";
  }
  if (RESERVED_FILE_NAMES.test(id)) return `“${id}” is reserved by Windows.`;
  if (OWN_FILE_NAMES.has(id.toLowerCase())) return `“${id}” is a name the app uses for its own files.`;
  return null;
}

export function isValidPrayerId(id: string): boolean {
  return prayerIdProblem(id) === null;
}

/**
 * Comparison key for prayer ids: macOS and Windows treat `Vater Unser.json`
 * and `vater unser.json` as one file, so ids are unique ignoring case.
 */
export function prayerIdKey(id: string): string {
  return id.toLowerCase();
}

/**
 * Prayer id suggested for a title: lowercase ASCII letters and digits joined
 * by "-" (accents dropped). Empty when the title has no such characters.
 */
export function prayerIdFromTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `id` when free, else the first free `id-2`, `id-3`, … (case ignored, see `prayerIdKey`). */
export function freePrayerId(id: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map(prayerIdKey));
  if (!used.has(prayerIdKey(id))) return id;
  for (let n = 2; ; n++) {
    const next = `${id}-${n}`;
    if (!used.has(prayerIdKey(next))) return next;
  }
}

/**
 * Detect duplicate ids (case ignored, see `prayerIdKey`).
 * `entries` maps relative path → prayer id (from file contents when parseable).
 */
export function findIdCollisions(
  entries: Array<{ path: string; id: string | null }>,
): IdCollision[] {
  const byId = new Map<string, { id: string; paths: string[] }>();
  const collisions: IdCollision[] = [];

  for (const entry of entries) {
    if (entry.id === null) continue;
    const key = prayerIdKey(entry.id);
    const list = byId.get(key) ?? { id: entry.id, paths: [] };
    list.paths.push(entry.path);
    byId.set(key, list);
  }

  for (const { id, paths } of byId.values()) {
    if (paths.length > 1) {
      collisions.push({ id, paths: [...paths].sort() });
    }
  }

  return collisions.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Filename `{id}.json` must match document `id`.
 */
export function filenameMatchesId(path: string, id: string): boolean {
  const base = path.replace(/\\/g, "/").split("/").pop() ?? path;
  return base === prayerFilename(id);
}

export function isLibraryManifest(data: unknown): data is LibraryManifest {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return false;
  }
  const obj = data as Record<string, unknown>;
  // A Prayer under the manifest's name: writing the manifest would lose it.
  if ("structure" in obj || "variants" in obj) return false;
  if (obj.description !== undefined && typeof obj.description !== "string") {
    return false;
  }
  if (obj.defaultVariant !== undefined) {
    const dv = obj.defaultVariant;
    if (typeof dv !== "object" || dv === null) return false;
    const d = dv as Record<string, unknown>;
    if (typeof d.lang !== "string" || typeof d.variant !== "string") {
      return false;
    }
  }
  if (obj.stylePrefixStem !== undefined) {
    if (typeof obj.stylePrefixStem !== "string") return false;
    if (!isValidStylePrefixStem(obj.stylePrefixStem)) return false;
  }
  return true;
}

/** Keep only known manifest fields (drops legacy name/version etc.). */
export function normalizeLibraryManifest(
  data: LibraryManifest,
): LibraryManifest {
  const manifest: LibraryManifest = {};
  if (data.description !== undefined) {
    manifest.description = data.description;
  }
  if (data.defaultVariant !== undefined) {
    manifest.defaultVariant = {
      lang: data.defaultVariant.lang,
      variant: data.defaultVariant.variant,
    };
  }
  if (
    data.stylePrefixStem !== undefined &&
    data.stylePrefixStem !== "" &&
    isValidStylePrefixStem(data.stylePrefixStem)
  ) {
    manifest.stylePrefixStem = data.stylePrefixStem;
  }
  return manifest;
}
