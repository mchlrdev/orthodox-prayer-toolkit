/**
 * The results of the native reader process as Sources: the same segmentation
 * as in Electron, over what Rust read (`native/import/reader`, `jobs.rs`).
 */

import type { Source } from "@orthodox-prayer-toolkit/core";
import { readDocxElements, type ReadDocxOptions } from "./docxSegments";
import { pageInfo, readHtmlDocument, type ElementInfo, type ReadHtmlOptions } from "./htmlSegments";
import { segmentOcrPages, type OcrLine } from "./ocrLayout";
import { segmentPdfPages, type PdfPageText } from "./pdfLayout";
import { pdfPointsPage, slavonicDashes } from "./scanSource";
import { treeDocument, type TreeElement, type TreeElementNode } from "./treeDocument";

/** The computed values of one element (`Info` in `reader/src/html/mod.rs`). */
export type TreeLook = {
  hidden: boolean;
  block: boolean;
  pre: boolean;
  weight: string;
  style: string;
  size: string;
  color: string;
  align: string;
};

export type HtmlResult = { root: TreeElement; looks: TreeLook[] };
export type DocxResult = { document: TreeElement; styles: TreeElement | null };
export type PdfTextResult = { pages: PdfPageText[] };
export type ScanImageResult = { image: string; width: number; height: number; lines: OcrLine[] };
export type ScanPdfResult = {
  pages: Array<{ page: number; width: number; height: number; scale: number; lines: OcrLine[] }>;
};

export type SourceOptions = { id?: string; name?: string };

export function htmlSource(result: HtmlResult, options: ReadHtmlOptions = {}): Source {
  const doc = treeDocument(result.root) as unknown as Document;
  // What `computedElementInfo` reports in Electron, computed by the reader.
  const infos: ElementInfo[] = result.looks.map(({ hidden, block, pre, ...look }) => ({ hidden, block, pre, look }));
  return readHtmlDocument(doc, (el) => infos[(el as unknown as TreeElementNode).look!]!, {
    ...options,
    page: options.page ?? pageInfo(doc),
  });
}

export function docxSource(result: DocxResult, options: ReadDocxOptions = {}): Source {
  const element = (root: TreeElement) => treeDocument(root).documentElement as unknown as Element;
  return readDocxElements(
    { document: element(result.document), styles: result.styles ? element(result.styles) : null },
    options,
  );
}

/** Throws `PdfWithoutTextError` for a scan. */
export function pdfTextSource(result: PdfTextResult, options: SourceOptions = {}): Source {
  return segmentPdfPages(result.pages, options);
}

const recognised = (lines: OcrLine[], languages: readonly string[]) =>
  languages.includes("cu") ? lines.map(slavonicDashes) : lines;

export function scanImageSource(
  result: ScanImageResult,
  languages: readonly string[],
  options: SourceOptions = {},
): Source {
  const lines = recognised(result.lines, languages);
  return segmentOcrPages([{ page: 1, width: result.width, height: result.height, lines }], {
    id: options.id,
    name: options.name ?? "Scan",
  });
}

export function scanPdfSource(
  result: ScanPdfResult,
  languages: readonly string[],
  options: SourceOptions = {},
): Source {
  const pages = result.pages.map((p) => pdfPointsPage(p.page, p, p.scale, recognised(p.lines, languages)));
  return { ...segmentOcrPages(pages, { id: options.id, name: options.name ?? "PDF" }), format: "pdf" };
}
