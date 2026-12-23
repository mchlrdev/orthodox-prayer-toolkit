import {
  validate,
  isKindPreset,
  isValidKindId,
  prayerFilename,
  renameStyleKey,
  resolveDisplayTitle,
  type LibraryManifest,
  type Prayer,
  type StyleMap,
  type ValidationError,
} from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "../../electron/preload";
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
import {
  movePrayerView,
  removePrayerView,
  savePrayerView,
} from "../viewPrefs";
import { sameVariant, type ActiveVariant } from "../variant";
import { applyDraftEdit, validationFor } from "./draftEdit";
import {
  exportPrayerVariant,
  type ExportFormat,
  type ExportOptions,
} from "./exportPrayerVariant";
import { deleteLayoutFile, persistPrayer, prayerFileText } from "./persistPrayer";
import { recordEdit, stepBack, stepForward } from "./history";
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
    pendingKindRename: null,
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

export function clearSelection(state: PrayerSessionState): PrayerSessionState {
  const path = state.selectedPath;
  if (!path) return state;
  const drafts = { ...state.drafts };
  const current = drafts[path];
  if (current && !current.dirty) delete drafts[path];
  return { ...state, selectedPath: null, drafts };
}

export function evictPreviousClean(
  state: PrayerSessionState,
  nextPath: string,
): PrayerSessionState {
  const prev = state.selectedPath;
  if (!prev || prev === nextPath) return state;
  const previous = state.drafts[prev];
  if (!previous || previous.dirty) return state;
  const drafts = { ...state.drafts };
  delete drafts[prev];
  return { ...state, drafts };
}

export function catalogOpenNotices(
  catalog: LibraryCatalog,
  previous: LibraryCatalog | null,
): SessionNotice[] {
  const notices: SessionNotice[] = [];
  const prevCollisions = previous?.collisions.length ?? 0;
  if (catalog.collisions.length > 0 && prevCollisions === 0) {
    notices.push({
      color: "accent",
      title: "Duplicate prayer ids",
      message: catalog.collisions
        .map((c) => `${c.id}: ${c.paths.join(", ")}`)
        .join(" · "),
      autoClose: 8000,
    });
  }
  const prevStyle = previous?.styleErrors.length ?? 0;
  if (catalog.styleErrors.length > 0 && prevStyle === 0) {
    notices.push({
      color: "dark",
      title: "Some library styles are ignored",
      message: catalog.styleErrors
        .slice(0, 3)
        .map((e) => e.message)
        .join(" · "),
      autoClose: 6000,
    });
  }
  return notices;
}

/**
 * Keep dirty drafts and the selected prayer so a catalog rescan does not
 * blank the editor. Callers re-read those files after the scan.
 */
function retainDrafts(
  state: PrayerSessionState,
  catalog: LibraryCatalog,
): { drafts: Record<string, SessionDraft>; selectedPath: string | null } {
  const paths = new Set(catalog.entries.map((e) => e.path));
  const drafts: Record<string, SessionDraft> = {};
  for (const [path, draft] of Object.entries(state.drafts)) {
    if (!paths.has(path)) continue;
    if (draft.dirty || path === state.selectedPath) drafts[path] = draft;
  }
  const selectedPath =
    state.selectedPath && paths.has(state.selectedPath)
      ? state.selectedPath
      : null;
  return { drafts, selectedPath };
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
  const { drafts, selectedPath } = retainDrafts(state, nextCatalog);
  return {
    state: { ...state, catalog: nextCatalog, drafts, selectedPath },
    notices: catalogOpenNotices(nextCatalog, previousForNotices),
  };
}

export type EditOptions = {
  /** Same key within a short window merges into one undo step (live typing). */
  coalesceKey?: string | null;
  now?: number;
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
  if (next === current.prayer) return { state, notices: [] };
  const edited: SessionDraft = {
    ...current,
    ...applyDraftEdit(
      next,
      current.visibleVariants,
      current.errors,
      current.warnings,
    ),
    history: recordEdit(current.history, current.prayer, {
      coalesceKey: options.coalesceKey,
      now: options.now ?? Date.now(),
    }),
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
): PrayerSessionState {
  const path = state.selectedPath;
  const current = path ? state.drafts[path] : undefined;
  if (!path || !current) return state;
  const moved = step(current.history, current.prayer);
  if (!moved) return state;
  const base = applyDraftEdit(
    moved.prayer,
    current.visibleVariants,
    current.errors,
  );
  return {
    ...state,
    drafts: {
      ...state.drafts,
      [path]: {
        ...current,
        ...base,
        history: moved.history,
        dirty: current.saved ? moved.prayer !== current.saved : true,
      },
    },
  };
}

/** Undo the last edit of the selected prayer (whole-prayer snapshot). */
export function undoDraft(state: PrayerSessionState): PrayerSessionState {
  return applyHistoryStep(state, stepBack);
}

export function redoDraft(state: PrayerSessionState): PrayerSessionState {
  return applyHistoryStep(state, stepForward);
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
    return {
      state: { ...state, catalog, selectedPath: path },
      notices: [
        { color: "accent", title: "Invalid JSON", message: path },
      ],
    };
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
    errors: [],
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
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}

function applyPersistedPath(
  state: PrayerSessionState,
  fromPath: string,
  toPath: string,
  prayer: Prayer,
  visibleVariants: ActiveVariant[],
  errors: ValidationError[],
): PrayerSessionState {
  if (!state.catalog) return state;
  let catalog = state.catalog;
  const drafts = { ...state.drafts };
  if (toPath !== fromPath) {
    catalog = removeCatalogPath(catalog, fromPath);
    delete drafts[fromPath];
    movePrayerView(catalog.root, fromPath, toPath);
  }
  catalog = patchCatalogPrayer(catalog, toPath, prayer);
  const previous = state.drafts[fromPath];
  drafts[toPath] = {
    prayer,
    errors,
    visibleVariants,
    dirty: false,
    history: previous?.history,
    saved: prayer,
    diskText: prayerFileText(prayer),
  };
  savePrayerView(catalog.root, toPath, visibleVariants);
  const selectedPath =
    state.selectedPath === fromPath ? toPath : state.selectedPath;
  return { ...state, catalog, drafts, selectedPath };
}

/**
 * Why a draft must not be written yet, or null: an old-format file is only
 * half migrated in memory while styles.json cannot be read (its legacy
 * speaker tokens are unknown), so writing it would lose speaker flags.
 */
export function saveBlockedReason(
  state: PrayerSessionState,
  path: string,
): string | null {
  const catalog = state.catalog;
  if (!catalog || !stylesFileUnreadable(catalog)) return null;
  const entry = catalog.entries.find((e) => e.path === path);
  if (!entry?.needsMigration) return null;
  return `${path} still uses the old kind format (speaker flags unknown): ${STYLES_UNREADABLE_MESSAGE}`;
}

export async function saveSelected(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  const path = state.selectedPath;
  const draft = path ? state.drafts[path] : undefined;
  if (!state.catalog || !path || !draft) return { state, notices: [] };
  const blocked = saveBlockedReason(state, path);
  if (blocked) {
    return {
      state,
      notices: [{ color: "accent", title: "Cannot save", message: blocked }],
    };
  }

  const { errors, warnings } = validationFor(draft.prayer);
  const withErrors: PrayerSessionState = setDraftErrors(
    state,
    path,
    errors,
    warnings,
  );

  const result = await persistPrayer(
    api,
    state.catalog.root,
    path,
    draft.prayer,
    state.catalog.entries,
  );
  if (!result.ok) {
    return {
      state: withErrors,
      notices: [
        { color: "accent", title: "Cannot save", message: result.message },
      ],
    };
  }

  return {
    state: applyPersistedPath(
      withErrors,
      path,
      result.path,
      draft.prayer,
      draft.visibleVariants,
      [],
    ),
    notices: [
      {
        color: "dark",
        title: "Saved",
        message: prayerFilename(draft.prayer.id),
      },
    ],
    dropCatalogPaths: result.path !== path ? [path] : undefined,
    movedPaths: result.path !== path ? { [path]: result.path } : undefined,
  };
}

export async function saveAllDirty(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const entries = Object.entries(dirtyDrafts(state));
  if (entries.length === 0) return { state, notices: [] };

  let next = state;
  const dropCatalogPaths: string[] = [];
  const movedPaths: Record<string, string> = {};
  const moves = () => ({
    dropCatalogPaths: dropCatalogPaths.length > 0 ? dropCatalogPaths : undefined,
    movedPaths: dropCatalogPaths.length > 0 ? movedPaths : undefined,
  });
  for (const [path, draft] of entries) {
    const blocked = saveBlockedReason(next, path);
    if (blocked) {
      return {
        state: next,
        notices: [{ color: "accent", title: "Cannot save all", message: blocked }],
        ...moves(),
      };
    }
    const result = await persistPrayer(
      api,
      next.catalog!.root,
      path,
      draft.prayer,
      next.catalog!.entries,
    );
    if (!result.ok) {
      const { errors, warnings } = validationFor(draft.prayer);
      return {
        state: setDraftErrors(next, path, errors, warnings),
        notices: [
          {
            color: "accent",
            title: "Cannot save all",
            message: result.message,
          },
        ],
        ...moves(),
      };
    }
    if (result.path !== path) {
      dropCatalogPaths.push(path);
      movedPaths[path] = result.path;
    }
    next = applyPersistedPath(
      next,
      path,
      result.path,
      draft.prayer,
      draft.visibleVariants,
      [],
    );
  }

  return {
    state: next,
    notices: [
      {
        color: "dark",
        title: "Saved",
        message:
          entries.length === 1
            ? "1 prayer saved"
            : `${entries.length} prayers saved`,
      },
    ],
    ...moves(),
  };
}

export async function discardDirty(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  const selected = state.selectedPath;
  const wasDirty = selected ? state.drafts[selected]?.dirty === true : false;
  const drafts: Record<string, SessionDraft> = {};
  for (const [path, draft] of Object.entries(state.drafts)) {
    if (!draft.dirty) drafts[path] = draft;
  }
  const cleared: PrayerSessionState = { ...state, drafts };
  if (!state.catalog || !selected || !wasDirty) {
    return { state: cleared, notices: [] };
  }
  const entry = state.catalog.entries.find((e) => e.path === selected);
  if (!entry) {
    return { state: { ...cleared, selectedPath: null }, notices: [] };
  }
  try {
    const raw = await api.readText(state.catalog.root, selected);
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

export function clearDirtyDrafts(
  state: PrayerSessionState,
): PrayerSessionState {
  const drafts: Record<string, SessionDraft> = {};
  for (const [path, draft] of Object.entries(state.drafts)) {
    if (!draft.dirty) drafts[path] = draft;
  }
  return { ...state, drafts };
}

export async function beginCreatePrayer(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  if (!state.catalog || state.createDraft) return { state, notices: [] };
  let n = 1;
  let id = `new-prayer-${n}`;
  while (await api.exists(state.catalog.root, prayerFilename(id))) {
    n += 1;
    id = `new-prayer-${n}`;
  }
  return {
    state: {
      ...state,
      createDraft: emptyPrayer(id),
      createVariant: { lang: "de", variant: "standard" },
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

  const result = validate(draft);
  if (!result.ok) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Cannot create",
          message: result.errors.map((e) => e.message).join(" · "),
        },
      ],
    };
  }

  const path = prayerFilename(draft.id);
  const clash = state.catalog.entries.find((e) => e.id === draft.id);
  const collision = (where: string): SessionOpResult => ({
    state,
    notices: [
      {
        color: "accent",
        title: "Id collision",
        message: `${where} already exists. Choose another id.`,
      },
    ],
  });
  if (clash) return collision(`“${draft.id}” (${clash.path})`);

  try {
    const created = await api.createText(
      state.catalog.root,
      path,
      prayerFileText(draft),
    );
    if (!created) return collision(`File ${path}`);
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
      notices: [{ color: "dark", title: "Created", message: path }],
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Create failed",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}

export async function deletePrayer(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  entry: CatalogEntry,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  try {
    await api.deleteFile(state.catalog.root, entry.path);
    await deleteLayoutFile(api, state.catalog.root, entry.path);
    removePrayerView(state.catalog.root, entry.path);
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
      },
      notices: [{ color: "dark", title: "Deleted", message: entry.path }],
      dropCatalogPaths: [entry.path],
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Delete failed",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}

export async function saveLibraryManifest(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  manifest: LibraryManifest,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  try {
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
          message: err instanceof Error ? err.message : String(err),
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
        state,
        notices: [
          {
            color: "accent",
            title: "Cannot save library styles",
            message: written.errors.map((e) => e.message).join(" · "),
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
              message: "Prayer is invalid.",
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
            message: err instanceof Error ? err.message : String(err),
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
          message: err instanceof Error ? err.message : String(err),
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
  };
}

/**
 * Why a library-wide rename cannot be written right now (a library file it
 * would have to rewrite is broken), or null. Checked before anything is
 * written so a rename never applies partially.
 */
function renameFileIssue(catalog: LibraryCatalog, affectsTemplates: boolean): string | null {
  if (catalog.templateErrors.length > 0 && affectsTemplates) {
    return "templates.json has errors. Fix the file first.";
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
      if (written.ok) catalog = written.catalog;
      else {
        notices.push({ color: "accent", title: "Templates not renamed", message: written.message });
      }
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
      if (written.ok) catalog = written.catalog;
      else {
        notices.push({
          color: "accent",
          title: "Kind style not renamed",
          message: written.errors.map((e) => e.message).join(" · "),
        });
      }
    }
  } catch (err) {
    notices.push(errorNotice("Kind style not renamed", err));
  }

  const n = result.written.length;
  const skippedNote =
    result.skipped.length > 0 ? ` · ${result.skipped.length} skipped` : "";
  return {
    state: {
      ...state,
      catalog,
      drafts: result.drafts,
      pendingKindRename: null,
    },
    notices: [
      {
        color: notices.length > 0 ? "accent" : "dark",
        title: notices.length > 0 ? "Kind partly renamed" : "Kind renamed",
        message: `“${from}” → “${to}” in ${n} prayer${n === 1 ? "" : "s"}${skippedNote}`,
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
  if (await kindExistsInLibrary(api, catalog, next, { drafts: state.drafts })) {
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
      `Fix first: ${plan.blocked.map((b) => `${b.path} (${b.reason})`).join(", ")}`,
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
    message: err instanceof Error ? err.message : String(err),
  };
}
