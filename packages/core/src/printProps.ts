/**
 * Print properties: one table per settings group (page, text, Kind).
 *
 * Each entry says what a property is (type, unit, range, choices), where it
 * shows (group) and what it is when the layout does not set it (`fallback`,
 * usually from the Kind style or another print setting: "inherit"). Core reads
 * the tables to sanitize layout files and resolve values; the app builds the
 * print settings pane from them. A new property is one entry here plus its use
 * in `printStyle.ts`.
 */
import type { KindStyle } from "./types.js";

export type PrintNumberProp = {
  type: "number";
  unit: "pt" | "mm" | "em" | "%" | "×";
  min: number;
  max: number;
  step: number;
};
export type PrintEnumProp = {
  type: "enum";
  options: readonly { value: string; label: string }[];
};
export type PrintBoolProp = { type: "bool" };
/** A colour of the layout's palette, by id; with `none`, also "no colour" (that label). */
export type PrintColorProp = { type: "color"; none?: string };
/** `lines`: a text of several lines (shown as a text area). */
export type PrintTextProp = { type: "text"; maxLength: number; lines?: number };

export type PrintPropType =
  | PrintNumberProp
  | PrintEnumProp
  | PrintBoolProp
  | PrintColorProp
  | PrintTextProp;

export type PrintValue = number | string | boolean;

export type PrintPropDef<T, Ctx> = PrintPropType & {
  key: keyof T & string;
  label: string;
  group: string;
  /** Value when the layout leaves it unset. `soFar`: values resolved before this one. */
  fallback: (ctx: Ctx, soFar: Partial<T>) => PrintValue;
  /** Shown in the pane only when this holds (e.g. size fields for a custom format). */
  when?: (values: T) => boolean;
  /** A sentence of explanation, behind a quiet "?" beside the label. */
  help?: string;
};

// ── Page ────────────────────────────────────────────────────────────────

export type PageFormat = "A4" | "A5" | "A6" | "B5" | "B6" | "120x190" | "6x9in" | "custom";

/** Trim sizes in mm. */
export const PAGE_FORMATS: Record<Exclude<PageFormat, "custom">, { width: number; height: number; label: string }> = {
  A4: { width: 210, height: 297, label: "A4, 210 × 297 mm" },
  A5: { width: 148, height: 210, label: "A5, 148 × 210 mm" },
  A6: { width: 105, height: 148, label: "A6, 105 × 148 mm" },
  B5: { width: 176, height: 250, label: "B5, 176 × 250 mm" },
  B6: { width: 125, height: 176, label: "B6, 125 × 176 mm" },
  "120x190": { width: 120, height: 190, label: "120 × 190 mm" },
  "6x9in": { width: 152.4, height: 228.6, label: "6 × 9 in" },
};

export type PageSettings = {
  format: PageFormat;
  width: number;
  height: number;
  bleed: number;
  /** Crop marks outside the bleed (most printers add their own). */
  cropMarks: boolean;
  marginInside: number;
  marginOutside: number;
  marginTop: number;
  marginBottom: number;
  columnGap: number;
  /** Width of the first column in % of both (two columns). */
  columnSplit: number;
  runningHead: boolean;
  folio: "outside" | "center" | "none";
  titlePage: boolean;
  contents: boolean;
  contentsTitle: string;
  /** Blank pages at the end up to a multiple of this ("none": no padding). */
  padTo: "none" | "4" | "8" | "16" | "32";
};

const formatDims = (soFar: Partial<PageSettings>) =>
  PAGE_FORMATS[(soFar.format ?? "A5") as Exclude<PageFormat, "custom">] ?? PAGE_FORMATS.A5;

export const PAGE_PROPS: readonly PrintPropDef<PageSettings, null>[] = [
  {
    key: "format",
    label: "Format",
    group: "Page",
    type: "enum",
    options: [
      ...Object.entries(PAGE_FORMATS).map(([value, f]) => ({ value, label: f.label })),
      { value: "custom", label: "Custom" },
    ],
    fallback: () => "A5",
  },
  {
    key: "width",
    label: "Width",
    group: "Page",
    type: "number",
    unit: "mm",
    min: 50,
    max: 420,
    step: 1,
    fallback: (_, s) => formatDims(s).width,
    when: (v) => v.format === "custom",
  },
  {
    key: "height",
    label: "Height",
    group: "Page",
    type: "number",
    unit: "mm",
    min: 50,
    max: 420,
    step: 1,
    fallback: (_, s) => formatDims(s).height,
    when: (v) => v.format === "custom",
  },
  {
    key: "bleed",
    label: "Bleed",
    group: "Print shop",
    type: "number",
    unit: "mm",
    min: 0,
    max: 10,
    step: 0.5,
    fallback: () => 3,
    help: "Extra image and colour beyond the trim edge, cut off after printing",
  },
  {
    key: "cropMarks",
    label: "Crop marks",
    group: "Print shop",
    type: "bool",
    fallback: () => false,
    help: "Marks at the corners showing where to trim",
  },
  { key: "marginInside", label: "Inside", group: "Margins", type: "number", unit: "mm", min: 5, max: 60, step: 1, fallback: () => 18 },
  { key: "marginOutside", label: "Outside", group: "Margins", type: "number", unit: "mm", min: 5, max: 60, step: 1, fallback: () => 14 },
  { key: "marginTop", label: "Top", group: "Margins", type: "number", unit: "mm", min: 5, max: 60, step: 1, fallback: () => 16 },
  { key: "marginBottom", label: "Bottom", group: "Margins", type: "number", unit: "mm", min: 5, max: 60, step: 1, fallback: () => 20 },
  { key: "columnGap", label: "Column gap", group: "Columns", type: "number", unit: "mm", min: 2, max: 20, step: 0.5, fallback: () => 6 },
  {
    key: "columnSplit",
    label: "First column",
    group: "Columns",
    type: "number",
    unit: "%",
    min: 30,
    max: 70,
    step: 1,
    fallback: () => 50,
  },
  {
    key: "runningHead",
    label: "Header",
    group: "Header & page numbers",
    type: "bool",
    fallback: () => true,
    help: "The prayer's title at the top of every page after its first",
  },
  {
    key: "folio",
    label: "Page number",
    group: "Header & page numbers",
    type: "enum",
    options: [
      { value: "outside", label: "Outside" },
      { value: "center", label: "Center" },
      { value: "none", label: "None" },
    ],
    fallback: () => "outside",
  },
  { key: "titlePage", label: "Title page", group: "Title, contents & page count", type: "bool", fallback: () => false },
  { key: "contents", label: "Contents page", group: "Title, contents & page count", type: "bool", fallback: () => false },
  {
    key: "contentsTitle",
    label: "Contents title",
    group: "Title, contents & page count",
    type: "text",
    maxLength: 80,
    fallback: () => "Contents",
    when: (v) => v.contents,
  },
  {
    key: "padTo",
    label: "Page count",
    group: "Title, contents & page count",
    type: "enum",
    options: [
      { value: "none", label: "Any" },
      { value: "4", label: "Multiple of 4" },
      { value: "8", label: "Multiple of 8" },
      { value: "16", label: "Multiple of 16" },
      { value: "32", label: "Multiple of 32" },
    ],
    fallback: () => "none",
    help: "Adds blank pages at the end up to a multiple of this",
  },
];

// ── Text ────────────────────────────────────────────────────────────────

export type TextSettings = {
  /** Body size in pt. */
  size: number;
  /** Baseline to baseline, in em of the text size. */
  leading: number;
  /** Space between Blocks in pt. */
  spacing: number;
  hyphenate: boolean;
};

export const TEXT_PROPS: readonly PrintPropDef<TextSettings, null>[] = [
  { key: "size", label: "Body size", group: "Text", type: "number", unit: "pt", min: 6, max: 24, step: 0.5, fallback: () => 10.5 },
  { key: "leading", label: "Line height", group: "Text", type: "number", unit: "×", min: 1, max: 2.5, step: 0.01, fallback: () => 1.17 },
  {
    key: "spacing",
    label: "Block spacing",
    group: "Text",
    type: "number",
    unit: "pt",
    min: 0,
    max: 36,
    step: 0.5,
    // About three quarters of a line: Blocks stand apart at a glance.
    fallback: (_, s) => Math.round((s.size ?? 10.5) * 0.9 * 10) / 10,
  },
  {
    key: "hyphenate",
    label: "Hyphenate",
    group: "Text",
    type: "bool",
    fallback: () => true,
    help: "Breaks long words at the end of a line with a hyphen",
  },
];

// ── Kinds ───────────────────────────────────────────────────────────────

export type KindPrintSettings = {
  /** pt */
  size: number;
  weight: string;
  italic: boolean;
  color: string;
  /** em */
  tracking: number;
  /** Baseline to baseline, in em of the Kind's size. */
  leading: number;
  align: "start" | "center" | "end" | "justify";
  hyphenate: boolean;
  /** First line indent, em. */
  firstIndent: number;
  /** Left indent (start side), mm. */
  indent: number;
  /** pt */
  spaceBefore: number;
  /** pt */
  spaceAfter: number;
  caps: "none" | "upper" | "small";
  /** First letter in the accent colour (liturgical initial). */
  initial: boolean;
  keepWithNext: boolean;
  keepTogether: boolean;
  breakBefore: "none" | "page" | "right";
};

/**
 * Inline styles and the Prayer title are styled like Kinds, under these ids
 * (no Kind id can start with `@`).
 */
export const PRINT_PSEUDO_KINDS = {
  "@title": "Prayer title",
  "@speaker": "Speaker",
  "@note": "Note",
} as const;

export type KindPrintContext = {
  kind: string;
  style: KindStyle;
  text: TextSettings;
};

const HEADING_KINDS = new Set(["heading", "subheading"]);

/** rem/em size of a Kind style as a factor (1 when unreadable). */
export function kindSizeFactor(size: string): number {
  const m = /^([\d.]+)\s*(rem|em)$/i.exec(size.trim());
  const n = m?.[1] ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** A Kind style weight as one of the print weights. */
export function kindWeight(weight: string): string {
  if (weight === "bold") return "700";
  if (weight === "normal") return "400";
  const n = Number(weight);
  if (!Number.isFinite(n)) return "400";
  return String(Math.min(900, Math.max(100, Math.round(n / 100) * 100)));
}

const round1 = (n: number) => Math.round(n * 10) / 10;

const WEIGHTS = [
  { value: "300", label: "Light" },
  { value: "400", label: "Regular" },
  { value: "500", label: "Medium" },
  { value: "600", label: "Semibold" },
  { value: "700", label: "Bold" },
  { value: "900", label: "Black" },
] as const;

export const KIND_PROPS: readonly (PrintPropDef<KindPrintSettings, KindPrintContext> & {
  /** Also offered for `@speaker` and `@note` (default: only real Kinds and `@title`). */
  inline?: boolean;
})[] = [
  {
    key: "size",
    label: "Size",
    group: "Type",
    type: "number",
    unit: "pt",
    min: 5,
    max: 72,
    step: 0.5,
    fallback: (c) =>
      c.kind === "@title" ? round1(c.text.size * 1.45) : round1(c.text.size * kindSizeFactor(c.style.fontSize)),
  },
  {
    key: "weight",
    label: "Weight",
    group: "Type",
    type: "enum",
    options: WEIGHTS,
    inline: true,
    fallback: (c) => (c.kind === "@speaker" ? "600" : kindWeight(c.style.fontWeight)),
  },
  {
    key: "italic",
    label: "Italic",
    group: "Type",
    type: "bool",
    inline: true,
    fallback: (c) => c.style.fontStyle === "italic",
  },
  {
    key: "color",
    label: "Color",
    group: "Type",
    type: "color",
    inline: true,
    fallback: (c) => (c.kind.startsWith("@") || c.style.color === "accent" ? "accent" : "base"),
  },
  {
    key: "caps",
    label: "Capitals",
    group: "Type",
    type: "enum",
    options: [
      { value: "none", label: "None" },
      { value: "upper", label: "All" },
      { value: "small", label: "Small" },
    ],
    inline: true,
    fallback: () => "none",
  },
  {
    key: "tracking",
    label: "Letter spacing",
    group: "Type",
    type: "number",
    unit: "em",
    min: -0.05,
    max: 0.3,
    step: 0.005,
    inline: true,
    fallback: () => 0,
  },
  {
    key: "leading",
    label: "Line height",
    group: "Paragraph",
    type: "number",
    unit: "×",
    min: 1,
    max: 2.5,
    step: 0.01,
    fallback: (c) => c.text.leading,
  },
  {
    key: "align",
    label: "Alignment",
    group: "Paragraph",
    type: "enum",
    options: [
      { value: "start", label: "Start" },
      { value: "center", label: "Center" },
      { value: "end", label: "End" },
      { value: "justify", label: "Justify" },
    ],
    fallback: (c) =>
      c.kind === "@title"
        ? "center"
        : c.style.textAlign === "center" || c.style.textAlign === "justify"
          ? c.style.textAlign
          : "start",
  },
  {
    key: "hyphenate",
    label: "Hyphenate",
    group: "Paragraph",
    type: "bool",
    fallback: (c) => c.text.hyphenate,
    help: "Breaks long words at the end of a line with a hyphen",
  },
  { key: "firstIndent", label: "First line indent", group: "Paragraph", type: "number", unit: "em", min: 0, max: 5, step: 0.1, fallback: () => 0 },
  { key: "indent", label: "Indent", group: "Paragraph", type: "number", unit: "mm", min: 0, max: 40, step: 0.5, fallback: () => 0 },
  {
    key: "initial",
    label: "Colored initial",
    group: "Paragraph",
    type: "bool",
    fallback: (c) => c.style.initialCap === "true",
  },
  {
    key: "spaceBefore",
    label: "Space before",
    group: "Spacing",
    type: "number",
    unit: "pt",
    min: 0,
    max: 72,
    step: 0.5,
    fallback: (c) => (HEADING_KINDS.has(c.kind) ? round1(c.text.size * 1.1) : c.text.spacing),
  },
  {
    key: "spaceAfter",
    label: "Space after",
    group: "Spacing",
    type: "number",
    unit: "pt",
    min: 0,
    max: 72,
    step: 0.5,
    fallback: (c) =>
      c.kind === "@title"
        ? round1(c.text.size * 1.2)
        : HEADING_KINDS.has(c.kind)
          ? round1(c.text.size * 0.6)
          : c.text.spacing,
  },
  {
    key: "keepWithNext",
    label: "Keep with next",
    group: "Page flow",
    type: "bool",
    fallback: (c) => HEADING_KINDS.has(c.kind) || c.kind === "@title",
  },
  { key: "keepTogether", label: "Keep together", group: "Page flow", type: "bool", fallback: () => false },
  {
    key: "breakBefore",
    label: "Start on",
    group: "Page flow",
    type: "enum",
    options: [
      { value: "none", label: "Where it falls" },
      { value: "page", label: "New page" },
      { value: "right", label: "New right-hand page" },
    ],
    fallback: () => "none",
  },
];

/** The properties a Kind or pseudo Kind can set. */
export function kindPropsFor(kind: string): typeof KIND_PROPS {
  if (kind === "@speaker" || kind === "@note") return KIND_PROPS.filter((p) => p.inline);
  return KIND_PROPS;
}

// ── Sanitize and resolve ────────────────────────────────────────────────

export type PrintProblem = { path: string; message: string };

/**
 * A layout value for `def`, or undefined when it cannot be one. Numbers are
 * clamped to the range and rounded to the step's precision.
 */
export function coercePrintValue(def: PrintPropType, value: unknown): PrintValue | undefined {
  switch (def.type) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
      const clamped = Math.min(def.max, Math.max(def.min, value));
      return Math.round(clamped * 1000) / 1000;
    }
    case "enum":
      return typeof value === "string" && def.options.some((o) => o.value === value) ? value : undefined;
    case "bool":
      return typeof value === "boolean" ? value : undefined;
    case "color":
      return typeof value === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(value) ? value : undefined;
    case "text":
      return typeof value === "string" ? value.slice(0, def.maxLength) : undefined;
  }
}

/** The valid values of one settings object; what is not valid goes to `problems`. */
export function sanitizePrintSection<T>(
  defs: readonly PrintPropDef<T, never>[],
  raw: unknown,
  path: string,
  problems: PrintProblem[],
): Partial<T> {
  const out: Partial<T> = {};
  if (raw === undefined) return out;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    problems.push({ path, message: "Expected an object" });
    return out;
  }
  const known = new Map(defs.map((d) => [d.key as string, d]));
  for (const [key, value] of Object.entries(raw)) {
    const def = known.get(key);
    if (!def) continue; // unknown keys (newer app) are kept by the file merge, not read
    const coerced = coercePrintValue(def, value);
    if (coerced === undefined) {
      problems.push({ path: `${path}.${key}`, message: `Not a valid ${def.label.toLowerCase()}` });
      continue;
    }
    if (coerced !== value) problems.push({ path: `${path}.${key}`, message: "Out of range; adjusted" });
    (out as Record<string, PrintValue>)[key] = coerced;
  }
  return out;
}

/** Every property of a section: the layout's value, else its fallback. */
export function resolvePrintSection<T, Ctx>(
  defs: readonly PrintPropDef<T, Ctx>[],
  set: Partial<T> | undefined,
  ctx: Ctx,
): T {
  const out: Partial<T> = {};
  for (const def of defs) {
    const own = set?.[def.key];
    (out as Record<string, unknown>)[def.key] = own !== undefined ? own : def.fallback(ctx, out);
  }
  return out as T;
}
