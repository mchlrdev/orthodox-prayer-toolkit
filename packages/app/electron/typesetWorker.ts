/**
 * Utility process for the print view: hosts the Typst engine so its memory
 * (a few hundred MB for a long book) is freed when the main process stops it.
 */
import {
  typesetAddFontDir,
  typesetCompile,
  typesetFamilies,
  typesetInspectProfile,
  typesetPageSvg,
  typesetPdf,
  typesetSetFiles,
  typesetWarm,
  type TypesetFiles,
  type TypesetPdfOptions,
  type TypesetSlot,
} from "../typesetService";

export type TypesetRequest =
  | { id: number; type: "compile"; source: string; slot: TypesetSlot }
  | { id: number; type: "svg"; page: number; hash?: string; slot: TypesetSlot }
  | { id: number; type: "pdf"; source: string; options: TypesetPdfOptions; slot: TypesetSlot }
  | { id: number; type: "profile"; bytes: Uint8Array }
  | { id: number; type: "families" }
  | { id: number; type: "files"; files: TypesetFiles }
  | { id: number; type: "fontDir"; dir: string }
  | { id: number; type: "warm" };

export type TypesetReply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string };

const port = process.parentPort;

function run(request: TypesetRequest): Promise<unknown> {
  switch (request.type) {
    case "compile":
      return typesetCompile(request.source, request.slot);
    case "svg":
      return typesetPageSvg(request.page, request.hash, request.slot);
    case "pdf":
      return typesetPdf(request.source, request.options, request.slot);
    case "profile":
      return typesetInspectProfile(request.bytes);
    case "families":
      return typesetFamilies();
    case "files":
      return typesetSetFiles(request.files);
    case "fontDir":
      return typesetAddFontDir(request.dir);
    case "warm":
      return typesetWarm();
  }
}

port.on("message", ({ data }: { data: TypesetRequest }) => {
  run(data).then(
    (value) => port.postMessage({ id: data.id, ok: true, value } satisfies TypesetReply),
    (err: unknown) =>
      port.postMessage({
        id: data.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies TypesetReply),
  );
});
