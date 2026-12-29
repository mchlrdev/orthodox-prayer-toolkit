/**
 * Print view geometry: where Typst put each Block cell, from the markers
 * `buildPrintBook` writes around every cell. Pure functions of the engine's
 * anchors and {@link PrintLayoutGeometry}; the app only turns them into px.
 */
import { parsePrintAnchorKey, type PrintLayoutGeometry } from "./printBook.js";

/** A marker as the engine reports it (pt from the trim box's top-left). */
export type PrintAnchor = { value: string; page: number; x: number; y: number };

/**
 * One rectangle of a Block cell on one page, in pt from the trim box.
 * `lines` is the number of text lines Typst set in it, when known.
 */
export type PrintCellRect = { page: number; x: number; y: number; w: number; h: number; lines?: number };

/** What the engine reports per page: text run starts as `[x, y, x, y, …]`. */
export type PrintPageLines = { lines: number[] };

/** Distinct baselines of text runs that start inside `rect`. */
function linesIn(page: PrintPageLines | undefined, rect: PrintCellRect): number | undefined {
  if (!page) return undefined;
  const baselines = new Set<number>();
  for (let i = 0; i + 1 < page.lines.length; i += 2) {
    const x = page.lines[i]!;
    const y = page.lines[i + 1]!;
    if (x < rect.x - 1 || x > rect.x + rect.w + 1 || y < rect.y || y > rect.y + rect.h + 1) continue;
    baselines.add(Math.round(y * 10));
  }
  return baselines.size;
}

/** A Block cell (one column of one Block) and its page pieces, in order. */
export type PrintCell = {
  prayerId: string;
  blockId: string;
  column: number;
  rects: PrintCellRect[];
};

/** Left edge of the text area on a page (0-based); page 1 is a recto. */
export function printTextLeft(g: PrintLayoutGeometry, page: number): number {
  // Recto (odd page number, even index): binding on the left.
  return page % 2 === 0 ? g.marginInside : g.marginOutside;
}

/** Text size and line pitch (pt) a cell is set in. */
export type PrintLineMetrics = { baseSize: number; linePitch: number };

/**
 * Block cells from the engine's anchors. The start marker gives the top of
 * the first line; the end marker the last baseline, so a descent (0.3em) is
 * added. A cell over a page break gets one rect per page; with the engine's
 * `pages`, each rect also gets the number of lines Typst set in it.
 */
export function printCells(
  anchors: PrintAnchor[],
  g: PrintLayoutGeometry,
  pages?: PrintPageLines[],
  /** Metrics of a Block's Kind (default: the body text's). */
  metricsFor?: (prayerId: string, blockId: string) => PrintLineMetrics,
): PrintCell[] {
  const starts = new Map<string, { page: number; y: number }>();
  const cells: PrintCell[] = [];
  for (const anchor of anchors) {
    const key = parsePrintAnchorKey(anchor.value);
    if (!key) continue;
    const id = JSON.stringify([key.prayerId, key.blockId, key.column]);
    if (key.edge === "s") {
      starts.set(id, { page: anchor.page, y: anchor.y });
      continue;
    }
    const start = starts.get(id);
    const col = g.columns[key.column];
    if (!start || !col) continue;
    const rects: PrintCellRect[] = [];
    const descent = (metricsFor?.(key.prayerId, key.blockId) ?? g).baseSize * 0.3;
    for (let page = start.page; page <= anchor.page; page++) {
      const top = page === start.page ? start.y : g.marginTop;
      const bottom = page === anchor.page ? anchor.y + descent : g.pageHeight - g.marginBottom;
      const rect: PrintCellRect = {
        page,
        x: printTextLeft(g, page) + col.offset,
        y: top,
        w: col.width,
        h: Math.max(bottom - top, 4),
      };
      const lines = start.page === anchor.page ? undefined : linesIn(pages?.[page], rect);
      rects.push(lines === undefined ? rect : { ...rect, lines });
    }
    cells.push({ prayerId: key.prayerId, blockId: key.blockId, column: key.column, rects });
  }
  return cells;
}

/** Page indices as book spreads: page 1 alone on the right, then pairs. */
export function printSpreads(count: number): (number | null)[][] {
  const rows: (number | null)[][] = [];
  if (count > 0) rows.push([null, 0]);
  for (let i = 1; i < count; i += 2) rows.push([i, i + 1 < count ? i + 1 : null]);
  return rows;
}

/**
 * Body lines Typst set on the pieces before piece `index` of a cell: the
 * counted lines when the engine reported them, otherwise an estimate from the
 * piece height (widow and orphan control can move a line, so it may be off).
 */
export function printLinesBefore(
  pieces: { h: number; lines?: number }[],
  index: number,
  g: PrintLineMetrics,
): number {
  let lines = 0;
  for (let i = 0; i < index; i++) {
    const piece = pieces[i]!;
    lines += piece.lines ?? Math.floor((piece.h + 0.5 * g.baseSize) / g.linePitch);
  }
  return lines;
}

/** Line (0-based) of a cell at `y` pt on piece `index`, counting earlier pages. */
export function printLineAt(cell: PrintCell, index: number, y: number, g: PrintLineMetrics): number {
  const rect = cell.rects[index];
  if (!rect) return 0;
  return printLinesBefore(cell.rects, index, g) + Math.max(0, Math.floor((y - rect.y) / g.linePitch));
}

/** Where an insert is on the pages (pt from the trim box), to show and pick it. */
export type PrintInsertBox = {
  id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** `break`: a line where the page ends; `block`: in the text; `page`: a page of its own. */
  shape: "break" | "block" | "page";
};

/**
 * Inserts from the engine's anchors (`i|s|id` top, `i|e|id` bottom of an
 * image in the text, `i|p|id` on a page of its own; see `printBook.ts`).
 */
export function printInsertBoxes(anchors: PrintAnchor[], g: PrintLayoutGeometry): PrintInsertBox[] {
  const marks = new Map<string, Partial<Record<"s" | "e" | "p", PrintAnchor>>>();
  for (const anchor of anchors) {
    const m = /^i\|([sep])\|(.+)$/.exec(anchor.value);
    if (!m) continue;
    const entry = marks.get(m[2]!) ?? {};
    entry[m[1] as "s" | "e" | "p"] ??= anchor;
    marks.set(m[2]!, entry);
  }
  const last = g.columns[g.columns.length - 1];
  const textWidth = last ? last.offset + last.width : g.pageWidth - g.marginInside - g.marginOutside;
  const boxes: PrintInsertBox[] = [];
  for (const [id, { s, e, p }] of marks) {
    if (p) {
      boxes.push({ id, page: p.page, x: 0, y: 0, w: g.pageWidth, h: g.pageHeight, shape: "page" });
    } else if (s && e) {
      const top = e.page === s.page ? s.y : g.marginTop;
      boxes.push({ id, page: e.page, x: printTextLeft(g, e.page), y: top, w: textWidth, h: Math.max(4, e.y - top), shape: "block" });
    } else if (s) {
      boxes.push({ id, page: s.page, x: printTextLeft(g, s.page), y: s.y, w: textWidth, h: 0, shape: "break" });
    }
  }
  return boxes;
}

/**
 * The Block of `prayerId` that a point on the pages follows (page index, y
 * in pt from the trim top): the last one whose cell starts above it, on that
 * page or an earlier one. null: before the first Block. For inserting there.
 */
export function printBlockBefore(cells: readonly PrintCell[], prayerId: string, page: number, y: number): string | null {
  let best: { page: number; y: number; blockId: string } | null = null;
  for (const cell of cells) {
    const start = cell.rects[0];
    if (cell.prayerId !== prayerId || !start) continue;
    if (start.page > page || (start.page === page && start.y > y)) continue;
    if (!best || start.page > best.page || (start.page === best.page && start.y > best.y)) {
      best = { page: start.page, y: start.y, blockId: cell.blockId };
    }
  }
  return best?.blockId ?? null;
}
