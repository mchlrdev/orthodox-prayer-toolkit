/**
 * The layout's inserts on the pages (Core's `printInserts.ts` has the model):
 * their names, adding one after the right Block, and reading a picture for one.
 */
import { FileDialog } from "nsh/desktop";
import { readFile, stat } from "fs/promises";
import { basename } from "path";
import {
  addInsert,
  encodeBase64,
  INSERT_IMAGE_TYPES,
  INSERT_LABELS,
  MAX_INSERT_IMAGE_BYTES,
  newInsertId,
  setLayoutInserts,
  sniffImageMime,
  type PrintInsert,
} from "@orthodox-prayer-toolkit/core";
import { layoutNow, pickedBlock } from "./state";
import { focusedBlock } from "../app/ui";
import { session } from "../app/store";

/** What an insert is called on the pages. */
export function insertLabel(insert: PrintInsert): string {
  if (insert.type === "image") return insert.name ? `${INSERT_LABELS.image}: ${insert.name}` : INSERT_LABELS.image;
  if (insert.type === "pageBreak" && insert.to === "right") return `${INSERT_LABELS.pageBreak} to a right-hand page`;
  return INSERT_LABELS[insert.type];
}

export const insertLabels = (inserts: readonly PrintInsert[] | undefined): Record<string, string> =>
  Object.fromEntries((inserts ?? []).map((i) => [i.id, insertLabel(i)]));

/** The files the picker offers: every picture the print takes. */
const EXTENSIONS = [...Object.values(INSERT_IMAGE_TYPES), "jpeg"];
/** The files that may be dropped on the pages; a PDF is picked, not dropped (as today). */
export const DROPPED_EXTENSIONS = EXTENSIONS.filter((extension) => extension !== "pdf");

export type Picture = { data: string; name: string };

/** A file as the data URL an image insert holds, or why it cannot be one. */
export async function readPicture(path: string): Promise<Picture | { error: string }> {
  const name = basename(path);
  try {
    if ((await stat(path)).size > MAX_INSERT_IMAGE_BYTES) {
      return { error: `${name} is larger than ${MAX_INSERT_IMAGE_BYTES / 1024 / 1024} MB. Make it smaller first.` };
    }
    const bytes = new Uint8Array(await readFile(path));
    // The type comes from the file's content, not its name.
    const mime = sniffImageMime(bytes.subarray(0, 1024));
    if (!mime) {
      return { error: `${name} is not an image the print can use (PNG, JPEG, GIF, WebP, SVG or PDF).` };
    }
    return { data: `data:${mime};base64,${encodeBase64(bytes)}`, name };
  } catch (error) {
    return { error: `${name} could not be read. ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Asks for a picture file; null: none chosen. */
export async function choosePicture(): Promise<Picture | { error: string } | null> {
  const path = await FileDialog.openFile({
    title: "Choose an image",
    filters: [{ name: "Images", extensions: EXTENSIONS }],
  });
  return path ? readPicture(path) : null;
}

/** Where a new insert goes: after the picked insert, the Block of the caret or the picked one, else at the end. */
export function insertPlace(): string | null {
  const state = layoutNow();
  const ids = session().draft?.structure.map((b) => b.id) ?? [];
  const chosen = state.selection?.type === "insert" ? state.selection.id : null;
  const picked = (state.layout.inserts ?? []).find((i) => i.id === chosen);
  const caret = focusedBlock() ?? pickedBlock();
  return picked ? picked.after : caret && ids.includes(caret) ? caret : (ids[ids.length - 1] ?? null);
}

/** Adds an insert after `after` (a Block id, or null: before the first). */
export function addPrintInsert(insert: Omit<PrintInsert, "id" | "after">, after = insertPlace()): void {
  const state = layoutNow();
  const layout = state.layout;
  const id = newInsertId(layout.inserts);
  state.update((l) => setLayoutInserts(l, addInsert(l.inserts, { ...insert, id, after } as PrintInsert)));
  pickedBlock.set(null);
  layoutNow().selectInsert(id);
}
