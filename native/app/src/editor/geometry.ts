/**
 * Where the columns sit (styles.css: `.workspace-body-inner`, `.split-layout`,
 * `.split-cell`). The label strip above the surface and the surface itself use
 * the same numbers.
 */
export type ColumnLayout = {
  split: boolean;
  /** Left edge of a row's hover box, from the surface's left edge. */
  rowLeft: number;
  rowWidth: number;
  /** Width of one column (the rows of a single column reach 8 beyond it). */
  columnWidth: number;
  cells: { paddingLeft: number; paddingRight: number }[];
};

export function columnLayout(width: number, count: number, maxColumn: number): ColumnLayout {
  const n = Math.max(1, count);
  if (n === 1) {
    const inner = Math.max(0, width - 72);
    const margin = Math.max(0, (inner - maxColumn) / 2);
    const columnWidth = inner - 2 * margin + 16;
    return {
      split: false,
      rowLeft: 36 + margin - 8,
      rowWidth: columnWidth,
      columnWidth,
      cells: [{ paddingLeft: 12, paddingRight: 12 }],
    };
  }
  const inner = Math.max(0, width - 56);
  const margin = Math.max(-8, (inner - n * maxColumn - (n - 1) * 24) / 2);
  const grid = Math.max(n * 220, inner - 2 * margin - 16);
  return {
    split: true,
    rowLeft: 28 + margin + 8,
    rowWidth: grid,
    columnWidth: grid / n,
    cells: Array.from({ length: n }, (_, i) =>
      i === 0 ? { paddingLeft: 12, paddingRight: 32 } : { paddingLeft: 32, paddingRight: 12 },
    ),
  };
}
