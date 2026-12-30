/**
 * Reading the user's files for Import. The bytes are read by `prayer-reader`
 * (Rust, a process of its own, one per file); the shared segmentation then
 * makes Sources of them, as in Electron.
 */
import { Places, ReadJob } from "toolkit-import";
import { readFile } from "fs/promises";
import type { Source } from "@orthodox-prayer-toolkit/core";
import {
  docxSource,
  htmlSource,
  pdfTextSource,
  scanImageSource,
  scanPdfSource,
  type DocxResult,
  type HtmlResult,
  type PdfTextResult,
  type ScanImageResult,
  type ScanPdfResult,
} from "@orthodox-prayer-toolkit/import/importDraft/nativeSources";
import type { ReadHtmlOptions } from "@orthodox-prayer-toolkit/import/importDraft/htmlSegments";
import { ScanCancelled, type ScanOptions } from "@orthodox-prayer-toolkit/import/importDraft/scanSource";
import { ocrPackFiles } from "./importHost";
import type { SourceOptions } from "@orthodox-prayer-toolkit/import/importDraft/nativeSources";

type JobOptions = {
  /** Recognition may take an hour. */
  scan?: boolean;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
};

/** One job of `prayer-reader`; the answer comes as parsed JSON. */
async function readerJob<T>(request: Record<string, unknown>, options: JobOptions = {}): Promise<T> {
  if (options.signal?.aborted) throw new ScanCancelled();
  const job = new ReadJob(JSON.stringify(request), options.scan === true);
  const stop = () => job.cancel();
  options.signal?.addEventListener("abort", stop);
  try {
    for (;;) {
      const event = await job.next();
      if (options.signal?.aborted) throw new ScanCancelled();
      if (!event) throw new Error("This file cannot be read (the reader stopped)");
      if (event.kind === "progress") options.onProgress?.(event.progress);
      else if (event.kind === "done") return JSON.parse(event.data) as T;
      else if (event.kind === "failed") throw new Error(event.data);
      else throw new ScanCancelled();
    }
  } finally {
    options.signal?.removeEventListener("abort", stop);
    job.cancel();
  }
}

/**
 * Lets the picture change before a long step on this thread: two frames, so
 * that what was set before is on screen.
 */
export const painted = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

export async function readPdfFile(path: string, options: SourceOptions = {}, signal?: AbortSignal): Promise<Source> {
  const result = await readerJob<PdfTextResult>({ job: "pdfText", file: path }, { signal });
  await painted();
  return pdfTextSource(result, options);
}

export async function readDocxFile(path: string, options: SourceOptions = {}, signal?: AbortSignal): Promise<Source> {
  const result = await readerJob<DocxResult>({ job: "docx", file: path }, { signal });
  await painted();
  return docxSource(result, options);
}

/** HTML from the clipboard, a file or a fetched page. */
export async function readHtmlText(html: string, options: ReadHtmlOptions = {}, signal?: AbortSignal): Promise<Source> {
  const result = await readerJob<HtmlResult>({ job: "html", text: html }, { signal });
  await painted();
  return htmlSource(result, options);
}

/** As the browser's `File.text()`: the file as UTF-8. */
export const readTextFile = (path: string): Promise<string> => readFile(path, "utf8");

// --- Pictures and scans -------------------------------------------------

/** A folder for the page pictures of one Import; `removePictures` drops it. */
export const picturesFolder = (): string => Places.tempFolder();
export const removePictures = (folder: string): void => Places.removeTempFolder(folder);

export type PagePicture = { image: string; width: number; height: number; pages: number };

/** One page of a PDF as a picture `width` pixels wide, in `folder`. */
export const pagePicture = (path: string, page: number, width: number, folder: string): Promise<PagePicture> =>
  readerJob<PagePicture>({ job: "pdfPage", file: path, page, width, out: folder });

/** An image file → Source and the picture the scan view shows. */
export async function scanImageFile(
  path: string,
  folder: string,
  options: ScanOptions,
): Promise<{ source: Source; image: string; width: number; height: number }> {
  const result = await readerJob<ScanImageResult>(
    { job: "scanImage", file: path, languages: options.languages, packs: ocrPackFiles(options.languages), out: folder },
    { scan: true, onProgress: options.onProgress, signal: options.signal },
  );
  await painted();
  const { image, width, height } = result;
  return { source: scanImageSource(result, options.languages, options), image, width, height };
}

export async function scanPdfFile(path: string, folder: string, options: ScanOptions): Promise<Source> {
  const result = await readerJob<ScanPdfResult>(
    { job: "scanPdf", file: path, languages: options.languages, packs: ocrPackFiles(options.languages), out: folder },
    { scan: true, onProgress: options.onProgress, signal: options.signal },
  );
  await painted();
  return scanPdfSource(result, options.languages, options);
}
