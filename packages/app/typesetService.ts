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

export type TypesetPdfOptions = {
  /** CMYK printer ICC profile (from the print shop): makes the file PDF/X-4. */
  outputProfile?: Uint8Array;
  /** Registered output condition, e.g. "FOGRA39"; else the profile is named. */
  outputCondition?: string;
};

/** Largest Typst source accepted (a long book is a few MB). */
export const MAX_TYPESET_SOURCE = 32 * 1024 * 1024;
/** Largest ICC profile accepted (real ones are 0.5–4 MB). */
export const MAX_OUTPUT_PROFILE = 10 * 1024 * 1024;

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
  // Bundled print fonts only, no installed ones: the same book makes the same
  // PDF on every computer.
  enginePromise ??= addon().then(({ TypesetEngine, bundledFontDir }) => new TypesetEngine([bundledFontDir], false));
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

export function typesetCompile(source: string): Promise<CompileResult> {
  return serial(async () => (await engine()).compileAsync(source));
}

/**
 * SVG of one page of the last good compile. With `expectedHash`, rejects with
 * "stale page" when the engine has since set that page differently.
 */
export function typesetPageSvg(index: number, expectedHash?: string): Promise<string> {
  return serial(async () => (await engine()).pageSvg(index, expectedHash ?? null));
}

/** Sets `source` and returns its PDF (PDF/X-4 with a profile); rejects on errors. */
export function typesetPdf(source: string, options: TypesetPdfOptions = {}): Promise<Uint8Array> {
  return serial(async () => new Uint8Array((await engine()).pdf(source, options)));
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
