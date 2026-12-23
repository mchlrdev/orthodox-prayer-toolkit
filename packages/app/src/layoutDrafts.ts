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
  layoutPathFor,
  sanitizeLayoutFile,
  type PrayerLayoutFile,
  type PrintProblem,
} from "@orthodox-prayer-toolkit/core";
import { getToolkitApi } from "./api";
import { notifyUncommittedChange } from "./appCommands";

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
  /** Why the file is never rewritten (not JSON, or from a newer app), else null. */
  readOnly: string | null;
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

/** Text the file would have; null: no file (the layout sets nothing). */
export function layoutText(file: PrayerLayoutFile): string | null {
  return isEmptyLayoutFile(file) ? null : layoutFileText(file);
}

export function isLayoutDirty(draft: LayoutDraft): boolean {
  return draft.readOnly === null && layoutText(draft.file) !== draft.cleanText;
}

/** A layout read from disk (`text` null: no file). */
export function parseLayout(text: string | null): Pick<LayoutDraft, "file" | "problems" | "readOnly" | "cleanText"> {
  const read = readLayout(text);
  return { ...read, cleanText: layoutText(read.file) };
}

function readLayout(text: string | null): Pick<LayoutDraft, "file" | "problems" | "readOnly"> {
  if (text === null) return { file: EMPTY_LAYOUT_FILE, problems: [], readOnly: null };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { file: EMPTY_LAYOUT_FILE, problems: [], readOnly: "The layout file is not valid JSON, so the app leaves it alone." };
  }
  const { file, problems, newer } = sanitizeLayoutFile(data);
  return {
    file,
    problems,
    readOnly: newer ? "The layout file was saved by a newer version of the app, so this one leaves it alone." : null,
  };
}

export function getLayoutDraft(root: string, prayerPath: string): LayoutDraft | undefined {
  return drafts.get(layoutDraftKey(root, prayerPath));
}

export function putLayoutDraft(draft: LayoutDraft): void {
  drafts.set(layoutDraftKey(draft.root, draft.prayerPath), draft);
  emit();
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
  putLayoutDraft({ ...draft, file });
}

/**
 * Reads the layout of a Prayer from disk. An unsaved layout stays as it is
 * (its edits win); a saved one takes what is on disk now.
 */
export async function loadLayout(root: string, prayerPath: string): Promise<void> {
  const api = getToolkitApi();
  const path = layoutPathFor(prayerPath);
  const text = (await api.exists(root, path)) ? await api.readText(root, path) : null;
  const current = getLayoutDraft(root, prayerPath);
  if (current && (isLayoutDirty(current) || current.savedText === text)) return;
  putLayoutDraft({ root, prayerPath, savedText: text, ...parseLayout(text) });
}

/** Writes the layout of a Prayer when it has unsaved changes. */
export async function saveLayout(root: string, prayerPath: string): Promise<void> {
  const draft = getLayoutDraft(root, prayerPath);
  if (!draft || !isLayoutDirty(draft)) return;
  const api = getToolkitApi();
  const path = layoutPathFor(prayerPath);
  const text = layoutText(draft.file);
  if (text === null) {
    if (await api.exists(root, path)) await api.deleteFile(root, path);
  } else {
    await api.writeText(root, path, text);
  }
  const now = getLayoutDraft(root, prayerPath) ?? draft;
  putLayoutDraft({ ...now, savedText: text, cleanText: text });
}

/** Prayer paths whose layout has unsaved changes (in `root`, or anywhere). */
export function dirtyLayoutPaths(root?: string | null): string[] {
  return [...drafts.values()].filter((d) => (root == null || d.root === root) && isLayoutDirty(d)).map((d) => d.prayerPath);
}

export function hasDirtyLayouts(): boolean {
  return dirtyLayoutPaths().length > 0;
}

export async function saveAllLayouts(): Promise<void> {
  for (const draft of [...drafts.values()]) {
    if (isLayoutDirty(draft)) await saveLayout(draft.root, draft.prayerPath);
  }
}

/** Drops unsaved layout changes: back to what is on disk. */
export function discardLayouts(): void {
  let changed = false;
  for (const [key, draft] of drafts) {
    if (!isLayoutDirty(draft)) continue;
    drafts.set(key, { ...draft, ...parseLayout(draft.savedText) });
    changed = true;
  }
  if (changed) emit();
}

/** Forgets layouts of another Library (after it was closed). */
export function forgetLayouts(keepRoot: string | null): void {
  for (const [key, draft] of drafts) if (draft.root !== keepRoot) drafts.delete(key);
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
