/**
 * The cover of an edition resolved for the native kernel (`prayer-pdf`
 * `cover.rs`): what `coverDefs` is for the Typst print. Lengths are in pt,
 * image widths a share of the room inside the margin.
 */
import { plainLook } from "./printLook.js";
import { PRINT_TOP_EDGE_EM } from "./printBook.js";
import { coverSubtitleColor, resolveCover, type CoverImage, type CoverSettings } from "./printCover.js";
import { dataUrlPixelSize, isVectorImage } from "./printInserts.js";
import type { PrintColor, PrayerLayout, ResolvedPrint } from "./prayerLayout.js";
import type { PrintCellStyle } from "./printStyle.js";

const MM = 72 / 25.4;
/** Line pitch of the cover title and subtitle, em. */
const TITLE_LEADING = PRINT_TOP_EDGE_EM + 0.4;
/** A sheet of its own keeps Typst's text defaults: line gap, paragraph gap (em) and size (pt). */
const SHEET_LEADING = PRINT_TOP_EDGE_EM + 0.65;
const SHEET_SPACING_EM = 1.2;
const SHEET_TEXT_SIZE = 11;
/** The title's colour "none": the paper shows, no ink. */
const PAPER: PrintColor = { name: "Paper", cmyk: [0, 0, 0, 0], spot: false };

export type PrintCoverText = { text: string; look: PrintCellStyle };

export type PrintCoverPicture = {
  /** `data:<mime>;base64,…` */
  data: string;
  /** Height by width; 0 for a vector picture: the kernel reads it. */
  ratio: number;
  /** Share of the room inside the margin (0–1). */
  share: number;
  /** Fills the side and its bleed instead. */
  bleed: boolean;
};

export type PrintCoverInput = {
  mode: "separate" | "pages";
  /** `pages`: the inside covers stay empty. */
  insideBlank: boolean;
  margin: number;
  /** Palette id; null: paper. */
  background: string | null;
  title: PrintCoverText;
  subtitle: PrintCoverText | null;
  /** Between title and subtitle. */
  subtitleGap: number;
  titlePosition: CoverSettings["titlePosition"];
  frontImage: PrintCoverPicture | null;
  backText: PrintCoverText | null;
  backImage: PrintCoverPicture | null;
  /** `separate`: `width` when fixed, else leaves × `perLeaf`. */
  spine: { width: number | null; perLeaf: number; title: PrintCoverText | null; down: boolean };
  cropMarks: boolean;
};

export type CoverInputResult = {
  cover: PrintCoverInput | null;
  /** Colours the cover's looks name beyond the palette. */
  colors: Record<string, PrintColor>;
  problems: string[];
};

export function printCoverInput(layout: PrayerLayout | undefined, print: ResolvedPrint, title: string, lang: string): CoverInputResult {
  const c = resolveCover(layout?.cover, { title });
  if (c.mode === "none") return { cover: null, colors: {}, problems: [] };
  const problems: string[] = [];
  const known = (id: string, fallback: string) => (id in print.colors ? id : fallback);
  const titleColor = c.titleColor === "none" ? "paper" : known(c.titleColor, "accent");
  const sub = coverSubtitleColor(c);
  const subtitleColor = sub === "none" ? "paper" : known(sub, "base");
  const textFont = print.language(lang).font;
  const textSize = print.text.size * print.language(lang).scale;
  const titleText = (text: string, size: number, color = titleColor): PrintCoverText => ({
    text,
    look: plainLook({ lang, font: print.kindFont("@title", lang), size, color, leading: TITLE_LEADING, align: "center" }),
  });
  const sheet = c.mode === "separate";
  const picture = (side: "Front" | "Back", image: CoverImage | undefined, share: number, bleed: boolean): PrintCoverPicture | null => {
    if (!image) return null;
    const vector = isVectorImage(image.data);
    const pixels = vector ? null : dataUrlPixelSize(image.data);
    if (!vector && (!pixels || pixels.width <= 0 || pixels.height <= 0)) {
      problems.push(`${side} cover image cannot be set`);
      return null;
    }
    return { data: image.data, ratio: pixels ? pixels.height / pixels.width : 0, share: share / 100, bleed };
  };
  return {
    cover: {
      mode: c.mode,
      insideBlank: c.insideCover === "blank",
      margin: c.margin * MM,
      background: c.background !== "none" && c.background in print.colors ? c.background : null,
      title: titleText(c.title, c.titleSize),
      // As the Typst print: a paragraph and half an em below the title.
      subtitle: c.subtitle ? titleText(c.subtitle, c.titleSize * 0.5, subtitleColor) : null,
      subtitleGap: sheet
        ? c.titleSize * SHEET_SPACING_EM + SHEET_TEXT_SIZE * 0.5
        : print.text.spacing + print.text.size * 0.5,
      titlePosition: c.titlePosition,
      frontImage: picture("Front", layout?.cover?.frontImage, c.frontImageWidth, c.frontImagePlacement === "bleed"),
      backText: c.backText
        ? {
            text: c.backText,
            look: plainLook({
              lang,
              font: textFont,
              size: textSize,
              color: "base",
              leading: sheet ? SHEET_LEADING : print.text.leading,
              align: "justify",
            }),
          }
        : null,
      backImage: picture("Back", layout?.cover?.backImage, c.backImageWidth, false),
      spine: {
        width: c.spine === "fixed" ? c.spineWidth * MM : null,
        perLeaf: c.paperThickness * MM,
        title: c.spineText ? titleText(c.title, c.titleSize * 0.45) : null,
        down: c.spineDirection === "down",
      },
      cropMarks: c.cropMarks,
    },
    colors: titleColor === "paper" ? { paper: PAPER } : {},
    problems,
  };
}
