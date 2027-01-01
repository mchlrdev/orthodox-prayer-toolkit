import { parseVariantKey } from "./variant";

/**
 * Reading settings for the editor only (App settings, this computer): how wide
 * a column gets and which font and size each Variant shows in. Never in the
 * Prayer JSON, styles.json or an export.
 */

/**
 * Maximum column width in em of the editor text size, so the line length
 * stays when the text grows. `COLUMN_WIDTH_MAX` means no limit.
 */
export type ColumnWidth = number;

export const COLUMN_WIDTH_MIN = 20;
export const COLUMN_WIDTH_MAX = 100;
export const COLUMN_WIDTH_STEP = 2;
export const DEFAULT_COLUMN_WIDTH: ColumnWidth = 44;

/** The three steps before the slider (0.4.1). */
const OLD_COLUMN_WIDTHS: Record<string, number> = { narrow: 32, medium: 44, wide: 64 };

/** A stored width, clamped; the old named steps become their em value. */
export function readColumnWidth(value: unknown): ColumnWidth {
  const n = typeof value === "string" ? OLD_COLUMN_WIDTHS[value] : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return DEFAULT_COLUMN_WIDTH;
  return Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, Math.round(n)));
}

export function isUnlimitedColumnWidth(width: ColumnWidth): boolean {
  return width >= COLUMN_WIDTH_MAX;
}

/** Shown beside the slider: an em is about two letters of running text. */
export function columnWidthLabel(width: ColumnWidth): string {
  return isUnlimitedColumnWidth(width) ? "No limit" : `≈ ${width * 2} letters`;
}

export type VariantFont = {
  /** Font installed on this computer; none = the Prayer font. */
  family?: string;
  /** Size in percent of the editor text size. */
  size: number;
};

/** By `variantKey`; matched exactly against the Variants of the Prayer on screen. */
export type VariantFonts = Record<string, VariantFont>;

export const VARIANT_FONT_SIZE_MIN = 50;
export const VARIANT_FONT_SIZE_MAX = 250;

function clampSize(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 100;
  return Math.min(VARIANT_FONT_SIZE_MAX, Math.max(VARIANT_FONT_SIZE_MIN, Math.round(n)));
}

/** What localStorage holds, without anything broken. */
export function readVariantFonts(value: unknown): VariantFonts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const fonts: VariantFonts = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!parseVariantKey(key) || !raw || typeof raw !== "object") continue;
    const { family, size } = raw as { family?: unknown; size?: unknown };
    fonts[key] = {
      ...(typeof family === "string" && family.trim() ? { family: family.trim() } : {}),
      size: clampSize(size),
    };
  }
  return fonts;
}
