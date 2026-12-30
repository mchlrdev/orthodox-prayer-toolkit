/**
 * Resolved print input of the native typesetting kernel
 * (`native/crates/prayer-typeset`, PDF by `prayer-pdf`): what `editorCellStyle`
 * is for the editor. It turns a Prayer layout and the Kind styles into pages,
 * columns, rows and looks. The text rules (initial, notes, speaker label) are the
 * kernel's; hyphenation points for languages it has no patterns for come from
 * here. Lengths are in pt, colours are ids of the layout's palette.
 */
import { hyphenationBreaks } from "./hyphenate.js";
import { resolveSpeakerLabel } from "./speakers.js";
import { resolveBlockDir, type TextDir } from "./resolveDir.js";
import { toRuns, type InlineContent } from "./textRuns.js";
import { layoutForBlock, resolvePrint, type PrayerLayout, type PrintColor, type ResolvedPrint } from "./prayerLayout.js";
import { dataUrlPixelSize, isVectorImage, placeInserts, resolveInsert, type InsertSettings, type PrintInsert } from "./printInserts.js";
import { printCoverInput, type PrintCoverInput } from "./printCoverInput.js";
import { plainLook, PRINT_TOP_EDGE_EM } from "./printLook.js";
import type { PageSettings } from "./printProps.js";
import type { TypesetAlign, TypesetCaps, TypesetLineBox } from "./typesetInput.js";
import type { Block, Prayer, StyleMap, VariantMeta, VariantRef } from "./types.js";

export type PrintColumn = VariantRef;

const MM = 72 / 25.4;
/** Fewest lines a break leaves at the foot and head of a page. */
const WIDOWS = 2;
const ORPHANS = 2;

export type PrintRunStyle = {
  weight: number;
  italic: boolean;
  color: string;
  /** pt */
  tracking: number;
  caps: TypesetCaps;
};

/** The look of one Kind in one column (the kernel's `Look`). */
export type PrintCellStyle = {
  lang: string;
  dir: TextDir;
  font: string;
  fallbackFonts: string[];
  size: number;
  pitch: number;
  lineBox: TypesetLineBox;
  align: TypesetAlign;
  firstIndent: number;
  indent: number;
  hyphenate: boolean;
  hangingPunctuation: boolean;
  run: PrintRunStyle;
  note: PrintRunStyle;
  speaker: PrintRunStyle;
  initialColor: string | null;
};

/** Space around a row and how it may fall on pages. */
export type PrintRowStyle = {
  before: number;
  after: number;
  keepWithNext: boolean;
  keepTogether: boolean;
  breakBefore: "none" | "page" | "right";
};

export type PrintSpan = { text: string; note?: true; breaks?: number[] };

export type PrintCellInput = {
  look: PrintCellStyle;
  /** The text; "\n" ends a verse line. */
  spans: PrintSpan[];
  /** Printed before the text, in every column. */
  speaker?: string;
};

/** An image in a box row. */
export type PrintImage = {
  /** `data:<mime>;base64,…` */
  data: string;
  placement: InsertSettings["placement"];
  column: InsertSettings["column"];
  align: InsertSettings["align"];
  /** pt; the box is as high as the image at this width. */
  width: number;
  /** 0 for a vector picture: the kernel reads its size, and keeps it under `maxHeight`. */
  height: number;
  maxHeight: number;
};

export type PrintRowInput = PrintRowStyle & {
  /** The Block id, an insert id, or `@title`. */
  id: string;
  /** One per column; null: the column shows nothing. */
  cells: (PrintCellInput | null)[];
  /** A box without text: an image or a blank page. */
  height?: number;
  image?: PrintImage;
  /** A page of its own, without running head and page number. */
  bare?: true;
  /** A bookmark: 1 the Prayer's title, 2 a heading, 3 a subheading. */
  heading?: 1 | 2 | 3;
};

/** What a book has around its rows, sized from the body text. */
export type PrintFurniture = {
  /** Running head in the top margin, at the outside. */
  head: PrintCellStyle;
  /** Page number in the bottom margin. */
  folio: PrintCellStyle;
  titlePage: PrintCellStyle;
  contents: PrintCellStyle;
  /** Above the contents' entries. */
  contentsTitle: PrintCellStyle;
};

export type PrintPageSpec = {
  width: number;
  height: number;
  marginTop: number;
  marginBottom: number;
  marginInside: number;
  marginOutside: number;
  widows: number;
  orphans: number;
  first: number;
};

export type PrintColumnBox = { x: number; width: number };

/** One Prayer resolved for print. */
export type PrintDocumentInput = {
  /** The Prayer's title in the first column shown: running head, contents, bookmark. */
  title: string;
  page: PrintPageSpec;
  columns: PrintColumnBox[];
  colors: Record<string, PrintColor>;
  /** `page`: the layout's settings (bleed, head, folio, title page, contents, padding). */
  settings: PageSettings;
  rows: PrintRowInput[];
  furniture: PrintFurniture;
  /** Images that cannot be set yet (SVG, PDF) and inserts without their Block. */
  problems: string[];
  /** Page breaks of the layout: the row each one follows, to show and pick it. */
  breaks: { id: string; after: string }[];
  /** Front, back and spine; null: none. */
  cover: PrintCoverInput | null;
};

export type PrintStyleOptions = {
  print: ResolvedPrint;
  styles: StyleMap;
  /** Tried when a Kind's font lacks a character: the body font. */
  fallbackFont?: string;
};

/** The look of `kind` (also `@title`) in the column of `variant`. */
export function printCellStyle(
  variant: { lang: string; variant: string; rtl?: boolean },
  kind: string,
  options: PrintStyleOptions,
): PrintCellStyle {
  const { print } = options;
  const k = print.kind(kind);
  const size = k.size * print.language(variant.lang).scale;
  const font = print.kindFont(kind, variant.lang);
  const fallback = options.fallbackFont;
  // Notes and speakers keep the cell's size and font; capitals of the cell apply to them too.
  const inline = (id: "@note" | "@speaker"): PrintRunStyle => {
    const s = print.kind(id);
    return {
      weight: Number(s.weight),
      italic: s.italic,
      color: s.color,
      tracking: s.tracking * size,
      caps: s.caps === "none" ? k.caps : s.caps,
    };
  };
  return {
    lang: variant.lang,
    dir: resolveBlockDir(variant, kind, options.styles),
    font,
    fallbackFonts: fallback && fallback !== font ? [fallback] : [],
    size,
    pitch: size * Math.max(k.leading, PRINT_TOP_EDGE_EM),
    lineBox: { mode: "edge", top: PRINT_TOP_EDGE_EM },
    align: k.align,
    firstIndent: k.firstIndent * size,
    indent: k.indent * MM,
    hyphenate: k.hyphenate,
    hangingPunctuation: true,
    run: { weight: Number(k.weight), italic: k.italic, color: k.color, tracking: k.tracking * size, caps: k.caps },
    note: inline("@note"),
    speaker: inline("@speaker"),
    initialColor: k.initial && !kind.startsWith("@") ? "accent" : null,
  };
}

export function printRowStyle(kind: string, print: ResolvedPrint): PrintRowStyle {
  const k = print.kind(kind);
  return {
    before: k.spaceBefore,
    after: k.spaceAfter,
    keepWithNext: k.keepWithNext,
    keepTogether: k.keepTogether,
    breakBefore: k.breakBefore,
  };
}

export function printPageSpec(print: ResolvedPrint): PrintPageSpec {
  const p = print.page;
  return {
    width: p.width * MM,
    height: p.height * MM,
    marginTop: p.marginTop * MM,
    marginBottom: p.marginBottom * MM,
    marginInside: p.marginInside * MM,
    marginOutside: p.marginOutside * MM,
    widows: WIDOWS,
    orphans: ORPHANS,
    first: 1,
  };
}

/** One or two columns across the text area, from its left edge. */
export function printColumnBoxes(print: ResolvedPrint, count: number): PrintColumnBox[] {
  const p = print.page;
  const text = (p.width - p.marginInside - p.marginOutside) * MM;
  if (count < 2) return [{ x: 0, width: text }];
  const gap = p.columnGap * MM;
  const first = ((text - gap) * p.columnSplit) / 100;
  return [
    { x: 0, width: first },
    { x: first + gap, width: text - gap - first },
  ];
}

const HEADING_LEVELS: Record<string, 2 | 3> = { heading: 2, subheading: 3 };

function printFurniture(print: ResolvedPrint, lang: string): PrintFurniture {
  const font = print.language(lang).font;
  const look = (factor: number, color: string) =>
    plainLook({ lang, font, size: print.text.size * factor, color, leading: print.text.leading });
  return {
    head: look(0.8, "accent"),
    folio: look(0.85, "base"),
    titlePage: look(2.2, "accent"),
    contents: look(1, "base"),
    contentsTitle: look(1.4, "accent"),
  };
}

function spansOf(lines: InlineContent[], lang: string, hyphenate: boolean): PrintSpan[] {
  const spans: PrintSpan[] = [];
  lines.forEach((line, i) => {
    if (i > 0) spans.push({ text: "\n" });
    for (const run of toRuns(line)) {
      const breaks = hyphenate ? hyphenationBreaks(run.v, lang) : [];
      spans.push({
        text: run.v,
        ...(run.t === "note" ? { note: true as const } : {}),
        ...(breaks.length > 0 ? { breaks } : {}),
      });
    }
  });
  return spans;
}

const PAGE_BREAK = { none: 0, page: 1, right: 2 } as const;

/**
 * Block rows of earlier calls, by Block id. A row is the same object again
 * while its Block, the Prayer's Variants and its Kind's look are unchanged, so
 * a view can send only the rows that are new.
 */
export type PrintRowCache = Map<string, { block: Block; variants: Prayer["variants"]; kind: string; row: PrintRowInput }>;

export type PrintDocumentOptions = {
  /** One column per Variant, left to right (1 or 2). */
  columns: PrintColumn[];
  styles: StyleMap;
  layout?: PrayerLayout;
  cache?: PrintRowCache;
};

/** A Prayer with its title and the layout's inserts, resolved for the kernel. */
export function printDocumentInput(prayer: Prayer, options: PrintDocumentOptions): PrintDocumentInput {
  const { styles, layout } = options;
  const print = resolvePrint(layout, styles);
  const shown = options.columns.slice(0, 2);
  const metas: (VariantMeta | null)[] = shown.map(
    (c) => prayer.variants.find((v) => v.lang === c.lang && v.variant === c.variant) ?? null,
  );
  const page = printPageSpec(print);
  const columns = printColumnBoxes(print, shown.length);
  const fallbackFont = print.language(shown[0]?.lang ?? "").font;
  const textWidth = page.width - page.marginInside - page.marginOutside;
  const textHeight = page.height - page.marginTop - page.marginBottom;
  const rows: PrintRowInput[] = [];
  const problems: string[] = [];
  const breaks: PrintDocumentInput["breaks"] = [];
  /** A page break an insert asks of the next row. */
  let pending: PrintRowStyle["breakBefore"] = "none";
  const push = (row: PrintRowInput) => {
    // A new object: the row may be a cached one.
    rows.push(PAGE_BREAK[pending] > PAGE_BREAK[row.breakBefore] ? { ...row, breakBefore: pending } : row);
    pending = "none";
  };

  /** The looks of one Kind per column and its row rules. */
  const looksOf = (kind: string, print: ResolvedPrint) => {
    const row = printRowStyle(kind, print);
    const looks = metas.map((meta) => (meta ? printCellStyle(meta, kind, { print, styles, fallbackFont }) : null));
    return { row, looks, key: options.cache ? JSON.stringify([row, looks, shown.map(({ lang, variant }) => [lang, variant])]) : "" };
  };
  // Resolved once per Kind; a Block with its own override has its own.
  const kinds = new Map<string, ReturnType<typeof looksOf>>();
  const kindOf = (kind: string) => {
    let known = kinds.get(kind);
    if (!known) kinds.set(kind, (known = looksOf(kind, print)));
    return known;
  };
  const lookOf = (block: Block) =>
    layout?.blocks?.[block.id]?.on
      ? looksOf(block.kind, resolvePrint(layoutForBlock(layout, block.id, block.kind), styles))
      : kindOf(block.kind);

  const cell = (look: PrintCellStyle, lines: InlineContent[], speaker?: string): PrintCellInput => ({
    look,
    spans: spansOf(lines, look.lang, look.hyphenate),
    ...(speaker !== undefined ? { speaker } : {}),
  });

  const blockRow = (block: Block): PrintRowInput => {
    const kind = lookOf(block);
    const known = options.cache?.get(block.id);
    if (known && known.block === block && known.variants === prayer.variants && known.kind === kind.key) return known.row;
    const row: PrintRowInput = {
      id: block.id,
      ...kind.row,
      ...(HEADING_LEVELS[block.kind] ? { heading: HEADING_LEVELS[block.kind] } : {}),
      cells: metas.map((meta, i) => {
        if (!meta) return null;
        const t = block.translations.find((x) => x.lang === meta.lang && x.variant === meta.variant);
        const lines = t?.lines && t.lines.length > 0 ? t.lines : t?.text !== undefined ? [t.text] : [];
        const speaker = block.speaker !== undefined ? resolveSpeakerLabel(prayer, meta, block.speaker, "short") : undefined;
        return cell(kind.looks[i]!, lines, speaker);
      }),
    };
    options.cache?.set(block.id, { block, variants: prayer.variants, kind: kind.key, row });
    return row;
  };

  const insert = (item: PrintInsert) => {
    const v = resolveInsert(item);
    const box = (height: number, extra: Partial<PrintRowInput>): PrintRowInput => ({
      id: item.id,
      before: 0,
      after: 0,
      keepWithNext: false,
      keepTogether: true,
      breakBefore: "none",
      cells: [],
      height,
      ...extra,
    });
    if (item.type === "pageBreak") {
      const before = rows[rows.length - 1];
      if (before) breaks.push({ id: item.id, after: before.id });
      pending = v.to === "right" || pending === "right" ? "right" : "page";
      return;
    }
    if (item.type === "blankPage") {
      push(box(textHeight, { breakBefore: "page", bare: true }));
      pending = "page";
      return;
    }
    const vector = item.data ? isVectorImage(item.data) : false;
    const pixels = item.data && !vector ? dataUrlPixelSize(item.data) : null;
    if (!item.data || (!vector && (!pixels || pixels.width <= 0 || pixels.height <= 0))) {
      problems.push(`Image ${item.id} cannot be set`);
      return;
    }
    const column = columns.length === 2 && v.column !== "all" ? columns[v.column === "first" ? 0 : 1] : undefined;
    const ratio = pixels ? pixels.height / pixels.width : 0;
    // Never higher than the text area.
    let width = ((column?.width ?? textWidth) * v.width) / 100;
    if (ratio > 0) width = Math.min(width, textHeight / ratio);
    const image: PrintImage = {
      data: item.data,
      placement: v.placement,
      column: column ? v.column : "all",
      align: v.align,
      width,
      height: width * ratio,
      maxHeight: textHeight,
    };
    if (v.placement === "flow") {
      push(box(image.height, { before: v.spaceBefore, after: v.spaceAfter, keepWithNext: v.keepWithNext, image }));
    } else {
      push(box(textHeight, { breakBefore: "page", bare: true, image }));
      pending = "page";
    }
  };

  const present = metas.filter((m): m is VariantMeta => m !== null);
  if (present.length > 0) {
    const title = kindOf("@title");
    push({
      id: "@title",
      ...title.row,
      breakBefore: "page",
      heading: 1,
      cells: metas.map((meta, i) => (meta ? cell(title.looks[i]!, [meta.title]) : null)),
    });
    const placed = placeInserts(layout?.inserts, prayer.structure.map((b) => b.id));
    placed.after.get(null)?.forEach(insert);
    for (const block of prayer.structure) {
      push(blockRow(block));
      placed.after.get(block.id)?.forEach(insert);
    }
    for (const orphan of placed.orphans) {
      problems.push(`Insert ${orphan.id} lost its block; it is set at the end`);
      insert(orphan);
    }
  }

  const cover = printCoverInput(layout, print, prayer.variants[0]?.title ?? "", present[0]?.lang ?? "");
  problems.push(...cover.problems);

  return {
    title: present[0]?.title ?? "",
    page,
    columns,
    colors: { ...print.colors, ...cover.colors },
    settings: print.page,
    rows,
    furniture: printFurniture(print, present[0]?.lang ?? ""),
    problems,
    breaks,
    cover: cover.cover,
  };
}
