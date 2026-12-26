/**
 * What both apps do with recognised text: a scan is drawn and recognised by
 * the app, then these put the pages into the shape `ocrLayout.ts` reads.
 */

import type { OcrLine, OcrPage } from "./ocrLayout.ts";

export type ScanOptions = {
  id?: string;
  name?: string;
  /** Tesseract language codes ("deu", "rus"). */
  languages: string[];
  /** 0–1 over all pages. */
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
};

export class ScanCancelled extends Error {
  constructor() {
    super("Cancelled");
    this.name = "ScanCancelled";
  }
}

/**
 * The Church Slavonic pack writes a dash between syllables, and a word broken
 * at the line end, as "_": made a hyphen, so the layout rejoins broken words.
 */
export function slavonicDashes<T extends { text: string; words: Array<{ text: string }> }>(line: T): T {
  const dash = (text: string) => text.replace(/_/g, "-");
  return { ...line, text: dash(line.text), words: line.words.map((w) => ({ ...w, text: dash(w.text) })) };
}

function scaleBox<T extends { x0: number; y0: number; x1: number; y1: number }>(b: T, k: number): T {
  return { ...b, x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k };
}

/**
 * A page of a PDF, recognised from a picture at `scale` pixels per point, in
 * points (the areas of any PDF Source).
 */
export function pdfPointsPage(
  page: number,
  size: { width: number; height: number },
  scale: number,
  lines: OcrLine[],
): OcrPage {
  const k = 1 / scale;
  return {
    page,
    width: size.width,
    height: size.height,
    lines: lines.map((l) => ({
      ...l,
      bbox: scaleBox(l.bbox, k),
      baseline: scaleBox(l.baseline, k),
      rowHeight: (l.rowHeight ?? 0) * k,
      words: l.words.map((w) => ({ ...w, bbox: scaleBox(w.bbox, k) })),
    })),
  };
}
