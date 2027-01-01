/**
 * The one way a Prayer's text and print layout are written to the Library:
 * Save, Save all, "Save my version", leaving, an agent's save. A Prayer in
 * conflict (`conflict.ts`) is left out whole, neither text nor layout.
 */
import { resolveDisplayTitle, type ValidationError, type Prayer } from "@orthodox-prayer-toolkit/core";
import { entryFromPrayer, recomputeCatalogIndex } from "../catalog/build";
import type { PrayerToolkitApi } from "../host";
import { trashWord } from "../trashWord";
import { dirtyLayouts, getLayoutDraft, isLayoutDirty, keepLayout, moveLayoutDraft, saveLayout } from "../layoutDrafts";
import type { ActiveVariant } from "../variant";
import { moveExportPrefs, removeExportPrefs } from "../exportPrefs";
import { movePrayerView, savePrayerView } from "../viewPrefs";
import { canWrite, textFileState } from "./choices";
import { validateDraft } from "./draftEdit";
import { conflicted, conflictOf } from "./conflict";
import { STYLES_UNREADABLE_MESSAGE, stylesFileUnreadable } from "./libraryFiles";
import { prayerName, prayerNames } from "./names";
import { setDraftErrors } from "./operations";
import { persistPrayer, warningNotice, writeRefusal } from "./persistPrayer";
import { plainError } from "./plainError";
import type { PrayerSessionState, SessionNotice, SessionOpResult } from "./types";
import type { TrashOutcome } from "../host";

type Work = { root: string; path: string };

type Moved = (root: string, from: string, to: string) => void;
const movedListeners = new Set<Moved>();

/** A save gave a Prayer another file (its id was changed). */
export function onPrayerMoved(listener: Moved): () => void {
  movedListeners.add(listener);
  return () => movedListeners.delete(listener);
}

const layoutUnsaved = (root: string, path: string): boolean => {
  const layout = getLayoutDraft(root, path);
  return layout !== undefined && isLayoutDirty(layout);
};

/** Whether `path` of the open Library has unsaved text or an unsaved layout. */
export function hasUnsavedWork(state: PrayerSessionState, path: string): boolean {
  return state.drafts[path]?.dirty === true || (state.catalog !== null && layoutUnsaved(state.catalog.root, path));
}

/** Prayers with unsaved text, then those with only an unsaved layout. */
function unsavedWork(state: PrayerSessionState): Work[] {
  const root = state.catalog!.root;
  const texts = Object.keys(state.drafts).filter((path) => state.drafts[path]!.dirty);
  const layouts = dirtyLayouts()
    .filter((d) => d.root !== root || !texts.includes(d.prayerPath))
    .map((d) => ({ root: d.root, path: d.prayerPath }));
  return [...texts.map((path) => ({ root, path })), ...layouts];
}

/**
 * Why a draft must not be written yet, or null: an old-format file is only
 * half migrated in memory while styles.json cannot be read (its legacy
 * speaker tokens are unknown), so writing it would lose speaker flags.
 */
export function saveBlockedReason(state: PrayerSessionState, path: string): string | null {
  const catalog = state.catalog;
  if (!catalog || !stylesFileUnreadable(catalog)) return null;
  const entry = catalog.entries.find((e) => e.path === path);
  if (!entry?.needsMigration) return null;
  return `“${prayerName(state, path)}”: ${STYLES_UNREADABLE_MESSAGE}`;
}

/** The file is not what the draft came from: the draft stays, the user decides. */
function setConflict(state: PrayerSessionState, path: string, disk: string | null): PrayerSessionState {
  const draft = state.drafts[path];
  return draft ? { ...state, drafts: { ...state.drafts, [path]: conflicted(draft, disk) } } : state;
}

function applyPersistedPath(
  state: PrayerSessionState,
  fromPath: string,
  toPath: string,
  prayer: Prayer,
  visibleVariants: ActiveVariant[],
  diskText: string,
  warnings: ValidationError[],
): PrayerSessionState {
  if (!state.catalog) return state;
  const catalog = state.catalog;
  const drafts = { ...state.drafts };
  if (toPath !== fromPath) {
    delete drafts[fromPath];
    movePrayerView(catalog.root, fromPath, toPath);
    // A deleted Prayer may have left choices under the new name: not this one's.
    removeExportPrefs(catalog.root, toPath);
    moveExportPrefs(catalog.root, fromPath, toPath);
    moveLayoutDraft(catalog.root, fromPath, toPath);
  }
  const previous = state.drafts[fromPath];
  drafts[toPath] = {
    prayer,
    errors: [],
    warnings,
    visibleVariants,
    dirty: false,
    history: previous?.history,
    saved: prayer,
    diskText,
  };
  savePrayerView(catalog.root, toPath, visibleVariants);
  const selectedPath = state.selectedPath === fromPath ? toPath : state.selectedPath;
  return { ...state, catalog, drafts, selectedPath };
}

/** A Prayer in conflict waits for the user's choice; save leaves it alone. */
function conflictNotice(title: string, state: PrayerSessionState, paths: string[]): SessionNotice {
  const gone = paths.length === 1 && state.drafts[paths[0]!]?.diskConflict === "deleted";
  return {
    color: "accent",
    title,
    message: `${prayerNames(state, paths)} ${paths.length === 1 ? "was" : "were"} ${gone ? "deleted" : "changed"} outside the app. Open ${
      paths.length === 1 ? "it" : "each one"
    } and choose a version.`,
  };
}

async function write(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  work: readonly Work[],
  how: "one" | "all",
  overMine: boolean,
): Promise<SessionOpResult> {
  let next = state;
  // Collision checks see earlier writes immediately, even before the final sort.
  const entries = new Map(state.catalog!.entries.map(entry => [entry.path, entry]));
  const saved: string[] = [];
  /** Left out: the Prayer's file is in conflict, or only its layout's. */
  const held: string[] = [];
  const heldLayouts: string[] = [];
  const warnings: SessionNotice[] = [];
  const dropCatalogPaths: string[] = [];
  const movedPaths: Record<string, string> = {};
  const cannot = how === "one" ? "Cannot save" : "Cannot save all";
  const result = (notices: SessionNotice[]): SessionOpResult => ({
    state: saved.length ? {
      ...next,
      catalog: recomputeCatalogIndex({ ...next.catalog!, entries: [...entries.values()] }),
    } : next,
    notices,
    dropCatalogPaths: dropCatalogPaths.length > 0 ? dropCatalogPaths : undefined,
    movedPaths: dropCatalogPaths.length > 0 ? movedPaths : undefined,
  });
  /** Nothing further is written. */
  const stop = (title: string, message: string) => result([{ color: "accent", title, message }]);

  for (const { root, path } of work) {
    const here = root === next.catalog!.root;
    const draft = () => (here ? next.drafts[path] : undefined);
    if (!draft()?.dirty && !layoutUnsaved(root, path)) continue;
    /** "Save my version" writes each part where it can (choices.ts); else it stays. */
    let skipText = false;
    let skipLayout = false;
    /** The text's file holds no Prayer: it goes to the Trash before the text is written. */
    let damaged = false;
    try {
      if (overMine) {
        // Keeping may move a damaged layout file to the Trash: not for a text that cannot be written.
        const why = draft()?.dirty ? saveBlockedReason(next, path) : null;
        if (why) return stop(cannot, why);
        const open = draft();
        if (open?.diskConflict) {
          const file = textFileState(open.diskText, next.catalog!.libraryStylesRaw);
          skipText = !canWrite(file, !!api.trashText && !open.noTrash);
          damaged = !skipText && file === "damaged";
        }
        const layout = getLayoutDraft(root, path);
        // Known to have no Trash: nothing to try, the text goes on without it.
        const stuck = layout?.unreadable === "damaged" && layout.noTrash;
        const layoutWhy = !layout?.conflict ? null : stuck ? "The damaged layout file cannot be written over." : await keepLayout(root, path);
        skipLayout = layoutWhy !== null;
        const writes = (open?.dirty && !skipText) || (layoutUnsaved(root, path) && !skipLayout);
        if (!writes) return stop(cannot, layoutWhy ?? `“${prayerName(next, path)}”: the file cannot be written over.`);
      } else {
        // The watcher may not have told yet: the layout does not go out before the text is known to be ours.
        const open = draft();
        if (open && layoutUnsaved(root, path) && !conflictOf(root, path, open)) {
          const disk = (await api.exists(root, path)) ? await api.readText(root, path) : null;
          // As the watcher decides: a saved text follows its file, unless that is gone.
          if (disk !== (open.diskText ?? null) && (open.dirty || disk === null)) next = setConflict(next, path, disk);
        }
        if (conflictOf(root, path, draft())) {
          (draft()?.diskConflict ? held : heldLayouts).push(path);
          continue;
        }
      }
    } catch (err) {
      return stop(cannot, `“${prayerName(next, path)}”: ${plainError(err)}`);
    }

    const blocked = draft()?.dirty ? saveBlockedReason(next, path) : null;
    if (blocked) return stop(cannot, blocked);

    // The layout first: saving a renamed Prayer moves its layout file along.
    if (layoutUnsaved(root, path) && !skipLayout) {
      try {
        await saveLayout(root, path);
      } catch (err) {
        if (getLayoutDraft(root, path)?.conflict) {
          heldLayouts.push(path);
          continue;
        }
        const name = how === "one" ? null : `“${prayerName(next, path)}”`;
        const what = draft()?.dirty
          ? `${name ?? "The prayer"} and its print layout were not saved.`
          : `The print layout${name ? ` of ${name}` : ""} was not saved.`;
        return stop("Not saved", `${what} ${plainError(err)}`);
      }
    }

    let current = draft();
    if (!current?.dirty || skipText) continue;
    const checked = validateDraft(current.prayer);
    const errors = checked.ok ? [] : checked.errors;
    const found = checked.warnings;
    if (how === "one") next = setDraftErrors(next, path, errors, found);
    if (damaged) {
      // Trash first, then write; only where the write can be made.
      const refused = writeRefusal(path, current.prayer, entries.values(), checked);
      if (refused) return stop(cannot, refused);
      const stays = `“${prayerName(next, path)}”: the damaged file could not be moved to the ${trashWord(api)}.`;
      let outcome: TrashOutcome;
      try {
        outcome = await api.trashText!(root, path, current.diskText!);
      } catch (err) {
        return stop(cannot, `${stays} ${plainError(err)}`);
      }
      if (outcome === "no-trash") {
        // The choice left is to give the edits up.
        next = { ...next, drafts: { ...next.drafts, [path]: { ...draft()!, noTrash: true } } };
        return stop(cannot, `${stays} There is no ${trashWord(api)} for it.`);
      }
      if (outcome === "changed") {
        next = setConflict(next, path, (await api.exists(root, path)) ? await api.readText(root, path) : null);
        held.push(path);
        continue;
      }
      // There is no file now: the work is unsaved until one is written.
      const { diskText: _, diskConflict: __, conflictBase: ___, ...rest } = draft()!;
      next = { ...next, drafts: { ...next.drafts, [path]: rest } };
      current = rest;
    }
    const written = await persistPrayer(api, root, path, current.prayer, current.diskText ?? null, entries.values(), checked);
    if (!written.ok) {
      if (written.disk) {
        next = setConflict(next, path, written.disk.text);
        held.push(path);
        continue;
      }
      next = setDraftErrors(next, path, errors, found);
      return stop(cannot, written.message);
    }
    if (written.path !== path) {
      dropCatalogPaths.push(path);
      movedPaths[path] = written.path;
      for (const listener of movedListeners) listener(root, path, written.path);
    }
    if (written.path !== path) entries.delete(path);
    entries.set(written.path, entryFromPrayer(written.path, current.prayer, next.catalog!.manifest?.defaultVariant ?? null));
    next = applyPersistedPath(next, path, written.path, current.prayer, current.visibleVariants, written.text, found);
    saved.push(how === "one" ? resolveDisplayTitle(current.prayer) : path);
    if (written.warning) warnings.push(warningNotice(written.warning));
  }

  return result([
    ...(saved.length > 0
      ? [{
          color: "dark" as const,
          title: "Saved",
          message: how === "one" ? saved[0]! : saved.length === 1 ? "1 prayer saved" : `${saved.length} prayers saved`,
        }]
      : []),
    ...warnings,
    ...(held.length > 0 ? [conflictNotice(cannot, next, held)] : []),
    ...(heldLayouts.length > 0
      ? [{
          color: "accent" as const,
          title: how === "one" ? "Cannot save" : "Not saved",
          message: `The print layout of ${prayerNames(next, heldLayouts)} changed outside the app. Open the prayer and choose a version.`,
        }]
      : []),
  ]);
}

/** One Prayer. `overMine`: the user said "Save my version" over what the conflict found. */
export async function saveSelected(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  path: string,
  options: { overMine?: boolean } = {},
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  return write(state, api, [{ root: state.catalog.root, path }], "one", options.overMine === true);
}

/** Every Prayer with unsaved work, or only those at `paths` of the open Library. */
export async function saveAllDirty(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  paths?: readonly string[],
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const root = state.catalog.root;
  const work = unsavedWork(state).filter((w) => !paths || (w.root === root && paths.includes(w.path)));
  return write(state, api, work, "all", false);
}
