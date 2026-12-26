/**
 * The one rule for a Prayer whose file, or print layout file, changed or
 * vanished outside while the app holds unsaved work of it: it writes nothing,
 * neither text nor layout, until the user has chosen. Until then it stays
 * unsaved, whatever Undo brings back. Every writer of a Prayer asks here.
 */
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { getLayoutDraft } from "../layoutDrafts";
import type { DiskConflict, SessionDraft } from "./types";

/** Why `path` of the Library `root` (with its open `draft`) must not be written yet, or null. */
export function conflictOf(root: string, path: string, draft: SessionDraft | undefined): DiskConflict | null {
  return draft?.diskConflict ?? (getLayoutDraft(root, path)?.conflict ? "changed" : null);
}

/** Whether a draft differs from its file; one in conflict always does. */
export function isUnsaved(prayer: Prayer, saved: Prayer | undefined, conflict?: DiskConflict): boolean {
  return conflict !== undefined || !saved || prayer !== saved;
}

/** The draft in conflict: `disk` is what its file holds now (null: gone). */
export function conflicted(draft: SessionDraft, disk: string | null): SessionDraft {
  return {
    ...draft,
    dirty: true,
    diskConflict: disk === null ? "deleted" : "changed",
    diskText: disk ?? undefined,
    // What it was made from: a file that holds that again ends the conflict.
    conflictBase: draft.diskConflict ? draft.conflictBase : draft.diskText,
  };
}

/** The draft out of its conflict when the file holds again what it came from, else null. */
export function conflictGone(draft: SessionDraft, disk: string | null): SessionDraft | null {
  if (!draft.diskConflict || disk === null || disk !== draft.conflictBase) return null;
  const { diskConflict: _, conflictBase: __, ...rest } = draft;
  return { ...rest, diskText: disk, dirty: isUnsaved(draft.prayer, draft.saved) };
}
