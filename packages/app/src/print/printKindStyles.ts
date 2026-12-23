import type { KindStyle, PrintBook, StyleMap } from "@orthodox-prayer-toolkit/core";

/**
 * Kind styles as the print sets them, for the editor over the pages: size
 * (relative to the body size), weight, italic, alignment, initial.
 */
export function printKindStyles(book: PrintBook, styles: StyleMap): StyleMap {
  const out: StyleMap = {};
  const base = book.geometry.baseSize;
  for (const kind of new Set([...Object.keys(styles), ...Object.keys(book.kinds)])) {
    if (kind.startsWith("@")) continue;
    const k = book.print.kind(kind);
    const style: KindStyle = {
      ...(styles[kind] ?? {}),
      fontSize: `${k.size / base}rem`,
      fontWeight: k.weight,
      fontStyle: k.italic ? "italic" : "normal",
      color: k.color === "base" ? "base" : "accent",
      textAlign: k.align === "center" || k.align === "justify" ? k.align : "left",
    };
    if (k.initial) style.initialCap = "true";
    else delete style.initialCap;
    out[kind] = style;
  }
  return out;
}

function sameStyle(a: KindStyle, b: KindStyle): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

/**
 * `next`, but with each Kind's style object from `prev` when its values are
 * equal, and `prev` itself when every Kind is equal. Keeps the editor's row
 * memo (identity compare) working across Typst runs that changed no style.
 */
export function reusePrintStyles(prev: StyleMap | null, next: StyleMap): StyleMap {
  if (!prev) return next;
  const out: StyleMap = {};
  let same = Object.keys(prev).length === Object.keys(next).length;
  for (const [kind, style] of Object.entries(next)) {
    const old = prev[kind];
    if (old && sameStyle(old, style)) out[kind] = old;
    else {
      out[kind] = style;
      same = false;
    }
  }
  return same ? prev : out;
}
