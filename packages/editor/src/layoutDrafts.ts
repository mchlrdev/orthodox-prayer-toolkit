/**
 * Print layouts (`{id}.layout.json`) open in this session, with what is on
 * disk. Layout edits stay here until Save, like Prayer edits: one Save writes
 * the Prayer and its layout, and leaving asks about both.
 */
import { useSyncExternalStore } from "react";
import {
  EMPTY_LAYOUT_FILE,
  isEmptyLayoutFile,
  layoutFileText,
  layoutWriteText,
  layoutPathFor,
  renameLayoutFileKind,
  sanitizeLayoutFile,
  type PrayerLayoutFile,
  type PrintProblem,
} from "@orthodox-prayer-toolkit/core";
import { getToolkitApi } from "./host";
import { trashWord } from "./trashWord";
import { notifyUncommittedChange } from "./appCommands";
import { sameContent } from "./session/same";
import { plainError } from "./session/plainError";
import type { TrashOutcome } from "./host";

export type LayoutDraft = {
  root: string;
  prayerPath: string;
  file: PrayerLayoutFile;
  /** File text on disk (null: no file). */
  savedText: string | null;
  /** The saved layout as this app writes it: edits differ from it. */
  cleanText: string | null;
  /** Values in the file the app could not read (they were dropped). */
  problems: PrintProblem[];
  /** Why the file is never rewritten (from a newer app; not JSON and there is no Trash), else null. */
  readOnly: string | null;
  /**
   * The file as last read is one the app cannot read. A damaged one is never
   * written over: a save moves it to the Trash first.
   */
  unreadable?: "damaged" | "newer";
  /** Its disk took no damaged file into the Trash: it has none. */
  noTrash?: true;
  /** The file changed outside under unsaved edits: nothing is written until the user picks one. */
  conflict?: boolean;
  /**
   * In conflict since a restore: the file is newer than what the work began
   * from (`base`, the recovery copy's mark of it). Only the user ends this.
   */
  restored?: { base: string | null };
};

const drafts = new Map<string, LayoutDraft>();
const listeners = new Set<() => void>();
let version = 0;

function emit(): void {
  version++;
  for (const listener of listeners) listener();
  // The window's "edited" mark and Save follow layouts too.
  notifyUncommittedChange();
}

export function layoutDraftKey(root: string, prayerPath: string): string {
  return `${root}\n${prayerPath}`;
}

const serialized = new WeakMap<PrayerLayoutFile, string | null>();

/** Text the file would have; null: no file (the layout sets nothing). */
export function layoutText(file: PrayerLayoutFile): string | null {
  const known = serialized.get(file);
  if (known !== undefined) return known;
  const text = isEmptyLayoutFile(file) ? null : layoutFileText(file);
  serialized.set(file, text);
  return text;
}

/** One in conflict stays unsaved, whatever Undo brings back. */
export function isLayoutDirty(draft: LayoutDraft): boolean {
  return draft.readOnly === null && (draft.conflict === true || layoutText(draft.file) !== draft.cleanText);
}

type ReadLayout = Pick<LayoutDraft, "file" | "problems" | "readOnly" | "unreadable">;

/** A layout read from disk (`text` null: no file). */
export function parseLayout(text: string | null): ReadLayout & Pick<LayoutDraft, "cleanText"> {
  const read = readLayout(text);
  return { ...read, cleanText: layoutText(read.file) };
}

function readLayout(text: string | null): ReadLayout {
  const read = (file: PrayerLayoutFile, problems: PrintProblem[] = []): ReadLayout => ({
    file,
    problems,
    readOnly: null,
    unreadable: undefined,
  });
  if (text === null) return read(EMPTY_LAYOUT_FILE);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Where it can go to the Trash, a new layout can take its place.
    const readOnly = getToolkitApi().trashText ? null : "The layout file is damaged, so the app leaves it alone.";
    return { ...read(EMPTY_LAYOUT_FILE), readOnly, unreadable: "damaged" };
  }
  const { file, problems, newer } = sanitizeLayoutFile(data);
  if (!newer) return read(file, problems);
  const readOnly = "The layout file was saved by a newer version of the app, so this one leaves it alone.";
  return { ...read(file, problems), readOnly, unreadable: "newer" };
}

export function getLayoutDraft(root: string, prayerPath: string): LayoutDraft | undefined {
  return drafts.get(layoutDraftKey(root, prayerPath));
}

export function putLayoutDraft(draft: LayoutDraft): void {
  drafts.set(layoutDraftKey(draft.root, draft.prayerPath), draft);
  emit();
}

/** What the session's history takes note of. */
export type LayoutWatcher = {
  /** The user changed a layout from `before` to `after`. */
  edited: (root: string, prayerPath: string, before: PrayerLayoutFile, after: PrayerLayoutFile) => void;
  /**
   * A layout gave way to its file's. `outside`: the one there was, when another
   * program wrote the file; null when the user chose the file or discarded.
   */
  replaced: (root: string, prayerPath: string, outside: PrayerLayoutFile | null) => void;
  /** The file of an unsaved layout cannot be read: nothing shows it otherwise. */
  unread: (root: string, prayerPath: string, error: unknown) => void;
};
let watcher: LayoutWatcher | null = null;

export function watchLayouts(next: LayoutWatcher): () => void {
  watcher = next;
  return () => {
    if (watcher === next) watcher = null;
  };
}

/** An Undo or Redo: the layout of the step's other side. */
export function putStepLayout(root: string, prayerPath: string, file: PrayerLayoutFile): void {
  const draft = getLayoutDraft(root, prayerPath);
  // Nothing older goes over a file the app must not write.
  if (draft && draft.readOnly === null) putLayoutDraft({ ...draft, file });
}

/** The Prayer got another file: its layout goes along, with what Undo knows of it. */
export function moveLayoutDraft(root: string, from: string, to: string): void {
  const draft = getLayoutDraft(root, from);
  if (!draft) return;
  drafts.delete(layoutDraftKey(root, from));
  putLayoutDraft({ ...draft, prayerPath: to });
}

/** Changes the layout of a Prayer already loaded; no-op when it is not. */
export function changeLayoutFile(
  root: string,
  prayerPath: string,
  change: (file: PrayerLayoutFile) => PrayerLayoutFile,
): void {
  const draft = getLayoutDraft(root, prayerPath);
  if (!draft) return;
  const file = change(draft.file);
  if (file === draft.file) return;
  watcher?.edited(root, prayerPath, draft.file, file);
  putLayoutDraft({ ...draft, file });
}

/** Tells the history when what `read` took from the file replaces the layout of `before`. */
function replaced(before: LayoutDraft, read: ReadLayout, outside: boolean): void {
  const { root, prayerPath } = before;
  // No step leads over a file the app must not write, or back to what stood in for one it could not read.
  if (read.readOnly !== null || before.unreadable) return void watcher?.replaced(root, prayerPath, null);
  // By value: the same settings written in another order replace nothing.
  if (!sameContent(before.file, read.file)) watcher?.replaced(root, prayerPath, outside ? before.file : null);
}

/**
 * The layout file holds `text` (null: no file). An unsaved layout stays as it
 * is (its edits win); a saved one takes what is on disk now.
 */
export function takeLayoutText(root: string, prayerPath: string, text: string | null): void {
  const current = getLayoutDraft(root, prayerPath);
  const read = parseLayout(text);
  if (current && current.savedText === text) {
    // The file holds again what the layout was made from: nothing to choose.
    // Not so after a restore (`savedText` is not what it was made from), nor
    // where a damaged file has no Trash: it is as unwritable as before.
    const conflict = !!(current.conflict && (current.restored || current.noTrash));
    if (conflict !== !!current.conflict || read.unreadable !== current.unreadable) {
      putLayoutDraft({ ...current, conflict, unreadable: read.unreadable });
    }
    return;
  }
  if (current && isLayoutDirty(current)) {
    return putLayoutDraft({ ...current, conflict: true, unreadable: read.unreadable });
  }
  if (current) replaced(current, read, true);
  putLayoutDraft({ root, prayerPath, savedText: text, ...read });
}

/**
 * Reads the layout of a Prayer from disk. A file that cannot be read is said
 * on the pages' problem line and left alone; unsaved edits stay as they are.
 */
export async function loadLayout(root: string, prayerPath: string): Promise<void> {
  let text: string | null;
  try {
    text = await readText(root, layoutPathFor(prayerPath));
  } catch (error) {
    const current = getLayoutDraft(root, prayerPath);
    if (!current || !isLayoutDirty(current)) {
      const why = "The print layout file cannot be read.";
      putLayoutDraft({ root, prayerPath, savedText: null, ...parseLayout(null), problems: [{ path: "/", message: why }], readOnly: why });
    } else watcher?.unread(root, prayerPath, error);
    throw error;
  }
  takeLayoutText(root, prayerPath, text);
}

const readText = async (root: string, path: string): Promise<string | null> => {
  const api = getToolkitApi();
  return (await api.exists(root, path)) ? api.readText(root, path) : null;
};

/**
 * A layout recovered after a crash, unsaved over the file as it is now
 * (`text`). `asBefore`: that file is what the edits began from; else they are
 * in conflict. The layout it took the place of, or null: nothing changed.
 */
export function restoreLayout(
  root: string,
  prayerPath: string,
  text: string | null,
  file: PrayerLayoutFile,
  from: { asBefore: boolean; base: string | null },
): PrayerLayoutFile | null {
  const read = parseLayout(text);
  const current = getLayoutDraft(root, prayerPath);
  const previous = current?.file ?? read.file;
  if (read.readOnly !== null || layoutText(file) === layoutText(previous)) return null;
  const conflict = !from.asBefore || current?.conflict === true;
  const restored = conflict ? { base: from.base } : undefined;
  putLayoutDraft({ root, prayerPath, savedText: text, ...read, file, conflict, restored });
  return previous;
}

/**
 * Settles a conflict: the edits stay, and the next save overwrites what is on
 * disk now. A damaged file goes to the Trash here. Why they cannot be written
 * over what is there, or null.
 */
export async function keepLayout(root: string, prayerPath: string): Promise<string | null> {
  const text = await readText(root, layoutPathFor(prayerPath));
  const read = parseLayout(text);
  let draft = getLayoutDraft(root, prayerPath);
  if (!draft) return null;
  if (read.readOnly !== null && isLayoutDirty(draft)) return read.readOnly;
  if (read.unreadable === "damaged") {
    // Here and not at the write: a Trash that fails leaves the conflict to choose again.
    await binDamaged(root, prayerPath, text!);
    draft = getLayoutDraft(root, prayerPath) ?? draft;
    putLayoutDraft({ ...draft, problems: [], readOnly: null, conflict: false, restored: undefined });
  } else {
    putLayoutDraft({ ...draft, ...read, file: draft.file, savedText: text, conflict: false, restored: undefined });
  }
  return null;
}

/**
 * Moves a damaged layout file to the Trash; then there is no file, and the
 * edits are unsaved until one is written. Throws the reason when it stays.
 */
async function binDamaged(root: string, prayerPath: string, text: string): Promise<void> {
  const api = getToolkitApi();
  const stays = `The damaged layout file could not be moved to the ${trashWord()}.`;
  let outcome: TrashOutcome;
  try {
    outcome = await api.trashText!(root, layoutPathFor(prayerPath), text);
  } catch (err) {
    throw new Error(`${stays} ${plainError(err)}`);
  }
  const draft = getLayoutDraft(root, prayerPath);
  if (!draft) return;
  if (outcome === "no-trash") {
    // The choice left is to give the edits up.
    putLayoutDraft({ ...draft, conflict: true, noTrash: true });
    throw new Error(`${stays} There is no ${trashWord()} for it.`);
  }
  if (outcome === "changed") {
    putLayoutDraft({ ...draft, conflict: true });
    throw new Error("The print layout changed outside the app. Choose a version, then save.");
  }
  putLayoutDraft({ ...draft, savedText: null, cleanText: null, readOnly: null, unreadable: undefined });
}

/** Settles a conflict: the edits go, what is on disk now is taken. */
export async function reloadLayout(root: string, prayerPath: string): Promise<void> {
  const text = await readText(root, layoutPathFor(prayerPath));
  const read = parseLayout(text);
  const draft = getLayoutDraft(root, prayerPath);
  if (draft) replaced(draft, read, false);
  putLayoutDraft({ root, prayerPath, savedText: text, ...read });
}

/**
 * A Kind was renamed in the Library: an open layout follows and keeps its
 * unsaved edits. `written`: the file text the rename read and what it wrote
 * in its place (null: the file was not written).
 */
export function renameLayoutDraftKind(
  root: string,
  prayerPath: string,
  from: string,
  to: string,
  written: { before: string; after: string } | null,
): void {
  const draft = getLayoutDraft(root, prayerPath);
  if (!draft || draft.readOnly !== null) return;
  const file = renameLayoutFileKind(draft.file, from, to);
  if (!written) return putLayoutDraft({ ...draft, file });
  const { after } = written;
  // The draft never saw what the file held before this rename.
  const unseen = draft.savedText !== written.before;
  if (!unseen) putLayoutDraft({ ...draft, file, savedText: after, cleanText: parseLayout(after).cleanText });
  else if (isLayoutDirty(draft)) putLayoutDraft({ ...draft, file, conflict: true });
  else {
    const read = parseLayout(after);
    replaced({ ...draft, file }, read, true);
    putLayoutDraft({ ...draft, savedText: after, ...read });
  }
}

/**
 * Writes the layout of a Prayer when it has unsaved changes. A file changed
 * since it was read is left alone and the call fails, until the conflict is
 * settled (`keepLayout`, `reloadLayout`).
 */
export async function saveLayout(root: string, prayerPath: string): Promise<void> {
  const draft = getLayoutDraft(root, prayerPath);
  if (!draft || !isLayoutDirty(draft)) return;
  const api = getToolkitApi();
  const path = layoutPathFor(prayerPath);
  let expected = draft.savedText;
  if (!draft.conflict && expected !== null && parseLayout(expected).unreadable === "damaged") {
    await binDamaged(root, prayerPath, expected);
    expected = null;
  }
  const text = layoutWriteText(draft.file, expected);
  let done = false;
  if (!draft.conflict) {
    if (text !== null) done = await api.replaceText(root, path, expected, text);
    else {
      const current = await readText(root, path);
      done = current === null || (expected !== null && (await api.deleteText(root, path, expected)));
    }
  }
  const now = getLayoutDraft(root, prayerPath) ?? draft;
  if (!done) {
    putLayoutDraft({ ...now, conflict: true });
    throw new Error("The print layout changed outside the app. Choose a version, then save.");
  }
  putLayoutDraft({ ...now, savedText: text, cleanText: layoutText(draft.file), conflict: false, restored: undefined, unreadable: undefined });
}

/** The layouts with unsaved changes. */
export function dirtyLayouts(): LayoutDraft[] {
  return [...drafts.values()].filter(isLayoutDirty);
}

/** Prayer paths whose layout has unsaved changes (in `root`, or anywhere). */
export function dirtyLayoutPaths(root?: string | null): string[] {
  return dirtyLayouts().filter((d) => root == null || d.root === root).map((d) => d.prayerPath);
}

export function hasDirtyLayouts(): boolean {
  return dirtyLayoutPaths().length > 0;
}

/** Forgets the layout of a deleted Prayer, unsaved changes and all: nothing may write it again. */
export function forgetLayout(root: string, prayerPath: string): void {
  if (drafts.delete(layoutDraftKey(root, prayerPath))) emit();
}

/** Drops unsaved layout changes: back to what is on disk now. */
export async function discardLayouts(): Promise<void> {
  for (const { root, prayerPath, savedText } of dirtyLayouts()) {
    // Read again: the file may have changed since. Unreadable now: as last read.
    const text = await readText(root, layoutPathFor(prayerPath)).catch(() => savedText);
    const draft = getLayoutDraft(root, prayerPath);
    if (!draft) continue;
    const read = parseLayout(text);
    replaced(draft, read, false);
    putLayoutDraft({ root, prayerPath, savedText: text, ...read });
  }
}

/** Forgets the saved layouts of another Library (after it was closed). */
export function forgetLayouts(keepRoot: string | null): void {
  for (const [key, draft] of drafts) if (draft.root !== keepRoot && !isLayoutDirty(draft)) drafts.delete(key);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders when any layout draft changes; returns a counter. */
export function useLayoutDrafts(): number {
  return useSyncExternalStore(subscribe, () => version);
}
