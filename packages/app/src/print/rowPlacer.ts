import { useLayoutEffect, useRef, type RefObject } from "react";

/** Inline styles of one Block row and its cells (by column), and a key that changes with them. */
export type RowStyle = {
  row: Record<string, string>;
  cells: (Record<string, string> | null)[];
  key: string;
};

/** Styles last written to an element (so only changes are written). */
type Applied = WeakMap<HTMLElement, Record<string, string>>;

function applyStyle(el: HTMLElement, next: Record<string, string> | null, applied: Applied): void {
  const prev = applied.get(el);
  if (prev) {
    for (const name of Object.keys(prev)) if (!next || !(name in next)) el.style.removeProperty(name);
  }
  if (next) {
    for (const [name, value] of Object.entries(next)) if (prev?.[name] !== value) el.style.setProperty(name, value);
    applied.set(el, next);
  } else applied.delete(el);
}

/** The row's cells, in column order (direct children of its `.split-row`). */
function cellsOf(row: HTMLElement): HTMLElement[] {
  const split = row.querySelector(":scope .split-row");
  return split ? ([...split.children] as HTMLElement[]) : [];
}

/**
 * Writes `styles` onto the Block rows under `host` (`.inline-block`, by
 * `data-block-id`). A row whose styles are unchanged is not touched, so the
 * browser restyles only the rows that moved. `force`: write rows whose key is
 * unchanged too (their cells were mounted again). Exported for tests.
 */
export function placeRows(
  host: HTMLElement,
  styles: Map<string, RowStyle>,
  done: WeakMap<HTMLElement, string>,
  applied: Applied,
  force = false,
): void {
  for (const row of host.querySelectorAll<HTMLElement>(".inline-block[data-block-id]")) placeRow(row, styles, done, applied, force);
}

function placeRow(row: HTMLElement, styles: Map<string, RowStyle>, done: WeakMap<HTMLElement, string>, applied: Applied, force: boolean): void {
  const style = styles.get(row.dataset.blockId ?? "");
  const key = style?.key ?? "";
  if (!force && done.get(row) === key) return;
  done.set(row, key);
  const cells = cellsOf(row);
  applyStyle(row, style?.row ?? null, applied);
  cells.forEach((cell, i) => applyStyle(cell, style?.cells[i] ?? null, applied));
}

/**
 * Keeps the rows of the print editor on their places: after each render, and
 * for rows the editor mounts on its own (a Block split before the commit).
 * Rendered before the editor, so its layout effects see the rows placed.
 */
export function RowPlacer({ host, styles }: { host: RefObject<HTMLElement | null>; styles: Map<string, RowStyle> }): null {
  const done = useRef(new WeakMap<HTMLElement, string>()).current;
  const applied = useRef<Applied>(new WeakMap()).current;
  const stylesRef = useRef(styles);
  stylesRef.current = styles;

  useLayoutEffect(() => {
    if (host.current) placeRows(host.current, styles, done, applied);
  });

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          const row = node.closest<HTMLElement>(".inline-block[data-block-id]");
          // Rows or cells mounted again: their elements have no styles yet.
          if (row && el.contains(row)) placeRow(row, stylesRef.current, done, applied, true);
          for (const inner of node.querySelectorAll<HTMLElement>(".inline-block[data-block-id]"))
            placeRow(inner, stylesRef.current, done, applied, true);
        }
      }
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [host, done, applied]);

  return null;
}
