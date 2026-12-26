import {
  sanitizeStyles,
  stylesFileObject,
  validateStyles,
  validateTemplates,
  type KindTemplate,
  type StyleMap,
  type ValidationError,
} from "@orthodox-prayer-toolkit/core";
import { plainProblem } from "../plainProblem";
import type { PrayerToolkitApi } from "../host";
import type { LibraryCatalog } from "../catalog";
import { parseLibraryStyles, parseLibraryTemplates } from "../catalog/scan";
import { sameContent } from "./same";

/**
 * Library files that are not prayers but change how the library reads: an
 * external change to one of them rescans the library.
 */
export function isLibraryMetaPath(path: string): boolean {
  return path === "manifest.json" || path === STYLES_PATH || path === TEMPLATES_PATH;
}

export const STYLES_PATH = ".orthodox-prayer-toolkit/styles.json";
export const TEMPLATES_PATH = ".orthodox-prayer-toolkit/templates.json";

export const STYLES_CHANGED_MESSAGE = "The kind styles file was changed outside the app. Try again.";
export const TEMPLATES_CHANGED_MESSAGE = "The templates file was changed outside the app. Try again.";

/** `catalog` on a refusal: the file was read anew, the next press is over it. */
export type StylesWrite =
  | { ok: true; catalog: LibraryCatalog }
  | { ok: false; errors: ValidationError[]; catalog?: LibraryCatalog };

/**
 * `styles.json` exists but is not a JSON object (invalid JSON, an array, …):
 * the app must not overwrite it, and the library migration must wait (its
 * legacy speaker tokens cannot be read).
 */
export function stylesFileUnreadable(catalog: LibraryCatalog): boolean {
  const raw = catalog.libraryStylesRaw;
  if (raw === undefined) return false;
  return raw === null || typeof raw !== "object" || Array.isArray(raw);
}

export const STYLES_UNREADABLE_MESSAGE =
  "The kind styles file is damaged. Fix it first.";

const STYLES_UNREADABLE: ValidationError = {
  path: "/",
  message: STYLES_UNREADABLE_MESSAGE,
};

/**
 * Why a rewrite of the styles (and, `withTemplates`, the templates) would be
 * refused because the file changed since it was read, with the file read anew;
 * or null. A rename asks before it writes the first Prayer.
 */
export async function changedLibraryFile(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  withTemplates: boolean,
): Promise<{ message: string; catalog: LibraryCatalog } | null> {
  const styles = parseLibraryStyles(await api.readLibraryStyles(catalog.root));
  if (!sameContent(styles.libraryStylesRaw, catalog.libraryStylesRaw)) {
    return { message: STYLES_CHANGED_MESSAGE, catalog: { ...catalog, ...styles } };
  }
  if (!withTemplates) return null;
  const templates = parseLibraryTemplates(await api.readLibraryTemplates(catalog.root));
  if (sameContent(templates.templatesRaw, catalog.templatesRaw)) return null;
  return { message: TEMPLATES_CHANGED_MESSAGE, catalog: { ...catalog, ...templates } };
}

/**
 * Validate the edited style map and write `styles.json`. Every app write goes
 * through here: Core `stylesFileObject` merges the edit back over the raw
 * file, so legacy tokens and entries / fields the app cannot read are never
 * lost. `raw` defaults to the catalog's raw file (pass a renamed one for
 * renames); `remove` drops kinds on purpose. Refuses while the file on disk
 * is not JSON (rewriting would lose it), and writes only over what was read.
 */
export async function writeLibraryStylesFile(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  styles: StyleMap,
  options: { raw?: unknown; remove?: string[] } = {},
): Promise<StylesWrite> {
  if (stylesFileUnreadable(catalog)) return { ok: false, errors: [STYLES_UNREADABLE] };
  const checked = validateStyles(styles);
  if (!checked.ok) return { ok: false, errors: checked.errors };
  const raw = "raw" in options ? options.raw : catalog.libraryStylesRaw;
  const fileObject = stylesFileObject(checked.styles, raw, { remove: options.remove });
  const disk = await api.readLibraryStyles(catalog.root);
  const now = parseLibraryStyles(disk);
  if (
    !sameContent(now.libraryStylesRaw, catalog.libraryStylesRaw) ||
    !(await api.replaceText(catalog.root, STYLES_PATH, disk, `${JSON.stringify(fileObject, null, 2)}\n`))
  ) {
    return { ok: false, errors: [{ path: "/", message: STYLES_CHANGED_MESSAGE }], catalog: { ...catalog, ...now } };
  }
  const reread = sanitizeStyles(fileObject);
  return {
    ok: true,
    catalog: {
      ...catalog,
      libraryStyles: reread.styles,
      styleErrors: reread.errors,
      libraryStylesRaw: fileObject,
    },
  };
}

export function templatesFileText(templates: readonly KindTemplate[]): string {
  return `${JSON.stringify({ templates }, null, 2)}\n`;
}

export type TemplatesWrite =
  | { ok: true; catalog: LibraryCatalog }
  | { ok: false; message: string; catalog?: LibraryCatalog };

/**
 * Validate and write `templates.json`. Refuses while the file on disk has
 * problems (rewriting would drop the entries the app could not read), and
 * writes only over what was read.
 */
export async function writeLibraryTemplatesFile(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  templates: readonly KindTemplate[],
): Promise<TemplatesWrite> {
  if (catalog.templateErrors.length > 0) {
    return {
      ok: false,
      message: "The templates file has problems. Fix it first.",
    };
  }
  const fileObject = { templates };
  const checked = validateTemplates(fileObject);
  if (!checked.ok) {
    return {
      ok: false,
      message: checked.errors.map((e) => plainProblem(e)).join(" "),
    };
  }
  const disk = await api.readLibraryTemplates(catalog.root);
  const now = parseLibraryTemplates(disk);
  if (
    !sameContent(now.templatesRaw, catalog.templatesRaw) ||
    !(await api.replaceText(catalog.root, TEMPLATES_PATH, disk, templatesFileText(checked.templates)))
  ) {
    return { ok: false, message: TEMPLATES_CHANGED_MESSAGE, catalog: { ...catalog, ...now } };
  }
  return {
    ok: true,
    catalog: {
      ...catalog,
      templates: checked.templates,
      templateErrors: [],
      templatesRaw: { templates: checked.templates },
    },
  };
}
