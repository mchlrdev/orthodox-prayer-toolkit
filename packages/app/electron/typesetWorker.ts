/**
 * Utility process for the print view: hosts the Typst engine so its memory
 * (a few hundred MB for a long book) is freed when the main process stops it.
 */
import {
  typesetCompile,
  typesetInspectProfile,
  typesetPageSvg,
  typesetPdf,
  type TypesetPdfOptions,
} from "../typesetService";

export type TypesetRequest =
  | { id: number; type: "compile"; source: string }
  | { id: number; type: "svg"; page: number; hash?: string }
  | { id: number; type: "pdf"; source: string; options: TypesetPdfOptions }
  | { id: number; type: "profile"; bytes: Uint8Array };

export type TypesetReply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string };

const port = process.parentPort;

function run(request: TypesetRequest): Promise<unknown> {
  switch (request.type) {
    case "compile":
      return typesetCompile(request.source);
    case "svg":
      return typesetPageSvg(request.page, request.hash);
    case "pdf":
      return typesetPdf(request.source, request.options);
    case "profile":
      return typesetInspectProfile(request.bytes);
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
