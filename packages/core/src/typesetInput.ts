/**
 * How a Kind looks in a column, for the typesetting kernel
 * (`native/crates/prayer-typeset`; its `input.rs` mirrors these types).
 *
 * Core resolves the Kind styles, fonts and writing direction. The kernel's
 * `compose` alone turns text runs plus such a style into a paragraph (notes,
 * initial, speaker room), for the editor and for pages. Colours are keys
 * ("base", "accent"); the shell gives them a value per theme. Lengths are in
 * one unit of the caller's choice (the editor: CSS px).
 */
import { DEFAULT_PRINT_FONTS } from "./prayerLayout.js";
import { kindSizeFactor, kindWeight } from "./printProps.js";
import { resolveBlockDir, type TextDir } from "./resolveDir.js";
import { FALLBACK_KIND_STYLE } from "./resolveStyles.js";
import type { StyleMap } from "./types.js";

export type TypesetAlign = "start" | "center" | "end" | "justify";
export type TypesetCaps = "none" | "upper" | "small";

/** A piece of a paragraph in one style. */
export type TypesetRun = {
  /** As in the Prayer; "\n" ends a line of a verse. */
  text: string;
  weight: number;
  italic: boolean;
  /** Colour key. */
  color: string;
  tracking: number;
  caps: TypesetCaps;
  /** Set but not part of the Block's text: it has no offsets. */
  decoration?: true;
  /** Hyphenation points the kernel cannot find itself, offsets into `text`. */
  breaks?: number[];
};

/**
 * Where the first baseline lies and how high a paragraph is.
 * `centered`: each line is `pitch` high with the font centred in it (CSS).
 * `edge`: the first baseline is `top` em below the paragraph's top and the
 * paragraph ends at its last baseline (print).
 */
export type TypesetLineBox = { mode: "centered" } | { mode: "edge"; top: number };

/** One Block in one Variant column: a paragraph. */
export type TypesetCell = {
  lang: string;
  dir: TextDir;
  font: string;
  /** Tried in this order when `font` lacks a character. */
  fallbackFonts: string[];
  size: number;
  /** Baseline to baseline. */
  pitch: number;
  lineBox: TypesetLineBox;
  align: TypesetAlign;
  /**
   * How narrow a justified line may squeeze its spaces, as a share of their
   * natural width; absent: the kernel's print rule (two thirds).
   */
  minSpace?: number;
  /**
   * Justified lines take what fits, as a browser breaks them; else they are
   * chosen together. Ragged lines always take what fits.
   */
  firstFit?: boolean;
  firstIndent: number;
  /** Indent of all lines on the start side. */
  indent: number;
  hyphenate: boolean;
  /** Punctuation and hyphens at a line end may stand outside the column. */
  hangingPunctuation: boolean;
  runs: TypesetRun[];
};

/** Reading settings of one Variant: font and size in percent. */
export type EditorVariantFont = { family?: string; size?: number };

export type EditorTypesetOptions = {
  styles: StyleMap;
  /** Editor text size in px (Kind sizes are rem of it). */
  baseSize?: number;
  /** Line height as a factor of the size. */
  lineHeight?: number;
  /** Letter spacing in em. */
  tracking?: number;
  /** By `lang/variant`. */
  fonts?: Record<string, EditorVariantFont>;
};

export const EDITOR_BASE_SIZE = 16;
export const EDITOR_LINE_HEIGHT = 1.55;
export const EDITOR_TRACKING = -0.01;
export const EDITOR_FONT = "Source Serif 4";

/** The pill (19 px at least) plus its margin; longer labels grow with it. */
export const editorSpeakerInset = (label: string) => Math.max(19, 12 + Array.from(label).length * 7) + 8;

const styleColor = (value: string | undefined) => (value === "accent" ? "accent" : "base");

/** How one Kind looks in one column, whatever the cell says. */
export type EditorCellStyle = Omit<TypesetCell, "runs" | "firstIndent"> & {
  /** The style of plain text; notes and the initial only change its colour. */
  run: Omit<TypesetRun, "text" | "breaks">;
  noteColor: string;
  /** Colour of the first letter; null: the Kind has no initial. */
  initialColor: string | null;
  marker?: "indicate";
};

/**
 * The look of `kind` in the column of `variant`. The editor surface sets the
 * text it holds with this while the user types.
 */
export function editorCellStyle(
  variant: { lang: string; variant: string; rtl?: boolean },
  kind: string,
  options: EditorTypesetOptions,
): EditorCellStyle {
  const baseSize = options.baseSize ?? EDITOR_BASE_SIZE;
  const style = options.styles[kind] ?? FALLBACK_KIND_STYLE;
  const reading = options.fonts?.[`${variant.lang}/${variant.variant}`];
  const size = baseSize * kindSizeFactor(style.fontSize) * ((reading?.size ?? 100) / 100);
  const language = variant.lang.toLowerCase().split(/[-_]/)[0] ?? "";
  const font = reading?.family ?? DEFAULT_PRINT_FONTS[language] ?? EDITOR_FONT;
  const align = style.textAlign === "center" || style.textAlign === "justify" ? style.textAlign : "start";
  return {
    lang: variant.lang,
    dir: resolveBlockDir(variant, kind, options.styles),
    font,
    fallbackFonts: font === EDITOR_FONT ? [] : [EDITOR_FONT],
    size,
    pitch: size * (options.lineHeight ?? EDITOR_LINE_HEIGHT),
    lineBox: { mode: "centered" },
    align,
    // As the editor today, so spaces only ever widen.
    firstFit: true,
    indent: 0,
    // As the editor today: whole words wrap, no hyphenation.
    hyphenate: false,
    hangingPunctuation: false,
    run: {
      weight: Number(kindWeight(style.fontWeight)),
      italic: style.fontStyle === "italic",
      color: styleColor(style.color),
      tracking: (options.tracking ?? EDITOR_TRACKING) * size,
      caps: "none",
    },
    noteColor: styleColor(options.styles.annotation?.color ?? FALLBACK_KIND_STYLE.color),
    initialColor: style.initialCap === "true" ? "accent" : null,
    ...(style.indicate === "true" ? { marker: "indicate" as const } : {}),
  };
}
