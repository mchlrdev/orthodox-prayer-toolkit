import {
  validateForWrite,
  isKindPreset,
  isValidKindId,
  isLibraryManifest,
  normalizeLibraryManifest,
  prayerFilename,
  renameStyleKey,
  resolveDisplayTitle,
  type LibraryManifest,
  type Prayer,
  type StyleMap,
  type ValidationError,
} from "@orthodox-prayer-toolkit/core";
import { unreadFolders } from "../catalog/incomplete";
import type { PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import { plainProblem } from "../plainProblem";
import type { PrayerToolkitApi } from "../host";
import {
  mergeCatalogs,
  patchCatalogPrayer,
  patchCatalogText,
  readPrayerText,
  removeCatalogPath,
  type CatalogEntry,
  type LibraryCatalog,
} from "../catalog";
import { emptyPrayer } from "../library";
import { forgetLayout, getLayoutDraft, isLayoutDirty } from "../layoutDrafts";
import { trashWord } from "../trashWord";
import { prayerName } from "./names";
import {
  removePrayerView,
  savePrayerView,
} from "../viewPrefs";
import { sameVariant, type ActiveVariant } from "../variant";
import { applyDraftEdit, asEdited } from "./draftEdit";
import {
  exportPrayerVariant,
  type ExportFormat,
  type ExportOptions,
} from "./exportPrayerVariant";
import { deleteLayoutFile, prayerFileText, layoutNotice, setAsideLayout } from "./persistPrayer";
import { conflicted, isUnsaved } from "./conflict";
import { plainError } from "./plainError";
import {
  forgetPagesSteps,
  hasSteps,
  layoutsLeave,
  recordEdit,
  stepBack,
  stepForward,
  type Beside,
  type Turn,
} from "./history";
import {
  kindExistsInLibrary,
  kindRenameNeedsConfirm,
  planKindRename,
  renameKindAcrossLibrary,
  renamedTemplates,
} from "./renameKindLibrary";
import {
  STYLES_UNREADABLE_MESSAGE,
  stylesFileUnreadable,
  changedLibraryFile,
  writeLibraryStylesFile,
  writeLibraryTemplatesFile,
} from "./libraryFiles";
import type {
  KindRenamePlan,
  LeaveAction,
  PrayerSessionState,
  SessionDraft,
  SessionNotice,
  SessionOpResult,
} from "./types";
import { resolveVisibleVariants } from "./visibleVariants";

export { mergeOpResult } from "./opMerge";

export const DESKTOP_REQUIRED_NOTICE: SessionNotice = {
  color: "dark",
  title: "Desktop app required",
  message:
    "Browser preview is pinned to the examples library. Run pnpm dev:electron to open or create another folder.",
  autoClose: 6000,
};

export function emptySessionState(): PrayerSessionState {
  return {
    catalog: null,
    drafts: {},
    selectedPath: null,
    createDraft: null,
    createVariant: null,
    createTemplateId: null,
    pendingLeave: null,
    pendingDelete: null,
    deleteForGood: false,
    pendingKindRename: null,
    unfinishedKindRename: null,
    migrationDismissed: false,
  };
}

export function selectedDraft(
  state: PrayerSessionState,
): SessionDraft | undefined {
  return state.selectedPath ? state.drafts[state.selectedPath] : undefined;
}

export function dirtyDrafts(
  state: PrayerSessionState,
): Record<string, SessionDraft> {
  const out: Record<string, SessionDraft> = {};
  for (const [path, draft] of Object.entries(state.drafts)) {
    if (draft.dirty) out[path] = draft;
  }
  return out;
}

export function hasUnsaved(state: PrayerSessionState): boolean {
  return Object.values(state.drafts).some((d) => d.dirty);
}

export function sidebarEntries(state: PrayerSessionState): CatalogEntry[] {
  if (!state.catalog) return [];
  const preferred = state.catalog.manifest?.defaultVariant ?? null;
  return state.catalog.entries.map((entry) => {
    const draft = state.drafts[entry.path];
    if (!draft?.dirty) return entry;
    return {
      ...entry,
      id: draft.prayer.id,
      title: resolveDisplayTitle(draft.prayer, preferred),
      description: draft.prayer.description ?? null,
      valid: draft.errors.length === 0,
      errors: draft.errors,
    };
  });
}

export function resetForLibrary(): PrayerSessionState {
  return emptySessionState();
}

/**
 * Whether dropping the draft at `path` would lose something: its own edits, or
 * an unsaved print layout, which is a change of its Prayer. A draft that holds
 * work is only ever dropped on the user's word (Discard, Delete).
 */
function holdsWork(state: PrayerSessionState, path: string, draft: SessionDraft): boolean {
  if (draft.dirty) return true;
  const layout = state.catalog ? getLayoutDraft(state.catalog.root, path) : undefined;
  return layout !== undefined && isLayoutDirty(layout);
}

export function clearSelection(state: PrayerSessionState): PrayerSessionState {
  const path = state.selectedPath;
  if (!path) return state;
  const drafts = { ...state.drafts };
  const current = drafts[path];
  if (current && !holdsWork(state, path, current)) delete drafts[path];
  return { ...state, selectedPath: null, drafts };
}

export function evictPreviousClean(
  state: PrayerSessionState,
  nextPath: string,
): PrayerSessionState {
  const prev = state.selectedPath;
  if (!prev || prev === nextPath) return state;
  const previous = state.drafts[prev];
  if (!previous || holdsWork(state, prev, previous)) return state;
  const drafts = { ...state.drafts };
  delete drafts[prev];
  return { ...state, drafts };
}

export function catalogOpenNotices(
  catalog: LibraryCatalog,
  previous: LibraryCatalog | null,
  /** The same Library as before this scan, which has said its folders. */
  before: LibraryCatalog | null = previous,
): SessionNotice[] {
  const notices: SessionNotice[] = [];
  const folders = unreadFolders(catalog);
  if (folders && folders !== (before?.root === catalog.root ? unreadFolders(before) : null)) {
    notices.push({ color: "accent", title: "The library is incomplete", message: `${folders}.` });
  }
  const prevStyle = previous?.styleErrors.length ?? 0;
  if (catalog.styleErrors.length > 0 && prevStyle === 0) {
    notices.push({
      color: "dark",
      title: "Some library styles are ignored",
      message: catalog.styleErrors
        .slice(0, 3)
        .map((e) => plainProblem(e))
        .join(" "),
      autoClose: 6000,
    });
  }
  return notices;
}

/**
 * Keep drafts with unsaved work and the selected prayer so a catalog rescan
 * does not blank the editor; callers re-read those files after the scan. Work
 * whose file the scan no longer lists stays too, as "deleted outside", in the
 * list it was in: saving writes the file again.
 */
function retainDrafts(
  state: PrayerSessionState,
  scanned: LibraryCatalog,
): { catalog: LibraryCatalog; drafts: Record<string, SessionDraft>; selectedPath: string | null } {
  let catalog = scanned;
  const paths = new Set(scanned.entries.map((e) => e.path));
  const drafts: Record<string, SessionDraft> = {};
  for (const [path, draft] of Object.entries(state.drafts)) {
    const work = holdsWork(state, path, draft);
    if (paths.has(path)) {
      if (work || path === state.selectedPath) drafts[path] = draft;
    } else if (work && state.catalog?.root === scanned.root) {
      drafts[path] = conflicted(draft, null);
      catalog = patchCatalogPrayer(catalog, path, draft.prayer);
    }
  }
  const selectedPath =
    state.selectedPath && (paths.has(state.selectedPath) || drafts[state.selectedPath]) ? state.selectedPath : null;
  return { catalog, drafts, selectedPath };
}

/**
 * The same Library read again: a file not read yet keeps what the list shows of
 * it, so that no row changes to its file name and back.
 */
function asShown(catalog: LibraryCatalog, before: LibraryCatalog | null): LibraryCatalog {
  if (before?.root !== catalog.root) return catalog;
  const shown = new Map(before.entries.map((e) => [e.path, e]));
  return {
    ...catalog,
    entries: catalog.entries.map((entry) => {
      const old = entry.scanned ? undefined : shown.get(entry.path);
      return old ? { ...entry, title: old.title, description: old.description, valid: old.valid, errors: old.errors } : entry;
    }),
  };
}

export function applyCatalogChunk(
  state: PrayerSessionState,
  catalog: LibraryCatalog,
  options?: { replace?: boolean },
): SessionOpResult {
  const replace = options?.replace === true;
  const nextCatalog = replace
    ? catalog
    : mergeCatalogs(catalog, state.catalog);
  const previousForNotices = replace ? null : state.catalog;
  const { catalog: kept, drafts, selectedPath } = retainDrafts(state, asShown(nextCatalog, state.catalog));
  return {
    state: { ...state, catalog: kept, drafts, selectedPath },
    notices: catalogOpenNotices(kept, previousForNotices, state.catalog),
  };
}

export type EditOptions = {
  /** Same key within a short window merges into one undo step (live typing). */
  coalesceKey?: string | null;
  now?: number;
  /** The step changed the print layout too: also with the text unchanged. */
  beside?: Beside;
  maxGap?: number;
};

export function editDraft(
  state: PrayerSessionState,
  next: Prayer,
  options: EditOptions = {},
): SessionOpResult {
  return editDraftAt(state, state.selectedPath, next, options);
}

/** Edit the open draft at `path` (selected or not), one undo step. */
export function editDraftAt(
  state: PrayerSessionState,
  path: string | null,
  next: Prayer,
  options: EditOptions = {},
): SessionOpResult {
  if (!path) return { state, notices: [] };
  const current = state.drafts[path];
  if (!current) return { state, notices: [] };
  if (next === current.prayer && !options.beside) return { state, notices: [] };
  const history = recordEdit(current.history, current.prayer, {
    coalesceKey: options.coalesceKey,
    now: options.now ?? Date.now(),
    maxGap: options.maxGap,
    beside: options.beside && { ...options.beside, ...(next === current.prayer ? { alone: true as const } : {}) },
  });
  const edited: SessionDraft = {
    ...current,
    // A step of the print layout alone leaves the text as it was, saved or not.
    ...(next === current.prayer
      ? {}
      : applyDraftEdit(next, current.visibleVariants, current.errors, current.warnings, current.prayer)),
    history,
  };
  return {
    state: {
      ...state,
      drafts: { ...state.drafts, [path]: edited },
    },
    notices: [],
  };
}

function applyHistoryStep(
  state: PrayerSessionState,
  step: typeof stepBack,
  path: string | null = state.selectedPath,
  turn?: Turn,
): PrayerSessionState {
  const current = path ? state.drafts[path] : undefined;
  if (!path || !current) return state;
  const moved = step(current.history, current.prayer, turn);
  if (!moved) return state;
  // A step of the print layout alone: the text stays as it is, saved or not.
  if (moved.prayer === current.prayer) {
    return { ...state, drafts: { ...state.drafts, [path]: { ...current, history: moved.history } } };
  }
  const base = applyDraftEdit(moved.prayer, current.visibleVariants, current.errors, undefined, current.prayer);
  return {
    ...state,
    drafts: {
      ...state.drafts,
      [path]: {
        ...current,
        ...base,
        history: moved.history,
        dirty: isUnsaved(moved.prayer, current.saved, current.diskConflict),
      },
    },
  };
}

/**
 * Undo the last edit of a prayer, the selected one by default (whole-prayer
 * snapshot). `turn` changes the print layout places when the step holds one.
 */
export function undoDraft(state: PrayerSessionState, path?: string, turn?: Turn): PrayerSessionState {
  return applyHistoryStep(state, stepBack, path, turn);
}

export function redoDraft(state: PrayerSessionState, path?: string, turn?: Turn): PrayerSessionState {
  return applyHistoryStep(state, stepForward, path, turn);
}

/** No draft keeps a step made on the pages. */
export function forgetPagesLayoutSteps(state: PrayerSessionState): PrayerSessionState {
  let drafts = state.drafts;
  for (const [path, draft] of Object.entries(state.drafts)) {
    const history = draft.history && forgetPagesSteps(draft.history);
    if (history !== draft.history) drafts = { ...drafts, [path]: { ...draft, history } };
  }
  return drafts === state.drafts ? state : { ...state, drafts };
}

/**
 * The print layout of `path` was replaced by its file's: no older one stays in
 * the list. `seen`: the one it replaced on the pages in front of the user,
 * which is then one step of them; null: nobody saw it, or the user chose it.
 */
export function layoutReplaced(state: PrayerSessionState, path: string, seen: PrayerLayoutFile | null): PrayerSessionState {
  const draft = state.drafts[path];
  if (!draft?.history || !hasSteps(draft.history)) return state;
  let history = layoutsLeave(draft.history);
  if (seen) {
    const beside = { layout: seen, alone: true as const, pages: true as const, outside: true as const };
    history = recordEdit(history, draft.prayer, { now: Date.now(), beside });
  }
  return { ...state, drafts: { ...state.drafts, [path]: { ...draft, history } } };
}

export function setDraftVisibleVariants(
  state: PrayerSessionState,
  cols: ActiveVariant[],
): PrayerSessionState {
  const path = state.selectedPath;
  if (!path) return state;
  const current = state.drafts[path];
  if (!current || current.visibleVariants === cols) return state;
  return {
    ...state,
    drafts: {
      ...state.drafts,
      [path]: { ...current, visibleVariants: cols },
    },
  };
}

export function setActiveVariant(
  state: PrayerSessionState,
  variant: ActiveVariant,
): PrayerSessionState {
  const current = selectedDraft(state);
  if (!current) return state;
  const without = current.visibleVariants.filter(
    (c) => !sameVariant(c, variant),
  );
  return setDraftVisibleVariants(state, [variant, ...without]);
}

/** Equal validation lists (same entries, same order): a re-run that changes nothing keeps the state. */
export function sameValidation(
  a: readonly ValidationError[] | undefined,
  b: readonly ValidationError[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((e, i) => {
    const o = b[i];
    return o !== undefined && e.path === o.path && e.message === o.message && e.code === o.code;
  });
}

export function setDraftErrors(
  state: PrayerSessionState,
  path: string,
  errors: ValidationError[],
  warnings?: ValidationError[],
): PrayerSessionState {
  const current = state.drafts[path];
  if (!current) return state;
  if (
    sameValidation(current.errors, errors) &&
    (!warnings || sameValidation(current.warnings, warnings))
  ) {
    return state;
  }
  return {
    ...state,
    drafts: {
      ...state.drafts,
      [path]: { ...current, errors, ...(warnings ? { warnings } : {}) },
    },
  };
}

export function putPrayerFromText(
  state: PrayerSessionState,
  path: string,
  text: string,
  options: { select?: boolean } = {},
): SessionOpResult {
  if (!state.catalog) return { state, notices: [] };
  if (options.select === false) {
    // Load a draft in the background (a Tool edits it); the selection stays.
    const result = putPrayerFromText(state, path, text);
    return { ...result, state: { ...result.state, selectedPath: state.selectedPath } };
  }

  // Old-format files are migrated in memory (Core `migratePrayer`); the disk
  // bytes stay as they are until a save or the library migration writes them.
  const read = readPrayerText(text, state.catalog.libraryStylesRaw);
  if (!read.json) {
    const catalog = patchCatalogText(state.catalog, path, text);
    // The screen of the file says what is wrong.
    return { state: { ...state, catalog, selectedPath: path }, notices: [] };
  }

  const { result } = read;
  if (!result.ok) {
    const catalog = patchCatalogText(state.catalog, path, text);
    return {
      state: { ...state, catalog, selectedPath: path },
      notices: [],
    };
  }

  const catalog = patchCatalogPrayer(state.catalog, path, result.prayer, {
    needsMigration: read.migrated,
  });
  const prayer = structuredClone(result.prayer);
  const draft: SessionDraft = {
    prayer,
    saved: prayer,
    diskText: text,
    // This run already validated; without them the hook validates again.
    ...asEdited(result.warnings),
    visibleVariants: resolveVisibleVariants(
      result.prayer,
      catalog.root,
      path,
      catalog.manifest?.defaultVariant,
    ),
    dirty: false,
  };
  return {
    state: {
      ...state,
      catalog,
      selectedPath: path,
      drafts: { ...state.drafts, [path]: draft },
    },
    notices: [],
  };
}

export async function openPrayer(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  entry: CatalogEntry,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };

  if (state.selectedPath === entry.path && state.drafts[entry.path]) {
    return { state, notices: [] };
  }

  const next = evictPreviousClean(state, entry.path);
  if (next.drafts[entry.path]) {
    return {
      state: { ...next, selectedPath: entry.path },
      notices: [],
    };
  }

  try {
    const raw = await api.readText(next.catalog!.root, entry.path);
    return putPrayerFromText(next, entry.path, raw);
  } catch (err) {
    return {
      state: next,
      notices: [
        {
          color: "accent",
          title: "Could not open prayer",
          message: plainError(err),
        },
      ],
    };
  }
}

export async function discardDirty(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  const selected = state.selectedPath;
  const wasDirty = selected ? state.drafts[selected]?.dirty === true : false;
  const cleared = clearDirtyDrafts(state);
  if (!cleared.catalog || !selected || !wasDirty) {
    return { state: cleared, notices: [] };
  }
  const entry = cleared.catalog.entries.find((e) => e.path === selected);
  if (!entry) {
    return { state: { ...cleared, selectedPath: null }, notices: [] };
  }
  try {
    const raw = await api.readText(cleared.catalog.root, selected);
    return putPrayerFromText(cleared, selected, raw);
  } catch {
    return { state: { ...cleared, selectedPath: null }, notices: [] };
  }
}

export function requestLeave(
  state: PrayerSessionState,
  action: LeaveAction,
): SessionOpResult {
  if (hasUnsaved(state)) {
    return { state: { ...state, pendingLeave: action }, notices: [] };
  }
  return { state: { ...state, pendingLeave: null }, notices: [] };
}

export function clearPendingLeave(
  state: PrayerSessionState,
): PrayerSessionState {
  return { ...state, pendingLeave: null };
}

/** "Discard all": unsaved drafts go; one whose file is gone leaves the list too. */
export function clearDirtyDrafts(
  state: PrayerSessionState,
): PrayerSessionState {
  const drafts: Record<string, SessionDraft> = {};
  let { catalog, selectedPath } = state;
  for (const [path, draft] of Object.entries(state.drafts)) {
    if (!draft.dirty) {
      drafts[path] = draft;
    } else if (catalog && draft.diskConflict === "deleted") {
      forgetLayout(catalog.root, path);
      catalog = removeCatalogPath(catalog, path);
      if (selectedPath === path) selectedPath = null;
    }
  }
  return { ...state, catalog, drafts, selectedPath };
}

export async function beginCreatePrayer(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  if (!state.catalog || state.createDraft) return { state, notices: [] };
  let n = 1;
  let id = `new-prayer-${n}`;
  try {
    while (await api.exists(state.catalog.root, prayerFilename(id))) {
      n += 1;
      id = `new-prayer-${n}`;
    }
  } catch (err) {
    return { state, notices: [errorNotice("Cannot make a new prayer", err)] };
  }
  const preferred = state.catalog.manifest?.defaultVariant ?? { lang: "de", variant: "standard" };
  const column = { lang: preferred.lang, variant: preferred.variant };
  return {
    state: {
      ...state,
      createDraft: emptyPrayer(id, column),
      createVariant: column,
    },
    notices: [],
  };
}

export function cancelCreatePrayer(
  state: PrayerSessionState,
): PrayerSessionState {
  return {
    ...state,
    createDraft: null,
    createVariant: null,
    createTemplateId: null,
  };
}

export async function commitCreatePrayer(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  if (!state.catalog || !state.createDraft || !state.createVariant) {
    return { state, notices: [] };
  }
  const result = await createPrayerFile(
    state,
    api,
    state.createDraft,
    state.createVariant,
  );
  if (result.state === state) return result;
  return {
    ...result,
    state: {
      ...result.state,
      createDraft: null,
      createVariant: null,
      createTemplateId: null,
    },
  };
}

/**
 * Write a new prayer as `{id}.json`, add it to the catalog and open it.
 * Refuses an invalid prayer and never overwrites (id or file collision):
 * the state is returned unchanged with a notice.
 */
export async function createPrayerFile(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  draft: Prayer,
  variant: ActiveVariant,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };

  const result = validateForWrite(draft);
  if (!result.ok) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Cannot create",
          message: result.errors.map((e) => plainProblem(e, { prayer: draft })).join(" "),
        },
      ],
    };
  }

  const path = prayerFilename(draft.id);
  // By name too: a file deleted outside may still be open here, with edits.
  const clash = state.catalog.entries.find((e) => e.id === draft.id || e.path.toLowerCase() === path.toLowerCase());
  const collision = (file: string): SessionOpResult => ({
    state,
    notices: [{ color: "accent", title: "Already in the Library", message: `“${prayerName(state, file)}” has this file name.` }],
  });
  if (clash) return collision(clash.path);

  try {
    if (await api.exists(state.catalog.root, path)) return collision(path);
    const leftBehind = await setAsideLayout(api, state.catalog.root, path);
    forgetLayout(state.catalog.root, path);
    const created = await api.createText(
      state.catalog.root,
      path,
      prayerFileText(draft),
    );
    if (!created) return collision(path);
    const prayer = structuredClone(draft);
    const evicted = evictPreviousClean(state, path);
    const catalog = patchCatalogPrayer(evicted.catalog!, path, prayer);
    savePrayerView(catalog.root, path, [variant]);
    return {
      state: {
        ...evicted,
        catalog,
        selectedPath: path,
        drafts: {
          ...evicted.drafts,
          [path]: {
            prayer,
            errors: [],
            visibleVariants: [variant],
            dirty: false,
            saved: prayer,
            diskText: prayerFileText(prayer),
          },
        },
      },
      notices: [
        { color: "dark", title: "Created", message: resolveDisplayTitle(prayer) },
        ...(leftBehind ? [layoutNotice(leftBehind)] : []),
      ],
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Create failed",
          message: plainError(err),
        },
      ],
    };
  }
}

/**
 * Delete a Prayer and its print layout. With a host that has a Trash, they go
 * there, and only while the file holds what the app last saw of it; a disk
 * without a Trash asks again (`deleteForGood`). Else the file is removed.
 */
export async function deletePrayer(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  entry: CatalogEntry,
  options: { forGood?: boolean } = {},
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const root = state.catalog.root;
  const trashes = api.trashText !== undefined;
  try {
    if (trashes && (await api.exists(root, entry.path))) {
      const expected = state.drafts[entry.path]?.diskText ?? (await api.readText(root, entry.path));
      const outcome = options.forGood
        ? (await api.deleteText(root, entry.path, expected))
          ? "trashed"
          : "changed"
        : await api.trashText!(root, entry.path, expected);
      if (outcome === "no-trash") {
        return { state: { ...state, pendingDelete: entry, deleteForGood: true }, notices: [] };
      }
      if (outcome === "changed") {
        return {
          state: { ...state, pendingDelete: null, deleteForGood: false },
          notices: [
            { color: "accent", title: "Not deleted", message: `“${prayerName(state, entry.path)}” was changed outside the app.` },
          ],
        };
      }
    } else if (!trashes) {
      await api.deleteFile(root, entry.path);
    }
    const layoutStays = await deleteLayoutFile(api, root, entry.path, options.forGood);
    forgetLayout(root, entry.path);
    removePrayerView(root, entry.path);
    const drafts = { ...state.drafts };
    delete drafts[entry.path];
    const selectedPath =
      state.selectedPath === entry.path ? null : state.selectedPath;
    return {
      state: {
        ...state,
        catalog: removeCatalogPath(state.catalog, entry.path),
        drafts,
        selectedPath,
        pendingDelete: null,
        deleteForGood: false,
      },
      notices: [
        { color: "dark", title: trashes && !options.forGood ? `Moved to ${trashWord(api)}` : "Deleted", message: prayerName(state, entry.path) },
        ...(layoutStays ? [layoutNotice(layoutStays)] : []),
      ],
      dropCatalogPaths: [entry.path],
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Delete failed",
          message: plainError(err),
        },
      ],
    };
  }
}

/**
 * Change some fields of `manifest.json` as it is on disk now, only while it
 * still holds that. An empty value takes a field out.
 */
export async function patchLibraryManifest(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  patch: Partial<LibraryManifest>,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const root = state.catalog.root;
  const failed = (message: string): SessionOpResult => ({
    state,
    notices: [{ color: "accent", title: "Could not save library settings", message }],
  });
  try {
    const disk = await manifestOnDisk(api, root);
    if ("why" in disk) return failed(disk.why);
    const { text, manifest: current } = disk;
    const merged = { ...current, ...patch };
    for (const key of Object.keys(patch) as (keyof LibraryManifest)[]) {
      if (!patch[key]) delete merged[key];
    }
    const manifest = normalizeLibraryManifest(merged);
    if (!(await api.replaceText(root, "manifest.json", text, `${JSON.stringify(manifest, null, 2)}\n`))) {
      return failed("manifest.json was changed outside the app. Try again.");
    }
    return { state: { ...state, catalog: { ...state.catalog, manifest } }, notices: [] };
  } catch (err) {
    return failed(plainError(err));
  }
}

/** `manifest.json` as it is (`text` null: none), or why it must not be written over. */
async function manifestOnDisk(
  api: PrayerToolkitApi,
  root: string,
): Promise<{ text: string | null; manifest: LibraryManifest } | { why: string }> {
  const text = (await api.exists(root, "manifest.json")) ? await api.readText(root, "manifest.json") : null;
  if (text === null) return { text, manifest: {} };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { why: "manifest.json is damaged. Fix the file first." };
  }
  if (!isLibraryManifest(data)) return { why: "manifest.json is not a Library’s. Rename or move it first." };
  return { text, manifest: normalizeLibraryManifest(data) };
}

export async function saveLibraryManifest(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  manifest: LibraryManifest,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  try {
    const disk = await manifestOnDisk(api, state.catalog.root);
    if ("why" in disk) return { state, notices: [{ color: "accent", title: "Could not save library settings", message: disk.why }] };
    await api.writeText(
      state.catalog.root,
      "manifest.json",
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    return {
      state: {
        ...state,
        catalog: { ...state.catalog, manifest },
      },
      notices: [
        {
          color: "dark",
          title: "Library updated",
          message: "manifest.json saved",
        },
      ],
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Could not save library settings",
          message: plainError(err),
        },
      ],
    };
  }
}

export async function persistLibraryStyles(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  next: StyleMap,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  try {
    const written = await writeLibraryStylesFile(api, state.catalog, next);
    if (!written.ok) {
      return {
        state: written.catalog ? { ...state, catalog: written.catalog } : state,
        notices: [
          {
            color: "accent",
            title: "Cannot save library styles",
            message: written.errors.map((e) => plainProblem(e)).join(" "),
          },
        ],
      };
    }
    return { state: { ...state, catalog: written.catalog }, notices: [] };
  } catch (err) {
    return {
      state,
      notices: [errorNotice("Cannot save library styles", err)],
    };
  }
}

/** An export goes where the user chose, not into the Library. */
const NOT_EXPORTED = "No permission to write there.";

export async function exportEntry(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  entry: CatalogEntry,
  variant: ActiveVariant,
  format: ExportFormat = "flat-json",
  options: ExportOptions = {},
): Promise<SessionOpResult & { exportedPath: string | null | false }> {
  if (!state.catalog) {
    return { state, notices: [], exportedPath: false };
  }

  let prayer: Prayer | null = null;
  if (state.selectedPath === entry.path) {
    prayer = state.drafts[entry.path]?.prayer ?? null;
  }
  if (!prayer && state.drafts[entry.path]?.dirty) {
    prayer = state.drafts[entry.path]!.prayer;
  }
  if (!prayer) {
    try {
      const raw = await api.readText(state.catalog.root, entry.path);
      const read = readPrayerText(raw, state.catalog.libraryStylesRaw);
      const result = read.json ? read.result : null;
      if (!result?.ok) {
        return {
          state,
          notices: [
            {
              color: "accent",
              title: "Cannot export",
              message: `“${prayerName(state, entry.path)}”: ${result ? plainProblem(result.errors[0]!) : "The file is damaged."}`,
            },
          ],
          exportedPath: false,
        };
      }
      prayer = result.prayer;
    } catch (err) {
      return {
        state,
        notices: [
          {
            color: "accent",
            title: "Export failed",
            message: plainError(err, NOT_EXPORTED),
          },
        ],
        exportedPath: false,
      };
    }
  }

  try {
    const path = await exportPrayerVariant(
      api,
      prayer,
      variant,
      format,
      options,
    );
    return {
      state,
      notices: path
        ? [{ color: "dark", title: "Exported", message: path }]
        : [],
      exportedPath: path,
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Export failed",
          message: plainError(err, NOT_EXPORTED),
        },
      ],
      exportedPath: false,
    };
  }
}

function renameRefused(state: PrayerSessionState, message: string): SessionOpResult {
  return {
    state: { ...state, pendingKindRename: null },
    notices: [{ color: "accent", title: "Cannot rename kind", message }],
    refused: true,
  };
}

/**
 * Why a library-wide rename cannot be written right now (a library file it
 * would have to rewrite is broken), or null. Checked before anything is
 * written so a rename never applies partially.
 */
function renameFileIssue(catalog: LibraryCatalog, affectsTemplates: boolean): string | null {
  const folders = unreadFolders(catalog);
  if (folders) return `${folders}, so the Kind was not renamed.`;
  if (catalog.templateErrors.length > 0 && affectsTemplates) {
    return "The templates file has problems. Fix it first.";
  }
  if (stylesFileUnreadable(catalog)) {
    return STYLES_UNREADABLE_MESSAGE;
  }
  return null;
}

/**
 * Library-wide kind rename: every prayer that uses or declares `from`
 * (blocks + `kinds`, Core `renameKind`), open drafts, all kind templates
 * and the style key (legacy tokens move with it). Prayers are written
 * first, then `templates.json`, then `styles.json`.
 */
export async function applyKindRename(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  plan: KindRenamePlan,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const { from, to } = plan;
  const templates = renamedTemplates(state.catalog, from, to);
  const issue = renameFileIssue(
    state.catalog,
    templates !== state.catalog.templates || state.catalog.templateErrors.length > 0,
  );
  if (issue) return renameRefused(state, issue);
  // Before the first Prayer: a rename whose styles cannot follow does not start.
  try {
    const changed = await changedLibraryFile(api, state.catalog, templates !== state.catalog.templates);
    if (changed) return renameRefused({ ...state, catalog: changed.catalog }, changed.message);
  } catch (err) {
    return renameRefused(state, plainError(err));
  }
  let result: Awaited<ReturnType<typeof renameKindAcrossLibrary>>;
  try {
    result = await renameKindAcrossLibrary(api, state.catalog, plan, {
      drafts: state.drafts,
    });
  } catch (err) {
    // Nothing reached the session yet; prayers written before the error are
    // picked up by the watcher / next scan.
    return {
      state: { ...state, pendingKindRename: null },
      notices: [errorNotice("Kind rename failed", err)],
      refused: true,
    };
  }
  // From here on the prayer writes are applied to the session no matter what
  // happens to templates.json / styles.json (each step reports its failure).
  let catalog = state.catalog;
  for (const { path, prayer } of result.written) {
    catalog = patchCatalogPrayer(catalog, path, prayer);
  }
  const notices: SessionNotice[] = [];

  if (templates !== catalog.templates) {
    try {
      const written = await writeLibraryTemplatesFile(api, catalog, templates);
      catalog = written.catalog ?? catalog;
      if (!written.ok) notices.push({ color: "accent", title: "Templates not renamed", message: written.message });
    } catch (err) {
      notices.push(errorNotice("Templates not renamed", err));
    }
  }

  try {
    const raw = catalog.libraryStylesRaw;
    const rawRenamed =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? renameStyleKey(raw as Record<string, unknown>, from, to)
        : raw;
    const styles = renameStyleKey(catalog.libraryStyles, from, to);
    if (styles !== catalog.libraryStyles || rawRenamed !== raw) {
      const written = await writeLibraryStylesFile(api, catalog, styles, { raw: rawRenamed });
      catalog = written.catalog ?? catalog;
      if (!written.ok) {
        notices.push({
          color: "accent",
          title: "Kind style not renamed",
          message: written.errors.map((e) => plainProblem(e)).join(" "),
        });
      }
    }
  } catch (err) {
    notices.push(errorNotice("Kind style not renamed", err));
  }

  const n = result.written.length;
  const partly = notices.length > 0 || result.skipped.length > 0;
  const skippedNote =
    result.skipped.length > 0
      ? `, skipped: ${result.skipped.map((s) => `“${prayerName(state, s.path)}” (${s.reason})`).join(", ")}`
      : "";
  return {
    state: {
      ...state,
      catalog,
      drafts: result.drafts,
      pendingKindRename: null,
      unfinishedKindRename: partly ? { from, to } : null,
    },
    notices: [
      {
        color: partly ? "accent" : "dark",
        title: partly ? "Kind partly renamed" : "Kind renamed",
        message: `“${from}” is “${to}” in ${n} prayer${n === 1 ? "" : "s"}${skippedNote}`,
      },
      ...notices,
    ],
  };
}


/**
 * Start a library-wide kind rename. Refuses when `to` is a preset or already
 * exists anywhere in the library (no merging), when a broken library file
 * would make it partial, or when an affected prayer file cannot be
 * rewritten. Asks first (`pendingKindRename`) when more than one prayer or
 * any template is affected; otherwise applies right away.
 */
export async function requestKindRename(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  from: string,
  to: string,
): Promise<SessionOpResult> {
  const next = to.trim();
  const catalog = state.catalog;
  if (!catalog || from === next || !isValidKindId(next) || isKindPreset(from)) {
    return { state, notices: [] };
  }
  // The new name is in the Library already where this very rename stopped half-way.
  const finishing = state.unfinishedKindRename?.from === from && state.unfinishedKindRename.to === next;
  if (!finishing && (await kindExistsInLibrary(api, catalog, next, { drafts: state.drafts }))) {
    return renameRefused(state, `Kind “${next}” already exists in the library`);
  }
  const plan = await planKindRename(api, catalog, from, next, {
    drafts: state.drafts,
  });
  const issue = renameFileIssue(
    catalog,
    plan.affectedTemplates.length > 0 || catalog.templateErrors.length > 0,
  );
  if (issue) return renameRefused(state, issue);
  if (plan.blocked.length > 0) {
    return renameRefused(
      state,
      `Fix first: ${plan.blocked.map((b) => `“${prayerName(state, b.path)}” (${b.reason})`).join(", ")}`,
    );
  }
  const pending: KindRenamePlan = {
    from: plan.from,
    to: plan.to,
    affectedPaths: plan.affectedPaths,
    affectedTemplates: plan.affectedTemplates,
  };
  if (!kindRenameNeedsConfirm(pending)) {
    return applyKindRename(state, api, pending);
  }
  return {
    state: { ...state, pendingKindRename: pending },
    notices: [],
  };
}

export function errorNotice(title: string, err: unknown): SessionNotice {
  return {
    color: "accent",
    title,
    message: plainError(err),
  };
}
