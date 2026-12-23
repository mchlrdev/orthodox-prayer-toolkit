/**
 * Print view: one embedded Typst engine (packages/typeset) per process.
 *
 * In the app it runs in its own utility process (electron/typesetWorker.ts),
 * which the main process stops when the print view closes, so its memory
 * goes back to the system. The Vite browser-dev bridge uses it in-process.
 *
 * Compiles are serialized; the engine keeps Typst's memo cache between
 * them, so a recompile after an edit only redoes what changed.
 */
import type { CompileResult } from "@orthodox-prayer-toolkit/typeset";

type Typeset = typeof import("@orthodox-prayer-toolkit/typeset");
type Engine = InstanceType<Typeset["TypesetEngine"]>;

export type TypesetCompileResult = CompileResult;

/**
 * Where a source is set: the book (`main`) or the separate cover sheet
 * (`cover`). Each keeps its own pages and Typst's work for it.
 */
export type TypesetSlot = "main" | "cover";

/** A slot from the renderer; none means the book. Throws on anything else. */
export function checkTypesetSlot(value: unknown): TypesetSlot {
  if (value === undefined || value === null || value === "main") return "main";
  if (value === "cover") return "cover";
  throw new Error("Invalid slot");
}

export type TypesetPdfOptions = {
  /** CMYK printer ICC profile (from the print shop): makes the file PDF/X-4. */
  outputProfile?: Uint8Array;
  /** Registered output condition, e.g. "FOGRA39"; else the profile is named. */
  outputCondition?: string;
  /** Room for crop marks outside the bleed, pt (the BleedBox leaves it out). */
  slug?: number;
};

/** Largest crop mark room accepted, pt (the cover's is about 30). */
const MAX_SLUG = 100;

/** A crop mark room from the renderer: a number in range, else none. */
export function checkTypesetSlug(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_SLUG ? value : 0;
}

/** Largest Typst source accepted (a long book is a few MB). */
export const MAX_TYPESET_SOURCE = 32 * 1024 * 1024;
/** Largest ICC profile accepted (real ones are 0.5–4 MB). */
export const MAX_OUTPUT_PROFILE = 10 * 1024 * 1024;

/** Largest total of the files a book reads (its images). */
export const MAX_TYPESET_FILES = 256 * 1024 * 1024;
const FILE_PATH = /^img\/[0-9a-f]{16}\.(png|jpg|gif|webp|svg|pdf)$/;

export type TypesetFiles = Record<string, Uint8Array>;

/** Throws unless `files` are image paths (`img/<hash>.<ext>`) with bytes, within the size limit. */
export function checkTypesetFiles(files: unknown): TypesetFiles {
  if (typeof files !== "object" || files === null || Array.isArray(files)) throw new Error("Invalid files");
  let total = 0;
  for (const [path, bytes] of Object.entries(files)) {
    if (!FILE_PATH.test(path) || !(bytes instanceof Uint8Array)) throw new Error("Invalid files");
    total += bytes.length;
  }
  if (total > MAX_TYPESET_FILES) throw new Error("The images of the book are too large to set");
  return files as TypesetFiles;
}

/** Throws unless `source` is text within the size limit. */
export function checkTypesetSource(source: unknown): string {
  if (typeof source !== "string") throw new Error("Typst source must be text");
  if (source.length > MAX_TYPESET_SOURCE) throw new Error("The book is too large to set");
  return source;
}

// A variable specifier: bundlers must not inline the addon loader (it finds
// the `.node` file next to itself).
const ADDON = "@orthodox-prayer-toolkit/typeset";

let modulePromise: Promise<Typeset> | null = null;
let enginePromise: Promise<Engine> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function addon(): Promise<Typeset> {
  modulePromise ??= import(/* @vite-ignore */ ADDON) as Promise<Typeset>;
  // A failed load (engine not built) is reported, then tried again next time.
  modulePromise.catch(() => {
    modulePromise = null;
  });
  return modulePromise;
}

function engine(): Promise<Engine> {
  // The bundled print fonts first (the defaults and fallbacks), then the fonts
  // installed on this computer. A layout that names a font another computer
  // lacks is set with the fallback there, and the print view says so.
  enginePromise ??= addon().then(({ TypesetEngine, bundledFontDir }) => new TypesetEngine([bundledFontDir], true));
  enginePromise.catch(() => {
    enginePromise = null;
  });
  return enginePromise;
}

function serial<T>(job: () => Promise<T> | T): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

export function typesetCompile(source: string, slot: TypesetSlot = "main"): Promise<CompileResult> {
  return serial(async () => (await engine()).compileAsync(source, slot));
}

/** Replaces the files (images) the next sources may read. */
export function typesetSetFiles(files: TypesetFiles): Promise<void> {
  return serial(async () => (await engine()).setFiles(files));
}

/**
 * SVG of one page of the last good compile. With `expectedHash`, rejects with
 * "stale page" when the engine has since set that page differently.
 */
export function typesetPageSvg(index: number, expectedHash?: string, slot: TypesetSlot = "main"): Promise<string> {
  return serial(async () => (await engine()).pageSvg(index, expectedHash ?? null, slot));
}

/** Folder of a Library whose fonts the print engine also uses (beside the Prayers). */
export const LIBRARY_FONT_DIR = "fonts";

/** Adds the fonts of a folder (a Library's `fonts/`); how many were new. */
export function typesetAddFontDir(dir: string): Promise<number> {
  return serial(async () => (await engine()).addFontDir(dir));
}

/** Starts the engine (font scan) ahead of the first page, e.g. when Print is pointed at. */
export function typesetWarm(): Promise<void> {
  return serial(async () => {
    await engine();
  });
}

/** Font families the engine can set (bundled and installed), sorted. */
export function typesetFamilies(): Promise<string[]> {
  return serial(async () =>
    [...new Set((await engine()).families())].sort((a, b) => a.localeCompare(b)),
  );
}

/** Sets `source` and returns its PDF (PDF/X-4 with a profile); rejects on errors. */
export function typesetPdf(source: string, options: TypesetPdfOptions = {}, slot: TypesetSlot = "main"): Promise<Uint8Array> {
  return serial(async () => new Uint8Array((await engine()).pdf(source, options, slot)));
}

/** Checks a CMYK printer profile; its own name ("" when it has none). */
export async function typesetInspectProfile(bytes: Uint8Array): Promise<{ description: string }> {
  if (bytes.length > MAX_OUTPUT_PROFILE) throw new Error("This file is not an ICC colour profile.");
  return (await addon()).inspectOutputProfile(bytes);
}

/** Forget the document and the memo cache (print view closed). */
export function typesetRelease(): Promise<void> {
  return serial(async () => {
    if (enginePromise) (await engine()).release();
  });
}
