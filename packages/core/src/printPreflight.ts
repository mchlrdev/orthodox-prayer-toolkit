/**
 * Checks before printing that Typst itself does not make: images that are
 * too coarse for the width they print at. The print view lists what it finds
 * above the pages; the settings pane shows the same per image.
 */
import { resolvePrint, type PrayerLayout, type ResolvedPrint } from "./prayerLayout.js";
import type { PrintColor } from "./prayerLayout.js";
import { dataUrlPixelSize, MIN_PRINT_DPI, resolveInsert, type InsertSettings } from "./printInserts.js";
import { resolveCover, type CoverSettings } from "./printCover.js";

const MM_PER_INCH = 25.4;

/** Printed width of an insert image in mm (before it may shrink to fit the page height). */
export function insertImageWidthMm(v: InsertSettings, print: ResolvedPrint, columns: number): number {
  const p = print.page;
  if (v.placement === "bleed") return p.width + 2 * p.bleed;
  const text = p.width - p.marginInside - p.marginOutside;
  const room =
    v.placement === "flow" && columns === 2 && v.column !== "all"
      ? ((text - p.columnGap) * (v.column === "first" ? p.columnSplit : 100 - p.columnSplit)) / 100
      : text;
  return (room * v.width) / 100;
}

/** Printed width of a cover image in mm. */
export function coverImageWidthMm(side: "front" | "back", c: CoverSettings, print: ResolvedPrint): number {
  const p = print.page;
  const room = p.width - 2 * c.margin;
  if (side === "front") return c.frontImagePlacement === "bleed" ? p.width + 2 * p.bleed : (room * c.frontImageWidth) / 100;
  return (room * c.backImageWidth) / 100;
}

/** Effective resolution of an image (data URL) printed `widthMm` wide; null when unknown. */
export function imageDpi(data: string, widthMm: number): number | null {
  const pixels = dataUrlPixelSize(data);
  return pixels && widthMm > 0 ? Math.round(pixels.width / (widthMm / MM_PER_INCH)) : null;
}

export type PreflightImage = {
  /** Insert id, or `cover:front` / `cover:back`. */
  id: string;
  dpi: number;
};

/** Images of the layout below `MIN_PRINT_DPI` at their printed width (a cover only when it prints). */
export function lowResolutionImages(
  layout: PrayerLayout,
  print: ResolvedPrint,
  columns: number,
  title: string,
): PreflightImage[] {
  const out: PreflightImage[] = [];
  for (const insert of layout.inserts ?? []) {
    if (insert.type !== "image" || !insert.data) continue;
    const dpi = imageDpi(insert.data, insertImageWidthMm(resolveInsert(insert), print, columns));
    if (dpi !== null && dpi < MIN_PRINT_DPI) out.push({ id: insert.id, dpi });
  }
  const cover = resolveCover(layout.cover, { title });
  if (cover.mode !== "none") {
    for (const side of ["front", "back"] as const) {
      const image = side === "front" ? layout.cover?.frontImage : layout.cover?.backImage;
      if (!image) continue;
      const dpi = imageDpi(image.data, coverImageWidthMm(side, cover, print));
      if (dpi !== null && dpi < MIN_PRINT_DPI) out.push({ id: `cover:${side}`, dpi });
    }
  }
  return out;
}

/** Relative luminance (0–1) of a CMYK colour as it roughly looks on paper; "none" is the paper. */
function luminance(color: PrintColor | undefined): number {
  if (!color) return 1;
  const [c, m, y, k] = color.cmyk.map((v) => v / 100) as [number, number, number, number];
  const lin = (v: number) => {
    const x = (1 - v) * (1 - k);
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c) + 0.7152 * lin(m) + 0.0722 * lin(y);
}

/** Contrast below which a cover title is hard to read on its background. */
export const MIN_TITLE_CONTRAST = 3;

/** The cover title is hard to read on the cover's background (or not seen at all). */
export function coverTitleHidden(layout: PrayerLayout, title: string): boolean {
  const cover = resolveCover(layout.cover, { title });
  if (cover.mode === "none" || cover.title.trim() === "") return false;
  const colors = resolvePrint(layout, {}).colors;
  const a = luminance(cover.titleColor === "none" ? undefined : colors[cover.titleColor]);
  const b = luminance(cover.background === "none" ? undefined : colors[cover.background]);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < MIN_TITLE_CONTRAST;
}
