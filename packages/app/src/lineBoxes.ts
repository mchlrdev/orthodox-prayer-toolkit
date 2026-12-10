/** A client rect's edges (DOMRect without the DOM). */
export type Box = { left: number; top: number; right: number; bottom: number };

/**
 * Groups the client rects of a text range into visual lines. Inline spans
 * (initial, notes) split one line into several rects; they belong to the same
 * line when they overlap vertically by more than half of the smaller one.
 * Neighbouring lines may touch or overlap a little (tight line height, as in
 * the print view), which must not merge them.
 */
export function groupLineBoxes(rects: Box[]): Box[] {
  const lines: Box[] = [];
  for (const r of rects) {
    if (r.bottom - r.top <= 0) continue;
    const current = lines[lines.length - 1];
    const overlap = current ? Math.min(r.bottom, current.bottom) - Math.max(r.top, current.top) : 0;
    const smaller = current ? Math.min(r.bottom - r.top, current.bottom - current.top) : 0;
    if (current && overlap > smaller / 2) {
      current.left = Math.min(current.left, r.left);
      current.right = Math.max(current.right, r.right);
      current.top = Math.min(current.top, r.top);
      current.bottom = Math.max(current.bottom, r.bottom);
    } else {
      lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
  }
  return lines;
}
