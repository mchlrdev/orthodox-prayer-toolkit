import { parseVariantKey } from "@orthodox-prayer-toolkit/editor/variant";
import type { CellRange } from "./types";

/** The text surface on screen, for commands that come from outside it. */
export type EditorCommands = {
  openSpeakerMenu(): void;
  toggleNote(): void;
  /** Where the caret is (UTF-16), or null. */
  caret(): Omit<CellRange, "end"> | null;
};

let current: EditorCommands | null = null;

export const editorHandle = (): EditorCommands | null => current;

/** The text surface's selection, for the session code (`setSelectionSource`). */
export const editorProbe = {
  selection: "",
};

/** Where Find starts: the first hit from the caret on. */
export function findFrom() {
  const at = current?.caret();
  const col = at ? parseVariantKey(at.column) : null;
  return at && col ? { blockId: at.blockId, col, start: at.start } : null;
}

export function setEditorHandle(handle: EditorCommands | null): void {
  current = handle;
}
