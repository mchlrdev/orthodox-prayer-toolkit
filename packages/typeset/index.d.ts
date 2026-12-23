export type PageInfo = {
  /** Trim size in pt (bleed not included). */
  width: number;
  height: number;
  /** Bleed per side in pt. */
  bleed: number;
  /** Changes when the page looks different. */
  hash: string;
  /** Start of each text run as `[x, baseline y, …]` in pt (distinct points). */
  lines: number[];
};

export type Anchor = {
  value: string;
  /** 0-based page index. */
  page: number;
  /** pt from the top-left of the trim box. */
  x: number;
  y: number;
};

export type CompileResult = {
  ok: boolean;
  compileMs: number;
  totalMs: number;
  pages: PageInfo[];
  anchors: Anchor[];
  errors: string[];
  warnings: string[];
};

export type PdfOptions = {
  /** CMYK printer ICC profile (from the print shop): makes the file PDF/X-4. */
  outputProfile?: Uint8Array;
  /**
   * Registered output condition, e.g. "FOGRA39". Without it the file names
   * the profile itself as a custom condition.
   */
  outputCondition?: string;
  /** Room for crop marks outside the bleed, pt: the BleedBox leaves it out. */
  slug?: number;
};

export type OutputProfileInfo = {
  /** The profile's own description, or "". */
  description: string;
};

export declare class TypesetEngine {
  /** `fontDirs` are scanned; installed fonts too when `systemFonts`. */
  constructor(fontDirs: string[], systemFonts: boolean);
  /** How many compiles an unused memo entry survives (default 1). */
  setCacheAge(age: number): void;
  /** Drops the last document, the files and the memo cache. */
  release(): void;
  /**
   * Replaces the files the source may read (images), by path from the
   * project root: `img/x.png` is `image("/img/x.png")`. Nothing else is read.
   */
  setFiles(files: Record<string, Uint8Array>): void;
  /**
   * Adds the fonts in `dir` (recursively; a missing folder has none). A
   * folder already added is skipped; fonts stay until the engine ends.
   * Returns how many fonts were added.
   */
  addFontDir(dir: string): number;
  families(): string[];
  /**
   * Sets `source` in `slot`: `"main"` (the book, default) or `"cover"` (the
   * separate cover sheet). Each slot keeps its own source and pages; setting
   * the cover keeps the book's pages and memoized work.
   */
  compile(source: string, slot?: TypesetSlot | null): CompileResult;
  compileAsync(source: string, slot?: TypesetSlot | null): Promise<CompileResult>;
  /**
   * SVG of one page of the slot's last good compile, bleed included. With
   * `expectedHash`, throws "stale page" when that page has changed since.
   */
  pageSvg(index: number, expectedHash?: string | null, slot?: TypesetSlot | null): string;
  /**
   * Sets `source` in `slot` and returns its PDF; throws when the source has
   * errors. TrimBox + BleedBox always; PDF/X-4 with an output profile.
   */
  pdf(source: string, options?: PdfOptions | null, slot?: TypesetSlot | null): Buffer;
}

/** Throws unless `bytes` is a CMYK printer ICC profile; returns its name. */
export declare function inspectOutputProfile(bytes: Uint8Array): OutputProfileInfo;

/** Where a source is set: the book, or the separate cover sheet. */
export type TypesetSlot = "main" | "cover";

export declare const bundledFontDir: string;
/** `typeset.<platform>-<arch>.node` */
export declare const addonName: string;
