/**
 * Print book → Typst source.
 *
 * Builds one `.typ` document from Prayers: title page, contents, then each
 * Prayer with its Variants side by side (one column per Variant). Every
 * Block cell is wrapped in two `metadata` markers so the app can find where
 * Typst set it (page + position) and lay the editor over it.
 *
 * How it looks comes from the Prayer layout (`prayerLayout.ts`), whose unset
 * values inherit from the Kind styles. Nothing of it is in the Prayer JSON
 * (content ≠ design).
 */
import { hasHyphenationPatterns, hyphenateText } from "./hyphenate.js";
import { resolveSpeakerLabel } from "./speakers.js";
import { resolveBlockDir } from "./resolveDir.js";
import { toRuns, type InlineContent } from "./textRuns.js";
import {
  PRINT_PSEUDO_KINDS,
  type KindPrintSettings,
} from "./printProps.js";
import { resolvePrint, type PrayerLayout, type PrintColor, type ResolvedPrint } from "./prayerLayout.js";
import { insertImagePath, placeInserts, resolveInsert, type PlacedInserts, type PrintInsert } from "./printInserts.js";
import {
  coverDefs,
  cropMarksCode,
  cropSlugMm,
  resolveCover,
  spineWidthMm,
  type CoverMarkupOptions,
  type CoverSettings,
} from "./printCover.js";
import type { Block, Prayer, StyleMap, VariantMeta } from "./types.js";

export type PrintColumn = { lang: string; variant: string };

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

export type PrintBookOptions = {
  prayers: Prayer[];
  /** One column per Variant, left to right (1 or 2). */
  columns: PrintColumn[];
  styles: StyleMap;
  /**
   * How it is set; unset values inherit from `styles` and the print defaults.
   * Its inserts follow the Blocks of the first Prayer (the layout's own).
   */
  layout?: PrayerLayout;
  title?: string;
  subtitle?: string;
};

/** Size and line pitch (pt) of a Kind's text, as the editor must match it. */
export type PrintKindMetrics = { size: number; linePitch: number };

/** What the app needs to map Typst's pages back to Blocks (all in pt). */
export type PrintLayoutGeometry = {
  pageWidth: number;
  pageHeight: number;
  bleed: number;
  marginInside: number;
  marginOutside: number;
  marginTop: number;
  marginBottom: number;
  /** Column left offset from the text area's left edge, width, font and size factor. */
  columns: { offset: number; width: number; font: string; lang: string; scale: number }[];
  baseSize: number;
  /** Distance between baselines of body text in pt. */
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
/** Default body line pitch in em (see the text setting "Line height"). */
export const PRINT_LINE_PITCH = 1.17;

export type PrintBook = {
  source: string;
  geometry: PrintLayoutGeometry;
  /** Text size and line pitch per Kind of the Prayers (also the pseudo Kinds). */
  kinds: Record<string, PrintKindMetrics>;
  /** The values the book was set with. */
  print: ResolvedPrint;
  /** Files the source reads (images of inserts): engine path → data URL. */
  files: Record<string, string>;
  /** Inserts whose Block is gone; they are set at the end of the Prayer. */
  orphans: string[];
  /** The edition's cover (its `mode` says whether and how it prints). */
  cover: CoverSettings;
  /** Room for crop marks outside the bleed, pt (0 without marks): the PDF's BleedBox leaves it out. */
  slug: number;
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

/** Typst identifier suffix for a Kind (ids may hold characters Typst does not allow). */
type KindNames = Map<string, string>;

function typstWeight(weight: string): string {
  const n = Number(weight);
  return Number.isFinite(n) && n >= 100 && n <= 900 ? String(n) : "400";
}

function colorName(id: string): string {
  return `opt-color-${id}`;
}

/** Typst dictionary of one Kind's print style (see `opt-cell` / `opt-row`). */
function kindDict(k: KindPrintSettings, colors: Record<string, PrintColor>): string {
  const fill = colorName(k.color in colors ? k.color : "base");
  return `(size: ${num(k.size)}pt, weight: ${typstWeight(k.weight)}, style: ${k.italic ? '"italic"' : '"normal"'}, fill: ${fill}, tracking: ${num(k.tracking)}em, leading: ${num(Math.max(0, k.leading - PRINT_TOP_EDGE_EM))}em, align: ${k.align === "justify" ? "start" : k.align}, justify: ${k.align === "justify"}, first: ${num(k.firstIndent)}em, indent: ${num(k.indent)}mm, caps: ${str(k.caps)}, above: ${num(k.spaceBefore)}pt, below: ${num(k.spaceAfter)}pt, sticky: ${k.keepWithNext}, breakable: ${!k.keepTogether}, brk: ${str(k.breakBefore)})`;
}

/**
 * The first letter of `text` with its combining marks (titlo, accents), the
 * part a coloured initial takes; "" when the text does not start with a letter.
 */
export function leadingInitial(text: string): string {
  const m = /^\P{M}\p{M}*/u.exec(text);
  return m && /\p{L}/u.test(m[0]) ? m[0] : "";
}

/** Inline content as Typst markup; `initial` colours the first letter in the accent. */
function inlineMarkup(content: InlineContent, lang = "", initial = false): string {
  let first = initial;
  return toRuns(content)
    .map((run) => {
      const text = lang ? hyphenateText(run.v, lang) : run.v;
      if (run.t === "note") return `#opt-note(${str(text)})`;
      if (first) {
        first = false;
        const initialLetter = leadingInitial(text);
        if (initialLetter) {
          return `#opt-initial(${str(initialLetter)})#${str(text.slice(initialLetter.length))}`;
        }
      }
      return `#${str(text)}`;
    })
    .join("");
}

function cellMarkup(
  prayer: Prayer,
  block: Block,
  column: number,
  meta: VariantMeta,
  styles: StyleMap,
  print: ResolvedPrint,
  names: KindNames,
): string {
  const k = print.kind(block.kind);
  const dir = resolveBlockDir(meta, block.kind, styles);
  const translation = block.translations.find(
    (t) => t.lang === meta.lang && t.variant === meta.variant,
  );
  // Our own patterns put soft hyphens in; Typst has none for these languages.
  const ownPatterns = hasHyphenationPatterns(meta.lang);
  const hyphLang = k.hyphenate ? meta.lang : "";
  let body = "";
  if (translation?.lines && translation.lines.length > 0) {
    body = translation.lines
      .map((line, i) => inlineMarkup(line, hyphLang, k.initial && i === 0))
      .join("#linebreak()");
  } else if (translation?.text !== undefined) {
    body = inlineMarkup(translation.text, hyphLang, k.initial);
  }
  const speaker =
    block.speaker !== undefined
      ? `#opt-speaker(${str(resolveSpeakerLabel(prayer, meta, block.speaker, "short"))})`
      : "";
  const hyphenate = k.hyphenate && !ownPatterns ? "true" : "false";
  const { scale } = print.language(meta.lang);
  const font = print.kindFont(block.kind, meta.lang);
  const start = printAnchorKey({ edge: "s", prayerId: prayer.id, blockId: block.id, column });
  const end = printAnchorKey({ edge: "e", prayerId: prayer.id, blockId: block.id, column });
  return (
    `[#metadata(${str(start)})` +
    `#opt-cell(${names.get(block.kind)}, ${withComma(langMarkup(meta.lang))}font: ${str(font)}, scale: ${num(scale)}, hyphenate: ${hyphenate}, dir: ${dir})[${speaker}${body}]` +
    `#metadata(${str(end)})]`
  );
}

function variantFor(prayer: Prayer, column: PrintColumn): VariantMeta | null {
  return (
    prayer.variants.find((v) => v.lang === column.lang && v.variant === column.variant) ?? null
  );
}

/** Typst for one insert (markers: see `printInsertBoxes`); "" when it cannot be set. */
function insertMarkup(insert: PrintInsert, files: Record<string, string>, columnCount: number): string {
  const id = str(insert.id);
  const v = resolveInsert(insert);
  switch (insert.type) {
    case "pageBreak":
      return `#metadata("i|s|" + ${id})${v.to === "right" ? "#opt-break-right()" : "#pagebreak(weak: true)"}`;
    case "blankPage":
      return `#opt-blank-page(${id})`;
    case "image": {
      const path = insert.data ? insertImagePath(insert.data) : null;
      if (!path || !insert.data) return "";
      files[path] = insert.data;
      const file = str(`/${path}`);
      if (v.placement === "bleed") return `#opt-image-bleed(${id}, ${file})`;
      if (v.placement === "page") return `#opt-image-page(${id}, ${file}, width: ${num(v.width)}%)`;
      const col = columnCount === 2 && v.column !== "all" ? (v.column === "first" ? 0 : 1) : "none";
      return `#opt-image(${id}, ${file}, width: ${num(v.width)}%, col: ${col}, align: ${v.align}, above: ${num(v.spaceBefore)}pt, below: ${num(v.spaceAfter)}pt, sticky: ${v.keepWithNext})`;
    }
  }
}

function prayerMarkup(
  prayer: Prayer,
  columns: PrintColumn[],
  styles: StyleMap,
  print: ResolvedPrint,
  names: KindNames,
  inserts: PlacedInserts | null,
  files: Record<string, string>,
): string {
  const metas = columns.map((c) => variantFor(prayer, c));
  const present = metas.filter((m): m is VariantMeta => m !== null);
  if (present.length === 0) return "";
  const titles = metas.map((m) =>
    m
      ? `[#text(${withComma(langMarkup(m.lang))}font: (${str(print.kindFont("@title", m.lang))}, opt-font), size: opt-k-title.size * ${num(print.language(m.lang).scale)})[${inlineMarkup(m.title)}]]`
      : "[]",
  );
  const lines = [`#opt-prayer-title(${str(present[0]!.title)}, ${titles.join(", ")})`];
  const addInserts = (list: PrintInsert[] | undefined) => {
    for (const insert of list ?? []) {
      const markup = insertMarkup(insert, files, columns.length);
      if (markup) lines.push(markup);
    }
  };
  addInserts(inserts?.after.get(null));
  for (const block of prayer.structure) {
    const cells = metas.map((meta, column) =>
      meta ? cellMarkup(prayer, block, column, meta, styles, print, names) : "[]",
    );
    lines.push(`#opt-row(${names.get(block.kind)}, ${cells.join(", ")})`);
    addInserts(inserts?.after.get(block.id));
  }
  addInserts(inserts?.orphans);
  return lines.join("\n");
}

function colorMarkup(color: PrintColor): string {
  const cmyk = `cmyk(${color.cmyk.map((v) => `${num(v)}%`).join(", ")})`;
  return color.spot ? `color.spot(${str(color.name)}, ${cmyk}).tint(100%)` : cmyk;
}

/** The cover's Typst options for a book set with `print`. */
function coverOptions(
  print: ResolvedPrint,
  lang: string,
  files: Record<string, string>,
): CoverMarkupOptions {
  return {
    width: print.page.width,
    height: print.page.height,
    bleed: print.page.bleed,
    titleFont: print.kindFont("@title", lang),
    textFont: print.language(lang).font,
    textSize: print.text.size * print.language(lang).scale,
    langArgs: langMarkup(lang),
    colorName,
    colorIds: Object.keys(print.colors),
    files,
  };
}

export function buildPrintBook(options: PrintBookOptions): PrintBook {
  const print = resolvePrint(options.layout, options.styles);
  const { page: p, text } = print;
  const columnCount = Math.max(1, Math.min(2, options.columns.length));
  const columns = options.columns.slice(0, columnCount);
  const columnFonts = columns.map((c) => print.language(c.lang).font);
  const bodyFont = columnFonts[0] ?? print.language("").font;
  const textWidth = (p.width - p.marginInside - p.marginOutside) * MM;
  const gap = p.columnGap * MM;
  const split = columnCount === 2 ? p.columnSplit / 100 : 1;
  const widths = columnCount === 2 ? [(textWidth - gap) * split, (textWidth - gap) * (1 - split)] : [textWidth];
  const title = options.title ?? options.prayers[0]?.variants[0]?.title ?? "";
  const cover = resolveCover(options.layout?.cover, { title });
  const coverPages = cover.mode === "pages";
  const insideBlank = coverPages && cover.insideCover === "blank";
  // A booklet's leaves are folded sheets: 4 pages each.
  const padTo = p.padTo === "none" ? (coverPages ? 4 : null) : Number(p.padTo);
  const backPages = coverPages ? (insideBlank ? 2 : 1) : 0;
  const files: Record<string, string> = {};
  // Crop marks sit in extra room around the bleed (the page's "bleed" in Typst).
  const slug = p.cropMarks ? cropSlugMm(p.bleed) : 0;

  // One Typst style per Kind used, plus the pseudo Kinds.
  const names: KindNames = new Map();
  const kindIds = new Set<string>(Object.keys(PRINT_PSEUDO_KINDS));
  for (const prayer of options.prayers) for (const block of prayer.structure) kindIds.add(block.kind);
  let n = 0;
  for (const id of kindIds) names.set(id, id === "@title" ? "opt-k-title" : id === "@speaker" ? "opt-k-speaker" : id === "@note" ? "opt-k-note" : `opt-k${n++}`);
  const kindLets = [...names].map(([id, name]) => `#let ${name} = ${kindDict(print.kind(id), print.colors)} // ${id.replace(/[\r\n]/g, " ")}`);
  const colorLets = Object.entries(print.colors).map(([id, c]) => `#let ${colorName(id)} = ${colorMarkup(c)}`);
  const kinds: Record<string, PrintKindMetrics> = {};
  for (const id of kindIds) {
    const k = print.kind(id);
    kinds[id] = { size: k.size, linePitch: k.size * k.leading };
  }

  const gridColumns = columnCount === 2 ? `(${num(split * 100)}fr, ${num((1 - split) * 100)}fr)` : "(1fr,)";
  const folioAlign =
    p.folio === "center" ? "center" : "if calc.odd(n) { right } else { left }";

  const preamble = `// Generated by @orthodox-prayer-toolkit/core buildPrintBook.
${colorLets.join("\n")}
#let opt-font = ${str(bodyFont)}
${kindLets.join("\n")}
${coverPages ? coverDefs(cover, options.layout?.cover, coverOptions(print, columns[0]?.lang ?? "", files)) : ""}
#let opt-styled(k, s) = {
  let t = text(fill: k.fill, weight: k.weight, style: k.style, tracking: k.tracking, s)
  if k.caps == "upper" { upper(t) } else if k.caps == "small" { smallcaps(t) } else { t }
}
#let opt-note(s) = opt-styled(opt-k-note, s)
#let opt-speaker(s) = opt-styled(opt-k-speaker, s + " ")
#let opt-initial(s) = text(fill: opt-color-accent, s)
#let opt-cell(k, font: none, scale: 1, hyphenate: true, dir: ltr, ..args, body) = {
  set text(font: (font, opt-font), size: k.size * scale, weight: k.weight, style: k.style, fill: k.fill, tracking: k.tracking, hyphenate: hyphenate, dir: dir, ..args)
  set par(justify: k.justify, leading: k.leading, first-line-indent: (amount: k.first, all: true))
  set std.align(k.align)
  let b = if k.caps == "upper" { upper(body) } else if k.caps == "small" { smallcaps(body) } else { body }
  if k.indent == 0mm { b } else if dir == rtl { pad(right: k.indent, b) } else { pad(left: k.indent, b) }
}
// A break to a right page; the empty left page it may leave (vakat) gets
// no running head and no folio. The markers around it find that page.
#let opt-break-right() = [#metadata(none) <opt-vakat-before>#pagebreak(weak: true, to: "odd")#metadata(none) <opt-vakat-after>]
#let opt-row(k, ..cells) = {
  if k.brk == "page" { pagebreak(weak: true) } else if k.brk == "right" { opt-break-right() }
  block(above: k.above, below: k.below, sticky: k.sticky, breakable: k.breakable,
    grid(columns: ${gridColumns}, column-gutter: ${num(p.columnGap)}mm, ..cells))
}
#let opt-prayer-title(plain, ..titles) = {
  let k = opt-k-title
  pagebreak(weak: true)
  heading(level: 1, outlined: true, bookmarked: true, plain)
  block(above: k.above, below: k.below, sticky: k.sticky, grid(columns: ${gridColumns}, column-gutter: ${num(p.columnGap)}mm,
    ..titles.pos().map(t => {
      set par(justify: k.justify, leading: k.leading)
      align(k.align, opt-styled(k, t))
    })))
}
// Inserts (see insertMarkup). Images never grow taller than the text area.
#let opt-fit(path, width) = layout(size => {
  let img = image(path, width: width)
  if measure(img, width: size.width).height > size.height { image(path, height: size.height) } else { img }
})
#let opt-image(id, path, width: 100%, col: none, align: center, above: 0pt, below: 0pt, sticky: false) = block(
  width: 100%, above: above, below: below, sticky: sticky, breakable: false, {
    metadata("i|s|" + id)
    let img = std.align(align, opt-fit(path, width))
    if col == none { img } else {
      grid(columns: ${gridColumns}, column-gutter: ${num(p.columnGap)}mm, ..range(2).map(i => if i == col { img } else { [] }))
    }
    place(bottom + left, metadata("i|e|" + id))
  })
#let opt-blank-page(id) = page(header: none, footer: none, metadata("i|p|" + id))
#let opt-image-page(id, path, width: 100%) = page(header: none, footer: none, {
  metadata("i|p|" + id)
  std.align(center + horizon, opt-fit(path, width))
})
#let opt-image-bleed(id, path) = page(margin: 0pt, header: none, footer: none, {
  metadata("i|p|" + id)
  place(top + left, dx: -${num(p.bleed)}mm, dy: -${num(p.bleed)}mm,
    image(path, width: ${num(p.width + 2 * p.bleed)}mm, height: ${num(p.height + 2 * p.bleed)}mm, fit: "cover"))
})
// Padding pages (see padTo) and vakat pages stay blank: no running head, no folio.
#let opt-padding(n) = {
  let end = query(<opt-content-end>)
  if end.len() > 0 and n > end.first().location().page() { return true }
  let before = query(<opt-vakat-before>)
  let after = query(<opt-vakat-after>)
  range(calc.min(before.len(), after.len())).any(i => {
    let a = after.at(i).location().page()
    a - before.at(i).location().page() == 2 and a - 1 == n
  })
}
#show heading.where(level: 1): none
#set document(title: ${str(title)})
// Black text as pure K for print (the base colour).
#set text(font: opt-font, size: ${num(text.size)}pt, hyphenate: true, fill: opt-color-base, top-edge: ${PRINT_TOP_EDGE_EM}em, bottom-edge: "baseline")
#set par(justify: true, leading: ${num(Math.max(0, text.leading - PRINT_TOP_EDGE_EM))}em, spacing: ${num(text.spacing)}pt)
#set page(
  width: ${num(p.width)}mm, height: ${num(p.height)}mm, bleed: ${num(p.bleed + slug)}mm,${slug ? `
  foreground: ${cropMarksCode(p.width, p.height, p.bleed, [], p.bleed + slug)},` : ""}
  margin: (inside: ${num(p.marginInside)}mm, outside: ${num(p.marginOutside)}mm, top: ${num(p.marginTop)}mm, bottom: ${num(p.marginBottom)}mm),
  header: context {
    let n = here().page()
    let before = query(heading.where(level: 1).before(here()))
    if ${p.runningHead} and not opt-padding(n) and before.len() > 0 and query(heading.where(level: 1)).filter(h => h.location().page() == n).len() == 0 {
      set text(size: 0.8em, fill: opt-color-accent)
      align(if calc.odd(n) { right } else { left }, before.last().body)
    }
  },
  footer: context {
    let n = here().page()
    // None before the first Prayer's title: the contents may take more than a page.
    let first = query(heading.where(level: 1))
    if ${p.folio !== "none"} and not opt-padding(n) and first.len() > 0 and n >= first.first().location().page() {
      set text(size: 0.85em)
      align(${folioAlign}, counter(page).display())
    }
  },
)
`;

  const b = num(p.bleed);
  const coverPage = (side: "front" | "back") =>
    `#page(margin: 0pt, header: none, footer: none)[#metadata("c|${side}")#opt-cover-fill(-${b}, ${num(p.width + 2 * p.bleed)})#opt-cover-${side}(${b}, ${b})]`;
  const insidePage = `#page(header: none, footer: none)[#metadata("c|inside")]`;
  const front = [
    coverPages ? coverPage("front") : "",
    insideBlank ? insidePage : "",
    p.titlePage
      ? `#align(center + horizon)[
  #text(size: 2.2em, fill: opt-color-accent, ${str(title)})
  ${options.subtitle ? `#v(1em) #text(size: 1.1em, ${str(options.subtitle)})` : ""}
]
#pagebreak()`
      : "",
    // The title is set by hand: the show rule above hides level 1 headings, the outline's own too.
    p.contents && p.contentsTitle.trim()
      ? `#block(width: 100%, below: ${num(2 * text.size)}pt, align(center, text(size: 1.4em, fill: opt-color-accent, ${str(p.contentsTitle)})))`
      : "",
    p.contents ? `#outline(title: none, depth: 1)` : "",
  ]
    .filter(Boolean)
    .join("\n");

  // The back cover pages count, so they end the last sheet.
  const pad = padTo
    ? `
#metadata("opt-content-end") <opt-content-end>
#context {
  // Measured before the padding, so the padding cannot move it.
  let n = locate(<opt-content-end>).page()
  let target = calc.ceil((n + ${backPages}) / ${padTo}) * ${padTo}
  for _ in range(target - n - ${backPages}) { pagebreak(); hide[.] }
}
${insideBlank ? insidePage : ""}
${coverPages ? coverPage("back") : ""}
`
    : "";

  const first = options.prayers[0];
  const placed = first ? placeInserts(options.layout?.inserts, first.structure.map((b) => b.id)) : null;
  const body = options.prayers
    .map((prayer, i) => prayerMarkup(prayer, columns, options.styles, print, names, i === 0 ? placed : null, files))
    .filter(Boolean)
    .join("\n");

  let offset = 0;
  return {
    source: `${preamble}${front ? `${front}\n` : ""}${body}\n${pad}`,
    geometry: {
      pageWidth: p.width * MM,
      pageHeight: p.height * MM,
      // What the pages show around the trim: the bleed and any crop mark room.
      bleed: (p.bleed + slug) * MM,
      marginInside: p.marginInside * MM,
      marginOutside: p.marginOutside * MM,
      marginTop: p.marginTop * MM,
      marginBottom: p.marginBottom * MM,
      columns: widths.map((width, i) => {
        const col = {
          offset,
          width,
          font: columnFonts[i] ?? bodyFont,
          lang: columns[i]?.lang ?? "",
          scale: columns[i] ? print.language(columns[i].lang).scale : 1,
        };
        offset += width + gap;
        return col;
      }),
      baseSize: text.size,
      linePitch: text.size * text.leading,
      font: bodyFont,
    },
    kinds,
    print,
    files,
    orphans: placed?.orphans.map((i) => i.id) ?? [],
    cover,
    slug: slug * MM,
  };
}

export type PrintCoverSheet = {
  source: string;
  /** Files the source reads (cover images): engine path → data URL. */
  files: Record<string, string>;
  /** Spine width in mm (0 for a booklet). */
  spine: number;
  /** Room for crop marks outside the bleed, pt (0 without marks): the PDF's BleedBox leaves it out. */
  slug: number;
  cover: CoverSettings;
};

/**
 * The cover as a sheet of its own: back · spine · front, with bleed and,
 * if chosen, crop marks. `pages`: the book's page count (spine width).
 */
export function buildPrintCover(options: PrintBookOptions & { pages: number }): PrintCoverSheet {
  const print = resolvePrint(options.layout, options.styles);
  const { page: p } = print;
  const title = options.title ?? options.prayers[0]?.variants[0]?.title ?? "";
  const cover = resolveCover(options.layout?.cover, { title });
  const lang = options.columns[0]?.lang ?? "";
  const files: Record<string, string> = {};
  const spine = spineWidthMm(cover, options.pages);
  const width = 2 * p.width + spine;
  const slug = cover.cropMarks ? cropSlugMm(p.bleed) : 0;
  const colorLets = Object.entries(print.colors).map(([id, c]) => `#let ${colorName(id)} = ${colorMarkup(c)}`);
  const source = `// Generated by @orthodox-prayer-toolkit/core buildPrintCover.
${colorLets.join("\n")}
#let opt-font = ${str(print.language(lang).font)}
${coverDefs(cover, options.layout?.cover, coverOptions(print, lang, files))}
#set document(title: ${str(cover.title)})
#set text(font: opt-font, fill: opt-color-base)
#set page(width: ${num(width)}mm, height: ${num(p.height)}mm, bleed: ${num(p.bleed + slug)}mm, margin: 0pt)
#metadata("c|sheet")
#opt-cover-fill(-${num(p.bleed)}, ${num(width + 2 * p.bleed)})
#place(top + left, opt-cover-back(${num(p.bleed)}, 0))
#place(top + left, dx: ${num(p.width)}mm, opt-cover-spine(${num(spine)}))
#place(top + left, dx: ${num(p.width + spine)}mm, opt-cover-front(0, ${num(p.bleed)}))
${cover.cropMarks ? `#${cropMarksCode(width, p.height, p.bleed, spine > 0 ? [p.width, p.width + spine] : [p.width])}` : ""}
`;
  return { source, files, spine, slug: slug * MM, cover };
}
