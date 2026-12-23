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
import type { PrintPropDef, PrintProblem } from "./printProps.js";
import { resolvePrintSection, sanitizePrintSection } from "./printProps.js";
import { insertImagePath, isPrintImageData } from "./printInserts.js";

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
    hint: "A cover PDF of its own has a spine, for a glued or bound book. First and last page suits a stapled booklet.",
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
    hint: "Blank leaves the back of the front cover and the inside of the back cover empty.",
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
      { value: "center", label: "Centre" },
      { value: "bottom", label: "Bottom" },
    ],
    fallback: () => "top",
    when: any,
  },
  { key: "titleSize", label: "Title size", group: "Front", type: "number", unit: "pt", min: 8, max: 96, step: 1, fallback: () => 26, when: any },
  {
    key: "titleColor",
    label: "Title colour",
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
    hint: "To the edge fills the front and its bleed; parts may be cut off.",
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
    label: "Paper per leaf",
    group: "Spine",
    type: "number",
    unit: "mm",
    min: 0.03,
    max: 0.5,
    step: 0.005,
    hint: "Thickness of one leaf (two pages). Ask the printer; 0.1 mm is common for 90 g/m² paper.",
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
    hint: "English books mostly read top to bottom, German and French ones bottom to top.",
    fallback: () => "down",
    when: (v) => separate(v) && v.spineText,
  },
  {
    key: "cropMarks",
    label: "Crop marks",
    group: "Print",
    type: "bool",
    hint: "Marks outside the bleed where the sheet is cut and folded.",
    fallback: () => true,
    when: separate,
  },
];

export function resolveCover(cover: PrintCover | undefined, ctx: CoverContext): CoverSettings {
  return resolvePrintSection(COVER_PROPS, cover, ctx);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeImage(raw: unknown, path: string, problems: PrintProblem[]): CoverImage | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw) || !isPrintImageData(raw.data)) {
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
  if (isObject(raw)) {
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

// ── Typst ───────────────────────────────────────────────────────────────

/** A Typst string literal. */
function str(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n")}"`;
}

function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

export type CoverMarkupOptions = {
  /** Trim size of one cover side, mm (the book's page). */
  width: number;
  height: number;
  bleed: number;
  /** Fonts for the title and the back text (installed or bundled). */
  titleFont: string;
  textFont: string;
  /** Body size, pt (back text). */
  textSize: number;
  /** Typst `text` arguments for the language, e.g. `lang: "de"` ("" for none). */
  langArgs: string;
  /** Typst names of the palette colours (`opt-color-<id>` defined by the caller). */
  colorName: (id: string) => string;
  colorIds: string[];
  /** Images the source reads are added here (engine path → data URL). */
  files: Record<string, string>;
};

function imageFile(image: CoverImage | undefined, files: Record<string, string>): string | null {
  const path = image ? insertImagePath(image.data) : null;
  if (!path || !image) return null;
  files[path] = image.data;
  return str(`/${path}`);
}

/**
 * Typst functions for the cover sides:
 * `opt-cover-front(bl, br)` and `opt-cover-back(bl, br)` fill a box of one
 * side's trim size (bleed to the left and right in mm, top and bottom
 * always); `opt-cover-spine(width)` is the spine (mm);
 * `opt-cover-fill(dx, width)` paints the background.
 */
export function coverDefs(c: CoverSettings, cover: PrintCover | undefined, o: CoverMarkupOptions): string {
  const color = (id: string, fallback: string) => o.colorName(o.colorIds.includes(id) ? id : fallback);
  const fill = c.background !== "none" && o.colorIds.includes(c.background) ? o.colorName(c.background) : "none";
  const front = imageFile(cover?.frontImage, o.files);
  const back = imageFile(cover?.backImage, o.files);
  const b = num(o.bleed);
  const lang = o.langArgs ? `${o.langArgs}, ` : "";
  // "none": paper, no ink (the background is left out under the letters).
  const titleFill = c.titleColor === "none" ? "cmyk(0%, 0%, 0%, 0%)" : color(c.titleColor, "accent");
  const titleText = `text(${lang}font: (${str(o.titleFont)}, opt-font), size: ${num(c.titleSize)}pt, fill: ${titleFill}, hyphenate: false, ${str(c.title)})`;
  const subtitle = c.subtitle
    ? `v(0.5em)\n    text(${lang}font: (${str(o.titleFont)}, opt-font), size: ${num(c.titleSize * 0.5)}pt, hyphenate: false, ${str(c.subtitle)})`
    : "";
  const titleBlock = `align(center, block(width: 100%, {\n    set par(justify: false, leading: 0.4em)\n    ${titleText}\n    ${subtitle}\n  }))`;
  const framed = front && c.frontImagePlacement === "framed";
  const frontImage = framed ? `align(center + horizon, opt-cover-fit(${front}, ${num(c.frontImageWidth)}%))` : "[]";
  const frontBody =
    c.titlePosition === "top"
      ? `grid(rows: (auto, 1fr), row-gutter: 8mm, opt-cover-title, ${frontImage})`
      : c.titlePosition === "bottom"
        ? `grid(rows: (1fr, auto), row-gutter: 8mm, ${frontImage}, opt-cover-title)`
        : framed
          ? `grid(rows: (1fr, auto, 1fr), row-gutter: 8mm, align(bottom, ${frontImage}), opt-cover-title, [])`
          : `align(horizon, opt-cover-title)`;
  const bleedImage =
    front && c.frontImagePlacement === "bleed"
      ? `place(top + left, dx: -bl * 1mm, dy: -${b}mm, image(${front}, width: (${num(o.width)} + bl + br) * 1mm, height: ${num(o.height + 2 * o.bleed)}mm, fit: "cover"))`
      : "";
  const backText = c.backText
    ? `{\n    set text(${lang}font: (${str(o.textFont)}, opt-font), size: ${num(o.textSize)}pt)\n    set par(justify: true)\n    ${c.backText.split(/\r?\n/).map((line) => str(line)).join(" + linebreak() + ")}\n  }`
    : "[]";
  const backImage = back ? `align(center + horizon, opt-cover-fit(${back}, ${num(c.backImageWidth)}%))` : "[]";
  const spineSize = `calc.min(${num(c.titleSize * 0.45)}, width * 0.55 * 72 / 25.4) * 1pt`;
  return `// Cover (see printCover.ts).
#let opt-cover-fit(path, width) = layout(size => {
  let img = image(path, width: width)
  if measure(img, width: size.width).height > size.height { image(path, height: size.height) } else { img }
})
#let opt-cover-title = ${titleBlock}
#let opt-cover-fill(dx, width) = ${fill === "none" ? "[]" : `place(top + left, dx: dx * 1mm, dy: -${b}mm, rect(width: width * 1mm, height: ${num(o.height + 2 * o.bleed)}mm, fill: ${fill}, stroke: none))`}
#let opt-cover-front(bl, br) = box(width: ${num(o.width)}mm, height: ${num(o.height)}mm, {
  ${bleedImage}
  box(width: 100%, height: 100%, inset: ${num(c.margin)}mm, ${frontBody})
})
#let opt-cover-back(bl, br) = box(width: ${num(o.width)}mm, height: ${num(o.height)}mm,
  box(width: 100%, height: 100%, inset: ${num(c.margin)}mm, grid(rows: (auto, 1fr), row-gutter: 8mm, ${backText}, ${backImage})))
#let opt-cover-spine(width) = box(width: width * 1mm, height: ${num(o.height)}mm, ${
    c.spineText
      ? `if width >= ${SPINE_TEXT_MIN_MM} { align(center + horizon, rotate(${c.spineDirection === "down" ? "90deg" : "-90deg"}, reflow: true, box(width: ${num(o.height - 2 * c.margin)}mm, align(center, text(${lang}font: (${str(o.titleFont)}, opt-font), size: ${spineSize}, fill: ${titleFill}, hyphenate: false, ${str(c.title)}))))) }`
      : "[]"
  })
`;
}

/** Room for crop marks outside the bleed, mm: offset from the trim, line length, white edge. */
export const CROP_MARK = { offset: 3, length: 5, edge: 2 } as const;

/** How far a crop mark sheet reaches beyond the bleed (the "slug"), mm. */
export function cropSlugMm(bleed: number): number {
  return Math.max(0, CROP_MARK.offset - bleed) + CROP_MARK.length + CROP_MARK.edge;
}

/**
 * Typst code (`{ … }`) for crop marks at the corners of a `width` × `height`
 * trim and fold marks at `folds` (x, mm), in registration black. Coordinates
 * are from the trim's top left, moved by `origin` mm (a page's foreground
 * starts at the corner of the bleed).
 */
export function cropMarksCode(width: number, height: number, bleed: number, folds: number[], origin = 0): string {
  const off = Math.max(CROP_MARK.offset, bleed);
  const end = off + CROP_MARK.length;
  const o = origin;
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    `place(top + left, line(start: (${num(x1 + o)}mm, ${num(y1 + o)}mm), end: (${num(x2 + o)}mm, ${num(y2 + o)}mm), stroke: 0.25pt + cmyk(100%, 100%, 100%, 100%)))`;
  const marks: string[] = [];
  for (const x of [0, width]) {
    const out = x === 0 ? -1 : 1;
    for (const y of [0, height]) {
      const down = y === 0 ? -1 : 1;
      marks.push(line(x + out * off, y, x + out * end, y));
      marks.push(line(x, y + down * off, x, y + down * end));
    }
  }
  for (const x of folds) {
    marks.push(line(x, -off, x, -end));
    marks.push(line(x, height + off, x, height + end));
  }
  return `{\n  ${marks.join("\n  ")}\n}`;
}
