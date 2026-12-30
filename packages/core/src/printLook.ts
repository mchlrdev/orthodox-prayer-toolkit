/** The plain look of the print's own texts (running head, folio, cover). */
import type { PrintCellStyle, PrintRunStyle } from "./printStyle.js";

/**
 * Line top edge in em: the first baseline of a cell lies this far below its
 * top. A fixed edge gives every print font the same line pitch (cap heights
 * differ: Source Serif 4 0.67em, Ponomar 0.70em).
 */
export const PRINT_TOP_EDGE_EM = 0.67;

export type PlainLook = {
  lang: string;
  font: string;
  /** pt */
  size: number;
  color: string;
  /** Line pitch in em; at least the text's own height. */
  leading: number;
  align?: PrintCellStyle["align"];
};

export function plainLook({ lang, font, size, color, leading, align = "start" }: PlainLook): PrintCellStyle {
  const run: PrintRunStyle = { weight: 400, italic: false, color, tracking: 0, caps: "none" };
  return {
    lang,
    dir: "ltr",
    font,
    fallbackFonts: [],
    size,
    pitch: size * Math.max(leading, PRINT_TOP_EDGE_EM),
    lineBox: { mode: "edge", top: PRINT_TOP_EDGE_EM },
    align,
    firstIndent: 0,
    indent: 0,
    hyphenate: false,
    hangingPunctuation: true,
    run,
    note: run,
    speaker: run,
    initialColor: null,
  };
}
