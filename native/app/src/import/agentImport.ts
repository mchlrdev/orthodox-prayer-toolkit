/**
 * The Import draft as Agent access uses it: an agent hands over text or HTML,
 * or the user picks a file for it. No path or web address comes from the agent,
 * and what it hands over is marked so.
 */
import { readText, type ImportOp, type Source } from "@orthodox-prayer-toolkit/core";
import { PdfWithoutTextError } from "@orthodox-prayer-toolkit/import/importDraft/pdfLayout";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { FileDialog } from "nsh/desktop";
import { basename } from "path";
import type { ImportRequest, Written } from "../../../../packages/agent/src";
import { bringForward } from "../app/lifecycle";
import { session } from "../app/store";
import { closeOverlays } from "../app/ui";
import { readDocxFile, readHtmlText, readPdfFile, readTextFile } from "../platform/readers";
import { discardImport, importDialogOpen, importing, imports, saveDraft, attachSource, type SourceFile } from "./store";
import { addLanguageTarget } from "./ui";

/** The name of a Source an agent handed over as text: nothing to check it against. */
export const HANDED_OVER = "Handed over by an agent";

const BY_AGENT = { by: "agent" } as const;
const FILE_TYPES = ["pdf", "docx", "html", "htm", "xhtml", "txt", "md"];
const IN_THE_APP = "the user imports it with Import… in the app";

type ReadSource = { source: Source; file: SourceFile | null; hint: string };

/** A file the user picks now, or why there is none. */
async function pickFile(id: { id?: string }): Promise<ReadSource | string> {
  const path = await FileDialog.openFile({
    title: "Choose a file for the agent",
    filters: [{ name: "Text and documents", extensions: FILE_TYPES }],
  });
  if (!path) return "The user chose no file; nothing was imported";
  const name = basename(path);
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!FILE_TYPES.includes(extension)) return `Only text, Word, HTML and PDF files; for a picture or a scan, ${IN_THE_APP}`;
  const options = { ...id, name };
  try {
    if (extension === "pdf") return { source: await readPdfFile(path, options), file: { path }, hint: name };
    if (extension === "docx") return { source: await readDocxFile(path, options), file: null, hint: name };
    const content = await readTextFile(path);
    const source = /^x?html?$/.test(extension) ? await readHtmlText(content, options) : readText(content, options);
    return { source, file: null, hint: name };
  } catch (error) {
    if (error instanceof PdfWithoutTextError) return `This PDF is a scan and needs text recognition: ${IN_THE_APP}`;
    const message = error instanceof Error ? error.message : String(error);
    // The system's own words name a path.
    return /os error/i.test(message) ? "The file cannot be opened" : message;
  }
}

async function handedOver(from: { text: string } | { html: string }, id: { id?: string }): Promise<ReadSource> {
  const options = { ...id, name: HANDED_OVER };
  const source = "html" in from ? await readHtmlText(from.html, options) : readText(from.text, options);
  return { source: { ...source, byAgent: true }, file: null, hint: "" };
}

export async function agentImportSource(request: ImportRequest): Promise<Written> {
  if (importDialogOpen()) return { problem: "A dialog is open in the app; ask the user to close it first" };
  await bringForward();
  closeOverlays();
  flushPendingEdits();
  const root = session().library?.root;
  const begun = imports().draft.session;
  /** The draft as it was when the source began to be read. */
  const unchanged = imports().draft.revision();
  const variant = { lang: request.lang.trim(), variant: request.variant.trim() };
  const origin = request.origin?.trim() ?? "";
  const draft = imports().draft.currentDraft();
  const target = request.add && draft ? addLanguageTarget(draft, imports().draft.newSourceId()) : null;
  if (target?.taken.some((t) => t.lang === variant.lang && t.variant === variant.variant)) {
    return { problem: `The draft has ${variant.lang}/${variant.variant} already` };
  }
  const { from } = request;
  if ("column" in from) {
    if (!target?.columns.some((c) => c.column === from.column)) {
      const there = target?.columns.map((c) => c.column).join(", ");
      return { problem: there ? `The source has these text columns: ${there}` : "The source has no further text column" };
    }
    const started = attachSource({ column: from.column, origin, variant }, true, null, BY_AGENT);
    if (!started) {
      return { problem: "The column could not be added" };
    }
    await started;
    return {};
  }

  const id = target ? { id: target.sourceId } : {};
  const read = "file" in from ? await pickFile(id) : await handedOver(from, id);
  if (typeof read === "string") return { problem: read };
  const { source, file, hint } = read;
  if (source.segments.length === 0) return { problem: "No text found in the source" };
  // Reading takes a while, and the user is free meanwhile.
  // A new import replaces the draft, so a change to it counts too; a language is only added to it.
  const changed = !target && imports().draft.revision() !== unchanged;
  if (session().library?.root !== root || imports().draft.session !== begun || changed || importDialogOpen()) {
    return { problem: "The app changed while the source was read; nothing was imported" };
  }
  const input = { source, origin: origin || hint, variant };
  if (!target && importing()) discardImport();
  const started = attachSource(input, !!target, file, BY_AGENT);
  if (!started) return { problem: "The language could not be added" };
  await started;
  return {};
}

export function agentApplyImport(ops: ImportOp[]): Written & { undo?: () => void } {
  flushPendingEdits();
  const before = imports().draft.currentDraft();
  if (!before || !imports().draft.apply(ops, { origin: BY_AGENT })) return { problem: "The draft refused the change" };
  const after = imports().draft.currentDraft();
  if (after === before) return {};
  // Only while nothing came after it, whatever the model has put in since.
  return { undo: () => void imports().draft.takeBack({ before, after: after! }) };
}

export async function agentSaveImport(ops: ImportOp[]): Promise<Written> {
  if (importDialogOpen()) return { problem: "A dialog is open in the app; ask the user to close it first" };
  flushPendingEdits();
  const problem = await saveDraft(ops);
  if (problem === null) return {};
  return { problem: problem || "The app could not create the file; it shows the reason" };
}
