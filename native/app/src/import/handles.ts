/**
 * A paragraph too low to hit on the page picture gets a second target in a
 * gutter beside the page, level with it: as many columns as the closest lines
 * need, so that every such paragraph has one.
 */

export const TARGET = 24;

export type Box = { id: string; x: number; y: number; width: number; height: number };

/** `x` counts from the page's left edge: negative in the left gutter. */
export type Target = Box & { right: boolean };

/**
 * `size`: the target in the page's points (24 on screen: less when zoomed).
 * `left` and `right` are the room the gutters need.
 */
export function targets(
  boxes: readonly Box[],
  page: { width: number; height: number },
  size = TARGET,
): { left: number; right: number; targets: Target[] } {
  // The bottom of the last target in each column of a side, nearest the page first.
  const sides = { left: [] as number[], right: [] as number[] };
  const out: Target[] = [];
  for (const box of boxes.filter((b) => b.height < size).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const middle = box.y + box.height / 2;
    // With a column of text before it, its way out is to the right.
    const right =
      box.x + box.width / 2 > page.width / 2 &&
      boxes.some((other) => other.x + other.width <= box.x && other.y < box.y + box.height && box.y < other.y + other.height);
    const columns = right ? sides.right : sides.left;
    const y = Math.max(0, Math.min(page.height - size, middle - size / 2));
    let column = columns.findIndex((bottom) => bottom <= y);
    if (column < 0) column = columns.length;
    columns[column] = y + size;
    out.push({ id: box.id, x: right ? page.width + column * size : -(column + 1) * size, y, width: size, height: size, right });
  }
  return { left: sides.left.length * size, right: sides.right.length * size, targets: out };
}
