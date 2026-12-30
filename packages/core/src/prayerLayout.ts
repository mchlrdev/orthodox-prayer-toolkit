/**
 * Prayer layout: how one Prayer is set for print. It is kept in its own file
 * next to the Prayer (`{id}.layout.json`), never in the Prayer JSON
 * (content ≠ design), so a Prayer moves with its layout. The file holds one
 * or more editions (an A5 booklet, an A6 pocket book, …): each is complete
 * on its own, none inherits from another.
 *
 * Every value is optional; a missing value inherits: from the Kind style
 * (editor) where there is one, else the print default (see `printProps.ts`).
 */
import { isPlainObject } from "./plainObject.js";
import {
  KIND_PROPS,
  PAGE_FORMATS,
  PAGE_PROPS,
  PRINT_PSEUDO_KINDS,
  TEXT_PROPS,
  kindPropsFor,
  resolvePrintSection,
  sanitizePrintSection,
  type KindPrintSettings,
  type PageFormat,
  type PageSettings,
  type PrintProblem,
  type TextSettings,
} from "./printProps.js";
import { sanitizeInserts, type PrintInsert } from "./printInserts.js";
import { sanitizeCover, type PrintCover } from "./printCover.js";
import { FALLBACK_KIND_STYLE } from "./resolveStyles.js";
import type { StyleMap } from "./types.js";

export const LAYOUT_FORMAT_VERSION = 1;

/** A palette colour: process (CMYK) or a spot colour with its CMYK fallback. */
export type PrintColor = {
  name: string;
  /** C, M, Y, K in percent. */
  cmyk: [number, number, number, number];
  spot: boolean;
};

export type LanguagePrint = {
  /** Font family (installed or bundled); missing = the print default for the language. */
  font?: string;
  /** Size factor for this language (Syriac often needs more). */
  scale?: number;
};

export type KindPrint = Partial<KindPrintSettings> & {
  /** Font per language (`lang` of the Variant); missing = the language font. */
  fonts?: Record<string, string>;
};

/**
 * One Block set differently from its Kind. It holds only what differs; `on`
 * false keeps the values for later without printing them.
 */
export type BlockPrint = KindPrint & { on: boolean };

/** One edition's settings. */
export type PrayerLayout = {
  page?: Partial<PageSettings>;
  text?: Partial<TextSettings>;
  languages?: Record<string, LanguagePrint>;
  /** Palette by id. `base` (text) and `accent` (rubrics) always exist. */
  colors?: Record<string, PrintColor>;
  /** By Kind id, plus the pseudo Kinds `@title`, `@speaker`, `@note`. */
  kinds?: Record<string, KindPrint>;
  /** Single Blocks set differently from their Kind, by Block id. */
  blocks?: Record<string, BlockPrint>;
  /** Page breaks, blank pages and images between the Blocks (see `printInserts.ts`). */
  inserts?: PrintInsert[];
  /** Front, back and spine (see `printCover.ts`). */
  cover?: PrintCover;
};

export type LayoutEdition = PrayerLayout & {
  /** Stays when the edition is renamed. */
  id: string;
  name: string;
};

/** What `{id}.layout.json` holds. */
export type PrayerLayoutFile = {
  formatVersion: number;
  editions: LayoutEdition[];
};

export const EMPTY_LAYOUT: PrayerLayout = {};
/** The edition of a Prayer that has no layout file yet. */
export const DEFAULT_EDITION: LayoutEdition = { id: "main", name: "Main" };
export const EMPTY_LAYOUT_FILE: PrayerLayoutFile = { formatVersion: LAYOUT_FORMAT_VERSION, editions: [] };

/** Print fonts shipped with the engine, by language. */
export const DEFAULT_PRINT_FONTS: Record<string, string> = { cu: "Ponomar" };
export const DEFAULT_PRINT_FONT = "Source Serif 4";
export const LANGUAGE_SCALE_MIN = 0.5;
export const LANGUAGE_SCALE_MAX = 2;

export const DEFAULT_PRINT_COLORS: Record<"base" | "accent", PrintColor> = {
  base: { name: "Black", cmyk: [0, 0, 0, 100], spot: false },
  accent: { name: "Accent", cmyk: [0, 100, 100, 10], spot: false },
};

// ── Files ───────────────────────────────────────────────────────────────

const LAYOUT_SUFFIX = ".layout.json";

/** `sub/trisagion.json` → `sub/trisagion.layout.json`. */
export function layoutPathFor(prayerPath: string): string {
  return prayerPath.replace(/\.json$/i, "") + LAYOUT_SUFFIX;
}

export function isLayoutPath(path: string): boolean {
  return path.toLowerCase().endsWith(LAYOUT_SUFFIX);
}

// ── Sanitize ────────────────────────────────────────────────────────────

const COLOR_ID = /^[a-z][a-z0-9-]{0,39}$/;
const LANG_KEY = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/;
const FONT_NAME_MAX = 120;

function sanitizeFontName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim().slice(0, FONT_NAME_MAX);
  return name === "" ? undefined : name;
}

function sanitizeColor(raw: unknown): PrintColor | null {
  if (!isPlainObject(raw)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : "";
  const cmyk = raw.cmyk;
  if (
    name === "" ||
    !Array.isArray(cmyk) ||
    cmyk.length !== 4 ||
    !cmyk.every((v) => typeof v === "number" && Number.isFinite(v))
  ) {
    return null;
  }
  return {
    name,
    cmyk: cmyk.map((v: number) => Math.min(100, Math.max(0, Math.round(v * 10) / 10))) as PrintColor["cmyk"],
    spot: raw.spot === true,
  };
}

export type LayoutReadResult = {
  file: PrayerLayoutFile;
  problems: PrintProblem[];
  /** Written by a newer app: read as far as known, never rewritten. */
  newer: boolean;
};

const EDITION_ID = /^[a-z][a-z0-9-]{0,39}$/;
const EDITION_NAME_MAX = 60;

/** The readable part of a layout file's JSON; unknown or invalid values are reported, not kept. */
export function sanitizeLayoutFile(raw: unknown): LayoutReadResult {
  const problems: PrintProblem[] = [];
  if (!isPlainObject(raw)) {
    return { file: { ...EMPTY_LAYOUT_FILE }, problems: [{ path: "", message: "Not a layout object" }], newer: false };
  }
  const version = typeof raw.formatVersion === "number" ? raw.formatVersion : LAYOUT_FORMAT_VERSION;
  const editions: LayoutEdition[] = [];
  if (Array.isArray(raw.editions)) {
    raw.editions.forEach((entry, i) => {
      const path = `editions.${i}`;
      if (!isPlainObject(entry) || typeof entry.id !== "string" || !EDITION_ID.test(entry.id) || editions.some((e) => e.id === entry.id)) {
        problems.push({ path, message: "Not an edition" });
        return;
      }
      const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim().slice(0, EDITION_NAME_MAX) : entry.id;
      editions.push({ ...sanitizeLayout(entry, path, problems), id: entry.id, name });
    });
  } else if (raw.editions !== undefined) {
    problems.push({ path: "editions", message: "Expected a list" });
  }
  return { file: { formatVersion: LAYOUT_FORMAT_VERSION, editions }, problems, newer: version > LAYOUT_FORMAT_VERSION };
}

function sanitizeKindFonts(raw: unknown): Record<string, string> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const fonts: Record<string, string> = {};
  for (const [lang, name] of Object.entries(raw)) {
    const font = LANG_KEY.test(lang) ? sanitizeFontName(name) : undefined;
    if (font) fonts[lang] = font;
  }
  return Object.keys(fonts).length > 0 ? fonts : undefined;
}

/** The settings of one edition that the app can use; the rest go to `problems`. */
export function sanitizeLayout(raw: unknown, at = "", problems: PrintProblem[] = []): PrayerLayout {
  const layout: PrayerLayout = {};
  if (!isPlainObject(raw)) {
    problems.push({ path: at, message: "Not a layout object" });
    return layout;
  }
  const sub = (key: string) => (at ? `${at}.${key}` : key);

  const page = sanitizePrintSection(PAGE_PROPS, raw.page, sub("page"), problems);
  if (Object.keys(page).length > 0) layout.page = page;
  const text = sanitizePrintSection(TEXT_PROPS, raw.text, sub("text"), problems);
  if (Object.keys(text).length > 0) layout.text = text;

  if (isPlainObject(raw.languages)) {
    const languages: Record<string, LanguagePrint> = {};
    for (const [lang, entry] of Object.entries(raw.languages)) {
      if (!LANG_KEY.test(lang) || !isPlainObject(entry)) {
        problems.push({ path: sub(`languages.${lang}`), message: "Not a language entry" });
        continue;
      }
      const out: LanguagePrint = {};
      const font = sanitizeFontName(entry.font);
      if (font) out.font = font;
      if (typeof entry.scale === "number" && Number.isFinite(entry.scale)) {
        out.scale = Math.min(LANGUAGE_SCALE_MAX, Math.max(LANGUAGE_SCALE_MIN, Math.round(entry.scale * 100) / 100));
      }
      if (Object.keys(out).length > 0) languages[lang] = out;
    }
    if (Object.keys(languages).length > 0) layout.languages = languages;
  }

  if (isPlainObject(raw.colors)) {
    const colors: Record<string, PrintColor> = {};
    for (const [id, entry] of Object.entries(raw.colors)) {
      const color = COLOR_ID.test(id) && id !== "none" ? sanitizeColor(entry) : null;
      if (color) colors[id] = color;
      else problems.push({ path: sub(`colors.${id}`), message: "Not a color" });
    }
    if (Object.keys(colors).length > 0) layout.colors = colors;
  }

  if (isPlainObject(raw.kinds)) {
    const kinds: Record<string, KindPrint> = {};
    for (const [kind, entry] of Object.entries(raw.kinds)) {
      if (!isPlainObject(entry)) {
        problems.push({ path: sub(`kinds.${kind}`), message: "Expected an object" });
        continue;
      }
      const out: KindPrint = sanitizePrintSection(kindPropsFor(kind), entry, sub(`kinds.${kind}`), problems);
      const fonts = kind in PRINT_PSEUDO_KINDS && kind !== "@title" ? undefined : sanitizeKindFonts(entry.fonts);
      if (fonts) out.fonts = fonts;
      if (Object.keys(out).length > 0) kinds[kind] = out;
    }
    if (Object.keys(kinds).length > 0) layout.kinds = kinds;
  }

  if (isPlainObject(raw.blocks)) {
    const blocks: Record<string, BlockPrint> = {};
    for (const [id, entry] of Object.entries(raw.blocks)) {
      if (!isPlainObject(entry)) {
        problems.push({ path: sub(`blocks.${id}`), message: "Expected an object" });
        continue;
      }
      const { on, fonts, ...values } = entry;
      const out: BlockPrint = { ...sanitizePrintSection(KIND_PROPS, values, sub(`blocks.${id}`), problems), on: on === true };
      const named = sanitizeKindFonts(fonts);
      if (named) out.fonts = named;
      blocks[id] = out;
    }
    if (Object.keys(blocks).length > 0) layout.blocks = blocks;
  }

  const inserts = sanitizeInserts(raw.inserts, sub("inserts"), problems);
  if (inserts.length > 0) layout.inserts = inserts;
  const cover = sanitizeCover(raw.cover, sub("cover"), problems);
  if (cover) layout.cover = cover;

  return layout;
}

/** File text for a layout file (pretty JSON, trailing newline). */
export function layoutFileText(file: PrayerLayoutFile): string {
  return `${JSON.stringify({ formatVersion: LAYOUT_FORMAT_VERSION, editions: file.editions }, null, 2)}\n`;
}

const record = (v: unknown): Record<string, unknown> => (isPlainObject(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const nothing = (v: unknown) => v === undefined || (Array.isArray(v) ? v.length : Object.keys(record(v)).length) === 0;

/** `edited` with what `raw` holds beyond `known`, the part of it this version can read. */
function keepUnread(raw: unknown, known: unknown, edited: unknown): unknown {
  if (Array.isArray(raw)) {
    // Editions and inserts, matched by id; one removed here goes whole.
    const byId = (items: unknown, id: unknown) => list(items).find((x) => record(x).id === id);
    const kept = list(edited).map((x) => keepUnread(byId(raw, record(x).id), byId(known, record(x).id), x));
    const unread = raw.filter((x) => !byId(known, record(x).id) && !byId(edited, record(x).id));
    return [...kept, ...unread];
  }
  if (!isPlainObject(raw) || (edited !== undefined && !isPlainObject(edited))) return edited;
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(raw), ...Object.keys(record(edited))])) {
    const now = record(edited)[key];
    const read = Object.hasOwn(record(known), key);
    if (!Object.hasOwn(raw, key)) out[key] = now;
    else if (now !== undefined) out[key] = keepUnread(raw[key], record(known)[key], now);
    else if (!read) out[key] = raw[key];
    else if (typeof raw[key] === "object") {
      const rest = keepUnread(raw[key], record(known)[key], undefined);
      if (!nothing(rest)) out[key] = rest;
    }
  }
  return out;
}

/**
 * The text to write over `previous` (null: no file): what this version cannot
 * read of it stays. Null: nothing to keep, no file.
 */
export function layoutWriteText(file: PrayerLayoutFile, previous: string | null): string | null {
  const empty = isEmptyLayoutFile(file);
  let raw: unknown = null;
  try {
    if (previous !== null) raw = JSON.parse(previous);
  } catch {
    // Damaged: there is nothing to keep.
  }
  if (!isPlainObject(raw)) return empty ? null : layoutFileText(file);
  const out = keepUnread(raw, sanitizeLayoutFile(raw).file, file) as PrayerLayoutFile;
  if (empty && Object.keys(out).length === 2 && isEmptyLayoutFile(out)) return null;
  return `${JSON.stringify({ ...out, formatVersion: LAYOUT_FORMAT_VERSION }, null, 2)}\n`;
}

/** The text of a readable layout file with Kind `from` renamed; what this version cannot read moves along. */
export function renameLayoutTextKind(text: string, from: string, to: string): string {
  const raw: unknown = JSON.parse(text);
  const { file } = sanitizeLayoutFile(raw);
  const editions = list(record(raw).editions).map((entry) => {
    const { [from]: moved, ...kinds } = record(record(entry).kinds);
    return moved === undefined ? entry : { ...record(entry), kinds: { ...kinds, [to]: moved } };
  });
  const renamed = JSON.stringify({ ...record(raw), editions });
  return layoutWriteText(renameLayoutFileKind(file, from, to), renamed) ?? text;
}

/** True when the layout sets nothing. */
export function isEmptyLayout(layout: PrayerLayout): boolean {
  return Object.keys(layout).every((k) => k === "id" || k === "name");
}

/** True when the file says nothing a missing file would not (no file needed). */
export function isEmptyLayoutFile(file: PrayerLayoutFile): boolean {
  const [only, ...more] = file.editions;
  return more.length === 0 && (!only || (isEmptyLayout(only) && only.id === DEFAULT_EDITION.id && only.name === DEFAULT_EDITION.name));
}

// ── Editions ────────────────────────────────────────────────────────────

/** Edition `id` of the file, else its first, else the default (empty). */
export function layoutEdition(file: PrayerLayoutFile, id: string | null | undefined): LayoutEdition {
  return file.editions.find((e) => e.id === id) ?? file.editions[0] ?? DEFAULT_EDITION;
}

/** The file with `edition` replacing the one of the same id (or added). */
export function putEdition(file: PrayerLayoutFile, edition: LayoutEdition): PrayerLayoutFile {
  const at = file.editions.findIndex((e) => e.id === edition.id);
  const editions = at < 0 ? [...file.editions, edition] : file.editions.map((e, i) => (i === at ? edition : e));
  return { ...file, editions };
}

/** A new edition named `name`: a copy of `from` (inserts too), or empty. */
export function addEdition(
  file: PrayerLayoutFile,
  name: string,
  from?: PrayerLayout,
): { file: PrayerLayoutFile; id: string } {
  // A file without editions still has the default one: keep it.
  const base = file.editions.length > 0 ? file : putEdition(file, DEFAULT_EDITION);
  const clean = name.trim().slice(0, EDITION_NAME_MAX) || "Edition";
  const id = freeId(clean, base.editions.map((e) => e.id), "edition");
  const copy = from ? (JSON.parse(JSON.stringify(from)) as PrayerLayout) : {};
  return { file: putEdition(base, { ...copy, id, name: clean }), id };
}

export function renameEdition(file: PrayerLayoutFile, id: string, name: string): PrayerLayoutFile {
  const clean = name.trim().slice(0, EDITION_NAME_MAX);
  if (!clean) return file;
  return putEdition(file, { ...layoutEdition(file, id), id, name: clean });
}

/** The file without edition `id` (the last one cannot go). */
export function removeEdition(file: PrayerLayoutFile, id: string): PrayerLayoutFile {
  if (file.editions.length <= 1) return file;
  return { ...file, editions: file.editions.filter((e) => e.id !== id) };
}

// ── Edits ───────────────────────────────────────────────────────────────

/** Drop empty objects, so a reset value leaves no trace. */
function prune<T extends Record<string, unknown>>(obj: T): T | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (isPlainObject(v) && !Array.isArray(v)) {
      const inner = prune(v);
      if (inner !== undefined) out[k] = inner;
    } else {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? (out as T) : undefined;
}

type SectionKey = "page" | "text";

/** Set (or with `undefined` reset) one page or text value. */
export function setLayoutValue<S extends SectionKey>(
  layout: PrayerLayout,
  section: S,
  key: string,
  value: unknown,
): PrayerLayout {
  const next = { ...layout, [section]: { ...(layout[section] ?? {}), [key]: value } };
  return prune(next) ?? {};
}

/** Set (or reset) one value of a Kind's print style. */
export function setKindValue(layout: PrayerLayout, kind: string, key: string, value: unknown): PrayerLayout {
  const kinds = { ...(layout.kinds ?? {}) };
  kinds[kind] = { ...(kinds[kind] ?? {}), [key]: value } as KindPrint;
  return prune({ ...layout, kinds }) ?? {};
}

/** Set (or reset) a Kind's font for one language. */
export function setKindFont(layout: PrayerLayout, kind: string, lang: string, font: string | undefined): PrayerLayout {
  const entry = layout.kinds?.[kind] ?? {};
  return setKindValue(layout, kind, "fonts", { ...(entry.fonts ?? {}), [lang]: font });
}

/** All print overrides of one Kind removed. */
export function resetKind(layout: PrayerLayout, kind: string): PrayerLayout {
  const kinds = { ...(layout.kinds ?? {}) };
  delete kinds[kind];
  return prune({ ...layout, kinds }) ?? {};
}

// ── Block overrides ─────────────────────────────────────────────────────

function putBlock(layout: PrayerLayout, blockId: string, entry: BlockPrint | null): PrayerLayout {
  const blocks = { ...(layout.blocks ?? {}) };
  if (entry) blocks[blockId] = entry;
  else delete blocks[blockId];
  return prune({ ...layout, blocks }) ?? {};
}

/** Switch a Block's override on or off; off keeps its values (none: it goes). */
export function setBlockOverride(layout: PrayerLayout, blockId: string, on: boolean): PrayerLayout {
  const entry = layout.blocks?.[blockId];
  const values = Object.keys(entry ?? {}).some((key) => key !== "on");
  return putBlock(layout, blockId, on || values ? { ...entry, on } : null);
}

/** Set (or with `undefined` follow the Kind again) one value of a Block's override. */
export function setBlockValue(layout: PrayerLayout, blockId: string, key: string, value: unknown): PrayerLayout {
  return putBlock(layout, blockId, { on: true, ...layout.blocks?.[blockId], [key]: value } as BlockPrint);
}

export function setBlockFont(layout: PrayerLayout, blockId: string, lang: string, font: string | undefined): PrayerLayout {
  return setBlockValue(layout, blockId, "fonts", { ...(layout.blocks?.[blockId]?.fonts ?? {}), [lang]: font });
}

/** Back to the Kind's style, the override still on. */
export function resetBlockOverride(layout: PrayerLayout, blockId: string): PrayerLayout {
  return putBlock(layout, blockId, { on: true });
}

export function removeBlockOverride(layout: PrayerLayout, blockId: string): PrayerLayout {
  return putBlock(layout, blockId, null);
}

/**
 * The layout as one Block sees it: its override (while on) laid over its Kind.
 * The same layout when the Block has none.
 */
export function layoutForBlock(layout: PrayerLayout, blockId: string, kind: string): PrayerLayout {
  const entry = layout.blocks?.[blockId];
  if (!entry?.on) return layout;
  const { on: _, fonts, ...values } = entry;
  const own = layout.kinds?.[kind] ?? {};
  const merged: KindPrint = { ...own, ...values };
  if (fonts) merged.fonts = { ...own.fonts, ...fonts };
  return { ...layout, kinds: { ...layout.kinds, [kind]: merged } };
}

export function setLanguagePrint(layout: PrayerLayout, lang: string, patch: Partial<LanguagePrint>): PrayerLayout {
  const languages = { ...(layout.languages ?? {}) };
  languages[lang] = { ...(languages[lang] ?? {}), ...patch };
  return prune({ ...layout, languages }) ?? {};
}

/** Set a palette colour; `null` removes a custom one (base and accent go back to default). */
export function setLayoutColor(layout: PrayerLayout, id: string, color: PrintColor | null): PrayerLayout {
  const colors = { ...(layout.colors ?? {}) };
  if (color) colors[id] = color;
  else delete colors[id];
  // Kinds that used a removed colour fall back to their inherited one.
  let next: PrayerLayout = { ...layout, colors };
  if (!color && !(id in DEFAULT_PRINT_COLORS)) {
    for (const [kind, entry] of Object.entries(layout.kinds ?? {})) {
      if (entry.color === id) next = setKindValue(next, kind, "color", undefined);
    }
    for (const [blockId, entry] of Object.entries(layout.blocks ?? {})) {
      if (entry.color === id) next = setBlockValue(next, blockId, "color", undefined);
    }
  }
  return prune(next as Record<string, unknown>) ?? {};
}

/** The layout with a new list of inserts (none: the key goes). */
export function setLayoutInserts(layout: PrayerLayout, inserts: PrintInsert[]): PrayerLayout {
  const next: PrayerLayout = { ...layout, inserts };
  if (inserts.length === 0) delete next.inserts;
  return next;
}

/** Set (or with `undefined` reset) one cover value, or its front or back image. */
export function setCoverValue(layout: PrayerLayout, key: keyof PrintCover & string, value: unknown): PrayerLayout {
  const next = { ...layout, cover: { ...(layout.cover ?? {}), [key]: value } };
  return prune(next) ?? {};
}

/** A free colour id from a name (`Gold` → `gold`, `gold-2`, …). */
export function colorIdFor(name: string, taken: Iterable<string>): string {
  // "none" means no colour (cover background).
  return freeId(name, [...taken, "none"], "color");
}

/** A free id (`a-z0-9-`, starting with a letter) from a name. */
function freeId(name: string, taken: Iterable<string>, fallback: string): string {
  const used = new Set(taken);
  const stem =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/^[^a-z]+/, "")
      .slice(0, 30) || fallback;
  let id = stem;
  for (let n = 2; used.has(id); n++) id = `${stem}-${n}`;
  return id;
}

/**
 * The style of `from` (page, text, languages, colours, Kinds, the cover's
 * look) for another Prayer: not its inserts and Block overrides, which follow
 * that Prayer's Blocks, nor the cover's texts and images, which belong to that Prayer. A
 * copy, not a link: later changes to either stay apart.
 */
export function copyLayoutStyle(from: PrayerLayout): PrayerLayout {
  const { page, text, languages, colors, kinds } = from;
  let cover: PrintCover | undefined;
  if (from.cover) {
    const { title: _t, subtitle: _s, backText: _b, frontImage: _f, backImage: _i, ...look } = from.cover;
    cover = look;
  }
  const copy = JSON.parse(JSON.stringify({ page, text, languages, colors, kinds, cover })) as PrayerLayout;
  return prune(copy) ?? {};
}

/**
 * `style` (from `copyLayoutStyle`, or `{}` to reset) with what belongs to
 * this Prayer kept from `own`: its inserts and the cover's texts and images.
 */
export function restyleLayout(own: PrayerLayout, style: PrayerLayout): PrayerLayout {
  const { title, subtitle, backText, frontImage, backImage } = own.cover ?? {};
  const next: PrayerLayout = { ...style, blocks: own.blocks, inserts: own.inserts, cover: { ...(style.cover ?? {}), title, subtitle, backText, frontImage, backImage } };
  return prune(next) ?? {};
}

/** The layout with every reference to Kind `from` moved to `to` (Kind rename). */
export function renameLayoutKind(layout: PrayerLayout, from: string, to: string): PrayerLayout {
  const entry = layout.kinds?.[from];
  if (!entry || from === to) return layout;
  const kinds = { ...layout.kinds };
  delete kinds[from];
  kinds[to] = { ...(kinds[to] ?? {}), ...entry };
  return { ...layout, kinds };
}

/** `renameLayoutKind` in every edition of a file. */
export function renameLayoutFileKind(file: PrayerLayoutFile, from: string, to: string): PrayerLayoutFile {
  return { ...file, editions: file.editions.map((e) => ({ ...renameLayoutKind(e, from, to), id: e.id, name: e.name })) };
}

// ── Resolve ─────────────────────────────────────────────────────────────

export type ResolvedPrint = {
  page: PageSettings;
  text: TextSettings;
  colors: Record<string, PrintColor>;
  /** Font and size factor for a language tag. */
  language: (lang: string) => { font: string; scale: number };
  /** Every print value of a Kind (or pseudo Kind), and its font for a language. */
  kind: (kind: string) => KindPrintSettings;
  kindFont: (kind: string, lang: string) => string;
};

function lookupLang<T>(map: Record<string, T> | undefined, tag: string): T | undefined {
  if (!map) return undefined;
  const base = tag.toLowerCase().split(/[-_]/)[0] ?? "";
  return map[tag] ?? map[base];
}

export function resolvePrint(layout: PrayerLayout | undefined, styles: StyleMap): ResolvedPrint {
  const page = resolvePrintSection(PAGE_PROPS, layout?.page, null);
  if (page.format !== "custom") {
    const dims = PAGE_FORMATS[page.format as Exclude<PageFormat, "custom">] ?? PAGE_FORMATS.A5;
    page.width = dims.width;
    page.height = dims.height;
  }
  const text = resolvePrintSection(TEXT_PROPS, layout?.text, null);
  const colors = { ...DEFAULT_PRINT_COLORS, ...(layout?.colors ?? {}) };

  const language = (lang: string) => {
    const own = lookupLang(layout?.languages, lang);
    return {
      font: own?.font ?? lookupLang(DEFAULT_PRINT_FONTS, lang) ?? DEFAULT_PRINT_FONT,
      scale: own?.scale ?? 1,
    };
  };

  const cache = new Map<string, KindPrintSettings>();
  const kind = (id: string): KindPrintSettings => {
    let resolved = cache.get(id);
    if (!resolved) {
      const style = styles[id] ?? FALLBACK_KIND_STYLE;
      resolved = resolvePrintSection(KIND_PROPS, layout?.kinds?.[id], { kind: id, style, text });
      // A colour that is no longer in the palette prints in the text colour.
      if (!(resolved.color in colors)) resolved.color = "base";
      cache.set(id, resolved);
    }
    return resolved;
  };

  const kindFont = (id: string, lang: string) =>
    lookupLang(layout?.kinds?.[id]?.fonts, lang) ?? language(lang).font;

  return { page, text, colors, language, kind, kindFont };
}

/** Every font family a layout names (to check which are missing). */
export function layoutFonts(layout: PrayerLayout | undefined): string[] {
  const out = new Set<string>();
  for (const entry of Object.values(layout?.languages ?? {})) if (entry.font) out.add(entry.font);
  for (const entry of [...Object.values(layout?.kinds ?? {}), ...Object.values(layout?.blocks ?? {})]) {
    for (const font of Object.values(entry.fonts ?? {})) out.add(font);
  }
  return [...out];
}
