/**
 * Word Reader in the browser: unzips the .docx (JSZip), parses its XML and
 * hands the elements to `docxSegments.ts` (shared with the native app, which
 * unzips and parses in Rust).
 */

import type { Source } from "@orthodox-prayer-toolkit/core";
import {
  DocxWithoutDocumentError,
  readDocxElements,
  type ReadDocxOptions,
} from "@orthodox-prayer-toolkit/import/importDraft/docxSegments";

export { DocxWithoutDocumentError, type ReadDocxOptions } from "@orthodox-prayer-toolkit/import/importDraft/docxSegments";

export type DocxParts = {
  /** word/document.xml */
  document: string;
  /** word/styles.xml, when the file has one. */
  styles?: string | null;
};

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("The Word document is damaged (its XML cannot be read)");
  }
  return doc;
}

/** Parse the XML parts of a .docx into a Source. */
export function readDocxXml(parts: DocxParts, options: ReadDocxOptions = {}): Source {
  return readDocxElements(
    {
      document: parseXml(parts.document).documentElement,
      styles: parts.styles ? parseXml(parts.styles).documentElement : null,
    },
    options,
  );
}

/** Unzip a .docx and read it. */
export async function readDocx(data: Uint8Array, options: ReadDocxOptions = {}): Promise<Source> {
  const { default: JSZip } = await import("jszip");
  let zip: InstanceType<typeof JSZip>;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new DocxWithoutDocumentError();
  }
  const document = await zip.file("word/document.xml")?.async("string");
  if (!document) throw new DocxWithoutDocumentError();
  const styles = (await zip.file("word/styles.xml")?.async("string")) ?? null;
  return readDocxXml({ document, styles }, options);
}
