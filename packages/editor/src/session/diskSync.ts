import {
  patchCatalogText,
  readPrayerText,
  removeCatalogPath,
} from "../catalog";
import { getLayoutDraft, isLayoutDirty } from "../layoutDrafts";
import { textFileState } from "./choices";
import { conflicted, conflictGone } from "./conflict";
import { asEdited } from "./draftEdit";
import { tookOutside, type Beside } from "./history";
import { sameContent } from "./same";
import { reconcileVisibleVariants } from "../variant";
import { prayerName } from "./names";
import { putPrayerFromText } from "./operations";
import { resolveVisibleVariants } from "./visibleVariants";
import type {
  PrayerSessionState,
  SessionDraft,
  SessionOpResult,
} from "./types";

/**
 * Replace the session copy of `path` with what is on disk (`text`, or `null`
 * when the file is gone). Drops local edits. Keeps columns and undo history;
 * what gave way is a step of it (`tookOutside`).
 */
export function takeDiskVersion(
  state: PrayerSessionState,
  path: string,
  text: string | null,
  /** A print layout given up by the same press: the step holds it too. */
  beside?: Beside,
): PrayerSessionState {
  if (!state.catalog) return state;
  const drafts = { ...state.drafts };
  const current = drafts[path];

  if (text === null) {
    delete drafts[path];
    return {
      ...state,
      catalog: removeCatalogPath(state.catalog, path),
      drafts,
      selectedPath: state.selectedPath === path ? null : state.selectedPath,
    };
  }

  const catalog = patchCatalogText(state.catalog, path, text);
  // Invalid JSON / prayer: the catalog entry carries the error.
  const read = readPrayerText(text, state.catalog.libraryStylesRaw);
  const result = read.json ? read.result : null;
  if (!result?.ok) {
    // The selected path without a draft shows the invalid-prayer screen.
    delete drafts[path];
    return { ...state, catalog, drafts };
  }
  if (!current) {
    // A selected prayer that was invalid on disk opens once it is fixed.
    return state.selectedPath === path
      ? putPrayerFromText(state, path, text).state
      : { ...state, catalog };
  }

  const prayer = structuredClone(result.prayer);
  const fallback =
    reconcileVisibleVariants(current.visibleVariants, prayer.variants, null);
  const same = sameContent(current.prayer, prayer);
  const alone = same && beside ? { ...beside, alone: true as const } : beside;
  const next: SessionDraft = {
    prayer,
    saved: prayer,
    diskText: text,
    // A blank title that came from outside is listed at once.
    ...asEdited(result.warnings),
    visibleVariants:
      fallback.length > 0
        ? fallback
        : resolveVisibleVariants(
            prayer,
            catalog.root,
            path,
            catalog.manifest?.defaultVariant,
          ),
    dirty: false,
    history: same && !beside
      ? current.history
      : tookOutside(current.history, current.prayer, { work: current.dirty, beside: alone }),
  };
  drafts[path] = next;
  return { ...state, catalog, drafts };
}

/**
 * The folder watcher saw `path` change (`text`) or disappear (`null`).
 * Clean prayers follow the disk; prayers with unsaved edits keep them and get
 * a `diskConflict` the editor shows. Own writes (same text) are ignored.
 */
export function applyDiskChange(
  state: PrayerSessionState,
  path: string,
  text: string | null,
): SessionOpResult {
  if (!state.catalog) return { state, notices: [] };
  const current = state.drafts[path];

  const back = current && conflictGone(current, text);
  if (back) {
    const catalog = patchCatalogText(state.catalog, path, text!);
    return { state: { ...state, catalog, drafts: { ...state.drafts, [path]: back } }, notices: [] };
  }

  if (current && text !== null && text === current.diskText) {
    return { state, notices: [] };
  }

  // An unsaved print layout is unsaved work of the Prayer: a file removed under
  // it, or one that holds no Prayer any more, is asked about, not dropped.
  const unusable = current && textFileState(text, state.catalog.libraryStylesRaw) !== "readable";
  const layout = unusable ? getLayoutDraft(state.catalog.root, path) : undefined;

  if (current?.dirty || (layout && isLayoutDirty(layout))) {
    // Gone already, or moved away here before its new file is written.
    if (text === null && (current!.diskConflict === "deleted" || current!.diskText === undefined)) {
      return { state, notices: [] };
    }
    return {
      state: {
        ...state,
        drafts: {
          ...state.drafts,
          [path]: conflicted(current!, text),
        },
      },
      notices: [],
    };
  }

  if (text === null && !state.catalog.entries.some((e) => e.path === path)) {
    return { state, notices: [] };
  }

  const wasSelected = state.selectedPath === path;
  const next = takeDiskVersion(state, path, text);
  return {
    state: next,
    notices:
      wasSelected && text === null
        ? [{ color: "dark", title: "Deleted outside the app", message: prayerName(state, path) }]
        : [],
    dropCatalogPaths: text === null ? [path] : undefined,
  };
}

/**
 * After a catalog rescan, apply freshly read disk text to session drafts.
 * Clean prayers follow disk; unsaved ones keep local edits and get a conflict.
 */
export function applyReloadedDrafts(
  state: PrayerSessionState,
  files: ReadonlyArray<{ path: string; text: string | null }>,
): SessionOpResult {
  let next = state;
  const notices: SessionOpResult["notices"] = [];
  const dropCatalogPaths: string[] = [];
  for (const { path, text } of files) {
    const result = applyDiskChange(next, path, text);
    next = result.state;
    notices.push(...result.notices);
    if (result.dropCatalogPaths) dropCatalogPaths.push(...result.dropCatalogPaths);
  }
  return {
    state: next,
    notices,
    dropCatalogPaths: dropCatalogPaths.length > 0 ? dropCatalogPaths : undefined,
  };
}
