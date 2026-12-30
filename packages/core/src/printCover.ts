/**
 * Cover of an edition: front (U1), back (U4) and, for a cover of its own,
 * the spine. It lives in the edition of the Prayer layout, like everything
 * else of print.
 *
 * Two ways to print it:
 * - `separate`: a cover PDF of its own (back · spine · front on one sheet,
 *   with bleed and crop marks); the book PDF has no cover. The spine is as
 *   wide as the book is thick (leaves × paper thickness) or a fixed width.
 * - `pages`: the cover is the first and last page of the book (a stapled
 *   booklet). The inside covers (U2, U3) stay blank or carry the text, and
 *   the page count is padded to a multiple of 4 so the back cover is last.
 *
 * There is no free placement: a title at the top, centre or bottom, an
 * image framed or to the edge, a back text. What it looks like comes from
 * `COVER_PROPS` (same pattern as `printProps.ts`).
 */
import { isPlainObject } from "./plainObject.js";
import type { PrintPropDef, PrintProblem } from "./printProps.js";
import { resolvePrintSection, sanitizePrintSection } from "./printProps.js";
import { isPrintImageData } from "./printInserts.js";

export type CoverSettings = {
  mode: "none" | "separate" | "pages";
  title: string;
  subtitle: string;
  titlePosition: "top" | "center" | "bottom";
  /** pt */
  titleSize: number;
  titleColor: string;
  /** A palette colour, or "none" (paper white). */
  background: string;
  /** Front image: in the area the title leaves, or filling the front to the edge. */
  frontImagePlacement: "framed" | "bleed";
  /** % of the room inside the cover margin. */
  frontImageWidth: number;
  backText: string;
  backImageWidth: number;
  /** Safety margin from the trim edge, mm. */
  margin: number;
  spine: "auto" | "fixed";
  /** Thickness of one leaf (two pages), mm; the printer knows it. */
  paperThickness: number;
  /** mm, when the spine is fixed. */
  spineWidth: number;
  spineText: boolean;
  /** Reading direction of the spine title. */
  spineDirection: "down" | "up";
  cropMarks: boolean;
  /** Cover as pages: inside covers (U2, U3) blank, or the text starts on U2. */
  insideCover: "blank" | "content";
};

export type CoverImage = {
  /** `data:<mime>;base64,…` */
  data: string;
  name?: string;
};

export type PrintCover = Partial<CoverSettings> & {
  frontImage?: CoverImage;
  backImage?: CoverImage;
};

/** What the cover's fallbacks may read. */
export type CoverContext = {
  /** The book's title (the Prayer's). */
  title: string;
};

const has = (mode: CoverSettings["mode"][]) => (v: CoverSettings) => mode.includes(v.mode);
const any = has(["separate", "pages"]);
const separate = has(["separate"]);


/** The narrowest spine that takes text. */
export const SPINE_TEXT_MIN_MM = 5;

export const COVER_PROPS: readonly PrintPropDef<CoverSettings, CoverContext>[] = [
  {
    key: "mode",
    label: "Cover",
    group: "Cover",
    type: "enum",
    options: [
      { value: "none", label: "None" },
      { value: "separate", label: "Separate sheet" },
      { value: "pages", label: "First & last page" },
    ],
    fallback: () => "none",
  },
  {
    key: "insideCover",
    label: "Inside covers",
    group: "Cover",
    type: "enum",
    options: [
      { value: "blank", label: "Blank" },
      { value: "content", label: "Printed" },
    ],
    fallback: () => "blank",
    when: has(["pages"]),
  },
  { key: "background", label: "Background", group: "Cover", type: "color", none: "Paper", fallback: () => "none", when: any },
  { key: "margin", label: "Margin", group: "Cover", type: "number", unit: "mm", min: 5, max: 40, step: 1, fallback: () => 12, when: any },
  { key: "title", label: "Title", group: "Front", type: "text", maxLength: 200, fallback: (c) => c.title, when: any },
  { key: "subtitle", label: "Subtitle", group: "Front", type: "text", maxLength: 200, fallback: () => "", when: any },
  {
    key: "titlePosition",
    label: "Title position",
    group: "Front",
    type: "enum",
    options: [
      { value: "top", label: "Top" },
      { value: "center", label: "Center" },
      { value: "bottom", label: "Bottom" },
    ],
    fallback: () => "top",
    when: any,
  },
  { key: "titleSize", label: "Title size", group: "Front", type: "number", unit: "pt", min: 8, max: 96, step: 1, fallback: () => 26, when: any },
  {
    key: "titleColor",
    label: "Title color",
    group: "Front",
    type: "color",
    none: "Paper",
    // On a coloured background the title is left in paper (no ink).
    fallback: (_, s) => (s.background && s.background !== "none" ? "none" : "accent"),
    when: any,
  },
  {
    key: "frontImagePlacement",
    label: "Placement",
    group: "Front image",
    type: "enum",
    options: [
      { value: "framed", label: "Inside the margin" },
      { value: "bleed", label: "To the edge" },
    ],
    fallback: () => "framed",
    when: any,
  },
  {
    key: "frontImageWidth",
    label: "Width",
    group: "Front image",
    type: "number",
    unit: "%",
    min: 10,
    max: 100,
    step: 5,
    fallback: () => 70,
    when: (v) => any(v) && v.frontImagePlacement === "framed",
  },
  { key: "backText", label: "Text", group: "Back", type: "text", maxLength: 2000, lines: 4, fallback: () => "", when: any },
  { key: "backImageWidth", label: "Width", group: "Back image", type: "number", unit: "%", min: 10, max: 100, step: 5, fallback: () => 50, when: any },
  {
    key: "spine",
    label: "Width",
    group: "Spine",
    type: "enum",
    options: [
      { value: "auto", label: "From the page count" },
      { value: "fixed", label: "Fixed" },
    ],
    fallback: () => "auto",
    when: separate,
  },
  {
    key: "paperThickness",
    label: "Leaf thickness",
    group: "Spine",
    type: "number",
    unit: "mm",
    min: 0.03,
    max: 0.5,
    step: 0.005,
    fallback: () => 0.1,
    when: (v) => separate(v) && v.spine === "auto",
  },
  {
    key: "spineWidth",
    label: "Spine width",
    group: "Spine",
    type: "number",
    unit: "mm",
    min: 0,
    max: 100,
    step: 0.5,
    fallback: () => 5,
    when: (v) => separate(v) && v.spine === "fixed",
  },
  { key: "spineText", label: "Spine title", group: "Spine", type: "bool", fallback: () => true, when: separate },
  {
    key: "spineDirection",
    label: "Spine reads",
    group: "Spine",
    type: "enum",
    options: [
      { value: "down", label: "Top to bottom" },
      { value: "up", label: "Bottom to top" },
    ],
    fallback: () => "down",
    when: (v) => separate(v) && v.spineText,
  },
  {
    key: "cropMarks",
    label: "Cover marks",
    group: "Print shop",
    type: "bool",
    fallback: () => true,
    when: separate,
    help: "Marks at the corners of the cover sheet showing where to trim",
  },
];

/**
 * The subtitle's colour: the text colour on paper; on a coloured background
 * the title's, so both can be read ("none": paper).
 */
export function coverSubtitleColor(c: CoverSettings): string {
  return c.background === "none" ? "base" : c.titleColor;
}

export function resolveCover(cover: PrintCover | undefined, ctx: CoverContext): CoverSettings {
  return resolvePrintSection(COVER_PROPS, cover, ctx);
}

function sanitizeImage(raw: unknown, path: string, problems: PrintProblem[]): CoverImage | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw) || !isPrintImageData(raw.data)) {
    problems.push({ path, message: "Image data missing or not a PNG, JPEG, GIF, WebP, SVG or PDF" });
    return undefined;
  }
  const image: CoverImage = { data: raw.data };
  if (typeof raw.name === "string" && raw.name.trim()) image.name = raw.name.trim().slice(0, 120);
  return image;
}

/** The cover of a layout file that the app can use; the rest go to `problems`. */
export function sanitizeCover(raw: unknown, path: string, problems: PrintProblem[]): PrintCover | undefined {
  if (raw === undefined) return undefined;
  const cover: PrintCover = sanitizePrintSection(COVER_PROPS as never, raw, path, problems);
  if (isPlainObject(raw)) {
    const front = sanitizeImage(raw.frontImage, `${path}.frontImage`, problems);
    if (front) cover.frontImage = front;
    const back = sanitizeImage(raw.backImage, `${path}.backImage`, problems);
    if (back) cover.backImage = back;
  }
  return Object.keys(cover).length > 0 ? cover : undefined;
}

/** Leaves of a book of `pages` pages. */
export function bookLeaves(pages: number): number {
  return Math.ceil(Math.max(0, pages) / 2);
}

/** Spine width in mm for a book of `pages` pages (0.1 mm precision). */
export function spineWidthMm(cover: CoverSettings, pages: number): number {
  const width = cover.spine === "fixed" ? cover.spineWidth : bookLeaves(pages) * cover.paperThickness;
  return Math.round(width * 10) / 10;
}
