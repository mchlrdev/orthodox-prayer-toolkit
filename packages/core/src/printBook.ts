/**
 * Print book → Typst source.
 *
 * Builds one `.typ` document from Prayers: title page, contents, then each
 * Prayer with its Variants side by side (one column per Variant). Every
 * Block cell is wrapped in two `metadata` markers so the app can find where
 * Typst set it (page + position) and lay the editor over it.
 *
 * Layout data (trim, margins, colours) lives in the options, never in the
 * Prayer JSON (content ≠ design).
 */
import { hasHyphenationPatterns, hyphenateText } from "./hyphenate.js";
import { resolveSpeakerLabel } from "./speakers.js";
import { resolveBlockDir } from "./resolveDir.js";
import { FALLBACK_KIND_STYLE } from "./resolveStyles.js";
import { toRuns, type InlineContent } from "./textRuns.js";
import type { Block, KindStyle, Prayer, StyleMap, VariantMeta } from "./types.js";

export type PrintColumn = { lang: string; variant: string };

/** Page geometry in millimetres. */
export type PrintGeometry = {
  trimWidth: number;
  trimHeight: number;
  bleed: number;
  marginInside: number;
  marginOutside: number;
  marginTop: number;
  marginBottom: number;
  columnGap: number;
};

/** A4/A5-style defaults: A5 trim, 3 mm bleed, mirrored margins. */
export const DEFAULT_PRINT_GEOMETRY: PrintGeometry = {
  trimWidth: 148,
  trimHeight: 210,
  bleed: 3,
  marginInside: 18,
  marginOutside: 14,
  marginTop: 16,
  marginBottom: 20,
  columnGap: 6,
};

/** Accent (rubric) colour: a named spot colour with its CMYK fallback. */
export type PrintSwatch = {
  name: string;
  /** C, M, Y, K in percent. */
  cmyk: [number, number, number, number];
};

/** Print fonts shipped with the engine, by language. */
export const DEFAULT_PRINT_FONTS: Record<string, string> = { cu: "Ponomar" };

/**
 * Typst `text` arguments for a BCP 47 tag. Typst takes only a 2–3 letter
 * language and a 2 letter region, so `sr-Latn` → `lang: "sr"`, `en-US` →
 * `lang: "en", region: "US"`; a tag without a usable language gives none.
 */
export function typstLangArgs(tag: string): { lang?: string; region?: string } {
  const parts = tag.split(/[-_]/);
  const lang = parts[0]?.toLowerCase() ?? "";
  if (!/^[a-z]{2,3}$/.test(lang)) return {};
  // Region subtags come before extensions and private use (`-u-…`, `-x-…`).
  const end = parts.findIndex((p, i) => i > 0 && p.length === 1);
  const region = parts.slice(1, end === -1 ? undefined : end).find((p) => /^[a-z]{2}$/i.test(p));
  return region ? { lang, region: region.toUpperCase() } : { lang };
}

function withComma(args: string): string {
  return args ? `${args}, ` : "";
}

function langMarkup(tag: string): string {
  const { lang, region } = typstLangArgs(tag);
  return [lang && `lang: ${str(lang)}`, region && `region: ${str(region)}`].filter(Boolean).join(", ");
}

/** Print font for a language: exact tag first, then its primary language. */
function printFontFor(tag: string, fonts: Record<string, string> | undefined, fallback: string): string {
  const base = tag.toLowerCase().split(/[-_]/)[0] ?? "";
  return fonts?.[tag] ?? fonts?.[base] ?? DEFAULT_PRINT_FONTS[tag] ?? DEFAULT_PRINT_FONTS[base] ?? fallback;
}

export const DEFAULT_PRINT_FONT = "Source Serif 4";

export const DEFAULT_RUBRIC: PrintSwatch = { name: "Rubric Red", cmyk: [0, 100, 100, 10] };

export type PrintBookOptions = {
  prayers: Prayer[];
  /** One column per Variant, left to right (1 or 2). */
  columns: PrintColumn[];
  styles: StyleMap;
  geometry?: Partial<PrintGeometry>;
  /** Body font family Typst must know (bundled or installed). */
  font?: string;
  /**
   * Font per language (`lang` of the Variant), e.g. `{ cu: "Ponomar" }`.
   * Missing languages use {@link DEFAULT_PRINT_FONTS}, then `font`.
   */
  fonts?: Record<string, string>;
  /** Body size in pt; Kind sizes (rem) scale from it. */
  baseSize?: number;
  rubric?: PrintSwatch;
  /** false = rubric printed as process CMYK instead of a spot colour. */
  spotColors?: boolean;
  title?: string;
  subtitle?: string;
  /** Title page + contents before the first Prayer. */
  frontMatter?: boolean;
  /** Heading of the contents page (default "Contents"). */
  contentsTitle?: string;
  /** Blank pages at the end so the count is a multiple of this (signatures). */
  padPagesTo?: 4 | 8 | 16 | 32 | null;
};

/** What the app needs to map Typst's pages back to Blocks (all in pt). */
export type PrintLayoutGeometry = {
  pageWidth: number;
  pageHeight: number;
  bleed: number;
  marginInside: number;
  marginOutside: number;
  marginTop: number;
  marginBottom: number;
  /** Column left offset from the text area's left edge, width, and font. */
  columns: { offset: number; width: number; font: string; lang: string }[];
  baseSize: number;
  /** Distance between baselines of body text in pt (see {@link PRINT_LINE_PITCH}). */
  linePitch: number;
  font: string;
};

/**
 * Line top edge in em: the first baseline of a cell lies this far below its
 * top (the start marker). Typst's default is the font's cap height, which differs
 * per font (Source Serif 4 0.67em, Ponomar 0.70em); a fixed edge gives every
 * print font the same line pitch.
 */
export const PRINT_TOP_EDGE_EM = 0.67;
/** Typst `leading`: from a line's baseline to the next line's top edge. */
const PRINT_LEADING_EM = 0.5;
/**
 * Body line pitch in em (top edge + leading), for every print font. The print
 * view's editor uses the same value as its CSS line height.
 */
export const PRINT_LINE_PITCH = PRINT_TOP_EDGE_EM + PRINT_LEADING_EM;

export type PrintBook = {
  source: string;
  geometry: PrintLayoutGeometry;
};

/** A parsed Block cell marker (see {@link printAnchorKey}). */
export type PrintAnchorKey = {
  edge: "s" | "e";
  prayerId: string;
  blockId: string;
  column: number;
};

const MM = 72 / 25.4;

/**
 * Marker value Typst carries for one Block cell edge. Ids are URI-encoded,
 * so any id (also with `|`) survives the round trip.
 */
export function printAnchorKey(key: PrintAnchorKey): string {
  return [key.edge, encodeURIComponent(key.prayerId), encodeURIComponent(key.blockId), String(key.column)].join("|");
}

export function parsePrintAnchorKey(value: string): PrintAnchorKey | null {
  const parts = value.split("|");
  if (parts.length !== 4) return null;
  const [edge, prayerId, blockId, column] = parts as [string, string, string, string];
  if (edge !== "s" && edge !== "e") return null;
  const n = Number(column);
  if (!Number.isInteger(n) || n < 0) return null;
  try {
    return { edge, prayerId: decodeURIComponent(prayerId), blockId: decodeURIComponent(blockId), column: n };
  } catch {
    return null;
  }
}

/** A Typst string literal. */
function str(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n")}"`;
}

function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function remToEm(size: string): number {
  const m = /^([\d.]+)\s*(rem|em)$/i.exec(size.trim());
  const n = m?.[1] ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function typstWeight(weight: string): string {
  const n = Number(weight);
  if (Number.isFinite(n) && n >= 100 && n <= 900) return String(n);
  return weight === "bold" ? '"bold"' : '"regular"';
}

function typstAlign(style: KindStyle, dir: "ltr" | "rtl"): string {
  if (style.textAlign === "center") return "center";
  if (style.textAlign === "justify") return "start";
  return dir === "rtl" ? "right" : "left";
}

/** Typst text arguments of a Kind style (size is relative to the body size). */
function kindTextArgs(style: KindStyle): string {
  const args = [
    `size: ${num(remToEm(style.fontSize))}em`,
    `weight: ${typstWeight(style.fontWeight)}`,
    `style: ${style.fontStyle === "italic" ? '"italic"' : '"normal"'}`,
  ];
  if (style.color === "accent") args.push("fill: opt-rubric");
  return args.join(", ");
}

function inlineMarkup(content: InlineContent, lang = ""): string {
  return toRuns(content)
    .map((run) => {
      const text = lang ? hyphenateText(run.v, lang) : run.v;
      return run.t === "note" ? `#opt-note(${str(text)})` : `#${str(text)}`;
    })
    .join("");
}

function cellMarkup(
  prayer: Prayer,
  block: Block,
  column: number,
  meta: VariantMeta,
  styles: StyleMap,
  font: string,
): string {
  const style = styles[block.kind] ?? FALLBACK_KIND_STYLE;
  const dir = resolveBlockDir(meta, block.kind, styles);
  const translation = block.translations.find(
    (t) => t.lang === meta.lang && t.variant === meta.variant,
  );
  let body = "";
  if (translation?.lines && translation.lines.length > 0) {
    body = translation.lines.map((line) => inlineMarkup(line, meta.lang)).join("#linebreak()");
  } else if (translation?.text !== undefined) {
    body = inlineMarkup(translation.text, meta.lang);
  } else if (translation?.lines) {
    body = "";
  }
  const speaker =
    block.speaker !== undefined
      ? `#opt-speaker(${str(resolveSpeakerLabel(prayer, meta, block.speaker, "short"))})`
      : "";
  const justify = style.textAlign === "justify" ? "true" : "false";
  // Our own patterns put soft hyphens in; Typst has none for these languages.
  const hyphenate = hasHyphenationPatterns(meta.lang) ? "false" : "true";
  const start = printAnchorKey({ edge: "s", prayerId: prayer.id, blockId: block.id, column });
  const end = printAnchorKey({ edge: "e", prayerId: prayer.id, blockId: block.id, column });
  return (
    `[#metadata(${str(start)})` +
    `#opt-cell(${withComma(langMarkup(meta.lang))}font: ${str(font)}, hyphenate: ${hyphenate}, dir: ${dir}, align: ${typstAlign(style, dir)}, justify: ${justify}, ${kindTextArgs(style)})[${speaker}${body}]` +
    `#metadata(${str(end)})]`
  );
}

function variantFor(prayer: Prayer, column: PrintColumn): VariantMeta | null {
  return (
    prayer.variants.find((v) => v.lang === column.lang && v.variant === column.variant) ?? null
  );
}

function prayerMarkup(
  prayer: Prayer,
  columns: PrintColumn[],
  styles: StyleMap,
  fonts: string[],
): string {
  const metas = columns.map((c) => variantFor(prayer, c));
  const present = metas.filter((m): m is VariantMeta => m !== null);
  if (present.length === 0) return "";
  const titles = metas.map((m, i) =>
    m ? `[#text(${withComma(langMarkup(m.lang))}font: ${str(fonts[i]!)})[${inlineMarkup(m.title)}]]` : "[]",
  );
  const lines = [
    `#opt-prayer-title(${str(present[0]!.title)}, ${titles.join(", ")})`,
  ];
  for (const block of prayer.structure) {
    const cells = metas.map((meta, column) =>
      meta ? cellMarkup(prayer, block, column, meta, styles, fonts[column]!) : "[]",
    );
    const heading = block.kind === "heading" || block.kind === "subheading";
    lines.push(`#opt-row(heading: ${heading ? "true" : "false"}, ${cells.join(", ")})`);
  }
  return lines.join("\n");
}

function swatchMarkup(swatch: PrintSwatch, spot: boolean): string {
  const cmyk = `cmyk(${swatch.cmyk.map((v) => `${num(v)}%`).join(", ")})`;
  return spot ? `color.spot(${str(swatch.name)}, ${cmyk}).tint(100%)` : cmyk;
}

export function buildPrintBook(options: PrintBookOptions): PrintBook {
  const g = { ...DEFAULT_PRINT_GEOMETRY, ...options.geometry };
  const font = options.font ?? DEFAULT_PRINT_FONT;
  const columnFonts = options.columns.map(
    (c) => printFontFor(c.lang, options.fonts, font),
  );
  const baseSize = options.baseSize ?? 10.5;
  const columnCount = Math.max(1, options.columns.length);
  const textWidth = (g.trimWidth - g.marginInside - g.marginOutside) * MM;
  const gap = g.columnGap * MM;
  const colWidth = (textWidth - gap * (columnCount - 1)) / columnCount;
  const title = options.title ?? options.prayers[0]?.variants[0]?.title ?? "";

  const preamble = `// Generated by @orthodox-prayer-toolkit/core buildPrintBook.
#let opt-rubric = ${swatchMarkup(options.rubric ?? DEFAULT_RUBRIC, options.spotColors !== false)}
#let opt-note(s) = text(fill: opt-rubric, s)
#let opt-speaker(s) = text(fill: opt-rubric, weight: "semibold", s + " ")
#let opt-cell(font: none, hyphenate: true, dir: ltr, align: left, justify: true, ..args, body) = {
  set text(font: (font, ${str(font)}), hyphenate: hyphenate, dir: dir, ..args)
  set par(justify: justify)
  set std.align(align)
  body
}
#let opt-row(heading: false, ..cells) = block(
  above: if heading { 1.1em } else { 0.55em },
  below: if heading { 0.6em } else { 0.55em },
  grid(columns: (1fr,) * ${columnCount}, column-gutter: ${num(g.columnGap)}mm, ..cells),
)
#let opt-prayer-title(plain, ..titles) = {
  pagebreak(weak: true)
  heading(level: 1, outlined: true, bookmarked: true, plain)
  block(below: 1.2em, grid(columns: (1fr,) * ${columnCount}, column-gutter: ${num(g.columnGap)}mm,
    ..titles.pos().map(t => align(center, text(size: 1.45em, fill: opt-rubric, t)))))
}
// Padding pages (see padPagesTo) stay blank: no running head, no folio.
#let opt-padding(n) = {
  let end = query(<opt-content-end>)
  end.len() > 0 and n > end.first().location().page()
}
#show heading.where(level: 1): none
#set document(title: ${str(title)})
// Black text as pure K for print.
#set text(font: ${str(font)}, size: ${num(baseSize)}pt, hyphenate: true, fill: cmyk(0%, 0%, 0%, 100%), top-edge: ${PRINT_TOP_EDGE_EM}em, bottom-edge: "baseline")
#set par(justify: true, leading: ${PRINT_LEADING_EM}em, spacing: 0.55em)
#set page(
  width: ${num(g.trimWidth)}mm, height: ${num(g.trimHeight)}mm, bleed: ${num(g.bleed)}mm,
  margin: (inside: ${num(g.marginInside)}mm, outside: ${num(g.marginOutside)}mm, top: ${num(g.marginTop)}mm, bottom: ${num(g.marginBottom)}mm),
  header: context {
    let n = here().page()
    let before = query(heading.where(level: 1).before(here()))
    if not opt-padding(n) and before.len() > 0 and query(heading.where(level: 1)).filter(h => h.location().page() == n).len() == 0 {
      set text(size: 0.8em, fill: opt-rubric)
      align(if calc.odd(n) { right } else { left }, before.last().body)
    }
  },
  footer: context {
    let n = here().page()
    if not opt-padding(n) and n > ${options.frontMatter ? 2 : 0} {
      set text(size: 0.85em)
      align(if calc.odd(n) { right } else { left }, counter(page).display())
    }
  },
)
`;

  const front = options.frontMatter
    ? `#align(center + horizon)[
  #text(size: 2.2em, fill: opt-rubric, ${str(title)})
  ${options.subtitle ? `#v(1em) #text(size: 1.1em, ${str(options.subtitle)})` : ""}
]
#pagebreak()
#outline(title: [#${str(options.contentsTitle ?? "Contents")}], depth: 1)
`
    : "";

  const pad = options.padPagesTo
    ? `
#metadata("opt-content-end") <opt-content-end>
#context {
  // Measured before the padding, so the padding cannot move it.
  let n = locate(<opt-content-end>).page()
  let target = calc.ceil(n / ${options.padPagesTo}) * ${options.padPagesTo}
  for _ in range(target - n) { pagebreak(); hide[.] }
}
`
    : "";

  const body = options.prayers
    .map((prayer) => prayerMarkup(prayer, options.columns, options.styles, columnFonts))
    .filter(Boolean)
    .join("\n");

  return {
    source: `${preamble}${front}${body}\n${pad}`,
    geometry: {
      pageWidth: g.trimWidth * MM,
      pageHeight: g.trimHeight * MM,
      bleed: g.bleed * MM,
      marginInside: g.marginInside * MM,
      marginOutside: g.marginOutside * MM,
      marginTop: g.marginTop * MM,
      marginBottom: g.marginBottom * MM,
      columns: Array.from({ length: columnCount }, (_, i) => ({
        offset: i * (colWidth + gap),
        width: colWidth,
        font: columnFonts[i] ?? font,
        lang: options.columns[i]?.lang ?? "",
      })),
      baseSize,
      linePitch: baseSize * PRINT_LINE_PITCH,
      font,
    },
  };
}
