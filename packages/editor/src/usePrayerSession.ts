import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type PrayerLayoutFile,
  discoverKinds,
  isPrayerFilename,
  renameKind,
  renameLayoutFileKind,
  resolveStyles,
  type KindDef,
  type KindStyle,
  type LibraryManifest,
  type Prayer,
  layoutPathFor,
} from "@orthodox-prayer-toolkit/core";
import { getToolkitApi, isBrowserDev } from "./host";
import { scanLibraryCatalog } from "./catalog";
import type { LibraryEntry } from "./library";
import {
  applyDiskChange,
  applyReloadedDrafts,
  addKindToPrayer,
  applyKindRename,
  applyTemplateToPrayer,
  createKindTemplate,
  deleteKindInPrayer,
  deleteKindTemplate,
  dismissLibraryMigration,
  libraryMigrationStatus,
  migrateLibrary as migrateLibraryOp,
  removeLibraryStyle as removeLibraryStyleOp,
  setCreateTemplate as setCreateTemplateOp,
  setPrayerKindSpeaker,
  kindSpeakers,
  speakerRemovedTitle,
  withKindSpeaker,
  unusedLibraryStyles,
  updateKindTemplate,
  applyCatalogChunk,
  beginCreatePrayer,
  cancelCreatePrayer,
  clearDirtyDrafts,
  clearPendingLeave,
  commitCreatePrayer,
  createPrayerFile,
  deletePrayer,
  DESKTOP_REQUIRED_NOTICE,
  dirtyDrafts,
  discardDirty,
  DRAFT_VALIDATE_DEBOUNCE_MS,
  libraryKindSources,
  editDraft,
  editDraftAt,
  forgetPagesLayoutSteps,
  layoutReplaced,
  emptySessionState,
  errorNotice,
  exportEntry,
  exportPrayerFile,
  importPrayerFile,
  importPrayerText,
  isLibraryMetaPath,
  hasUnsaved,
  evictPreviousClean,
  createLibraryOpQueue,
  saidElsewhere,
  mergeOpResult,
  patchLibraryKindStyle,
  putPrayerFromText,
  redoDraft,
  requestKindRename,
  resetForLibrary,
  hasUnsavedWork,
  saveAllDirty,
  saveLibraryManifest as saveLibraryManifestOp,
  patchLibraryManifest as patchLibraryManifestOp,
  saveSelected,
  selectedDraft,
  setActiveVariant as setActiveVariantOp,
  setDraftErrors,
  setDraftVisibleVariants,
  sidebarEntries,
  takeDiskVersion,
  undoDraft,
  validationFor,
  type EditOptions,
  type ExportFormat,
  type ExportOptions,
  type LeaveAction,
  type LibraryMigrationReport,
  type PrayerSessionState,
  type SessionDraft,
  type SessionNotice,
  type LibraryOpRunner,
  type SessionOpResult,
  type TemplateEdit,
} from "./session";
import { holdsPrayer, layoutGivenUp, prayerIn, restoreDraft, type Recovered } from "./session/restore";
import type { ActiveVariant } from "./variant";
import {
  loadRecentLibraries,
  pushRecentLibrary,
  removeRecentLibrary,
  type RecentLibrary,
} from "./recentLibraries";
import { savePrayerView } from "./viewPrefs";
import {
  dirtyLayoutPaths,
  dirtyLayouts,
  discardLayouts,
  forgetLayout,
  forgetLayouts,
  getLayoutDraft,
  hasDirtyLayouts,
  isLayoutDirty,
  parseLayout,
  putStepLayout,
  reloadLayout,
  takeLayoutText,
  useLayoutDrafts,
  watchLayouts,
} from "./layoutDrafts";
import { prayerName } from "./session/names";
import { plainError } from "./session/plainError";
import { textAt } from "./session/persistPrayer";
import { choicesFor, textFileState, type FileState } from "./session/choices";
import { nextIsLayout, undoesOutside } from "./session/history";
import { sameContent } from "./session/same";
import {
  flushPendingEdits,
  hasUncommittedEdits,
  UNCOMMITTED_CHANGE_EVENT,
} from "./appCommands";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Where two values differ: typing in one field names the same place each time. */
function changedValues(before: unknown, after: unknown, at = ""): string[] {
  if (sameContent(before, after)) return [];
  // A value set inside something that was not there yet counts as that value.
  if (!(isObject(before) || isObject(after)) || (before !== undefined && !isObject(before)) || (after !== undefined && !isObject(after))) {
    return [at];
  }
  const a = (before ?? {}) as Record<string, unknown>;
  const b = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  // The first value of an edition makes the edition too: its id and name do not count.
  const own = before === undefined ? keys.filter((k) => k !== "id" && k !== "name") : keys;
  const inside = own.flatMap((k) => changedValues(a[k], b[k], `${at}.${k}`));
  return inside.length > 0 ? inside : [at];
}

export function usePrayerSession(opts?: {
  onNotice?: (n: SessionNotice) => void;
}) {
  const api = getToolkitApi();
  const onNotice = opts?.onNotice;
  const layoutsVersion = useLayoutDrafts();

  const [state, setState] = useState<PrayerSessionState>(() =>
    emptySessionState(),
  );
  const [opBusy, setOpBusy] = useState(false);
  const [awaitingCatalog, setAwaitingCatalog] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [kindRenameBusy, setKindRenameBusy] = useState(false);
  const [recentLibraries, setRecentLibraries] = useState<RecentLibrary[]>(() =>
    loadRecentLibraries(),
  );

  const stateRef = useRef(state);
  stateRef.current = state;
  function describeChoices(
    draft: SessionDraft | undefined,
    layout: ReturnType<typeof getLayoutDraft>,
    textFile: FileState | null,
  ) {
    const file = layout?.unreadable ?? "readable";
    const unsaved = !!layout && isLayoutDirty(layout);
    const choices = choicesFor(
      { file: textFile ?? "readable", unsaved: draft?.dirty === true, conflict: textFile !== null },
      { file, unsaved, conflict: unsaved && !!layout.conflict },
      { text: !!api.trashText && !draft?.noTrash, layout: !!api.trashText && !layout?.noTrash },
    );
    return { choices, file, unsaved };
  }
  /** Two equal answers offer the same choices in the same words. */
  const offered = (path: string): string => {
    const { drafts, catalog } = stateRef.current;
    const draft = drafts[path];
    const layout = catalog ? getLayoutDraft(catalog.root, path) : undefined;
    const text = draft?.diskConflict ? textFileState(draft.diskText, catalog?.libraryStylesRaw) : null;
    const { choices, file } = describeChoices(draft, layout, text);
    return JSON.stringify([choices, text ?? "readable", file]);
  };
  /** Looks at a Prayer's files now: what the watcher would tell in a moment. */
  const observe = async (root: string, path: string) => {
    const readFile = async (file: string) => ((await api.exists(root, file)) ? api.readText(root, file) : null);
    const read = await inLibrary(async () => [await readFile(path), await readFile(layoutPathFor(path))] as const);
    if (!read) return;
    const [text, layoutDisk] = read.value;
    if (getLayoutDraft(root, path)) takeLayoutText(root, path, layoutDisk);
    if (!stateRef.current.drafts[path]) return;
    if (stateRef.current.selectedPath === path) {
      flushPendingEdits();
      cancelDraftValidation();
    }
    commit(applyDiskChange(stateRef.current, path, text));
  };
  /** Unsaved work whose file is gone or cannot be read: discarding it loses it. */
  const withoutFile = (of: PrayerSessionState): Set<string> =>
    new Set([
      ...Object.entries(of.drafts)
        .filter(([, d]) => d.dirty && d.diskConflict && textFileState(d.diskText, of.catalog?.libraryStylesRaw) !== "readable")
        .map(([path]) => path),
      ...dirtyLayouts()
        .filter((d) => d.root === of.catalog?.root && d.unreadable)
        .map((d) => d.prayerPath),
    ]);
  /** Unsaved Prayers or print layouts. */
  const anyUnsaved = () => hasUnsaved(stateRef.current) || hasDirtyLayouts();
  /** Asks before leaving (unlike `requestLeave`, also for unsaved layouts). */
  const askLeave = (action: LeaveAction) => ({
    state: { ...stateRef.current, pendingLeave: action },
    notices: [],
  });
  const validateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanGenRef = useRef(0);

  /** Counts `openEntry`. */
  const clickRef = useRef(0);
  /** Counts the Libraries opened: another number is another Library, also at the same path. */
  const openedRef = useRef(0);
  /** Asked after an await: whether the Library is still the one of before it. */
  const thisLibrary = (): (() => boolean) => {
    const opened = openedRef.current;
    return () => openedRef.current === opened;
  };
  /**
   * The rule of every await inside the open Library: null when another one is
   * open by the time `work` ends (its failure then too). What it brought belongs
   * nowhere, and the caller does nothing more.
   */
  const inLibrary = async <T,>(work: (root: string) => Promise<T>): Promise<{ value: T } | null> => {
    const root = stateRef.current.catalog?.root;
    if (root === undefined) return null;
    const still = thisLibrary();
    try {
      const value = await work(root);
      return still() ? { value } : null;
    } catch (err) {
      if (still()) throw err;
      return null;
    }
  };

  /** The Library whose folder is not there: the list and the drafts stay. */
  const [goneRoot, setGoneRoot] = useState<string | null>(null);
  const goneRef = useRef<string | null>(null);
  const markGone = (root: string | null) => {
    goneRef.current = root;
    setGoneRoot(root);
  };
  /** Looks whether the open Library's folder is there, and remembers. */
  const libraryThere = async (root: string): Promise<boolean> => {
    const there = (await api.libraryThere?.(root).catch(() => false)) ?? true;
    if (stateRef.current.catalog?.root === root) markGone(there ? null : root);
    return there;
  };

  const libraryThereRef = useRef(libraryThere);
  libraryThereRef.current = libraryThere;

  const emit = useCallback(
    (notices: SessionNotice[]) => {
      // A read or write that failed may have found the folder gone.
      const root = stateRef.current.catalog?.root;
      if (root && notices.some((n) => n.color === "accent")) void libraryThereRef.current(root);
      if (!onNotice) return;
      for (const notice of notices) onNotice(notice);
    },
    [onNotice],
  );

  /**
   * Apply an op result. Pass `start` (the state an async op ran on) to merge
   * only what the op changed, keeping edits that landed while it awaited I/O.
   */
  const commit = useCallback(
    (result: SessionOpResult, start?: PrayerSessionState) => {
      emit(result.notices);
      const next = start
        ? mergeOpResult(stateRef.current, start, result)
        : result.state;
      stateRef.current = next;
      setState(next);
    },
    [emit],
  );

  /** Run an async session op on the current state and merge its result. */
  const runOp = useCallback(
    async <R extends SessionOpResult>(
      op: (state: PrayerSessionState) => Promise<R>,
    ): Promise<R> => {
      const start = stateRef.current;
      const still = thisLibrary();
      const result = await op(start);
      // The op wrote where it was asked; only a failure is still of use.
      if (!still()) {
        emit(saidElsewhere(start.catalog?.root ?? "", result.notices));
        return result;
      }
      // Typing that arrived while the op ran belongs to the Prayer on screen.
      if (result.state.selectedPath !== start.selectedPath) flushPendingEdits();
      commit(result, start);
      return result;
    },
    [commit, emit],
  );

  const emitRef = useRef(emit);
  emitRef.current = emit;
  /** templates.json / styles.json / migration writes, one at a time. */
  const runLibraryOpRef = useRef<LibraryOpRunner | null>(null);
  runLibraryOpRef.current ??= createLibraryOpQueue({
    get: () => stateRef.current,
    set: (next) => {
      stateRef.current = next;
      setState(next);
    },
    emit: (notices) => emitRef.current(notices),
    opened: thisLibrary,
  });
  const runLibraryOp = runLibraryOpRef.current;

  const cancelDraftValidation = useCallback(() => {
    if (validateTimerRef.current !== null) {
      clearTimeout(validateTimerRef.current);
      validateTimerRef.current = null;
    }
  }, []);

  // Nothing of the session runs on after it.
  useEffect(() => cancelDraftValidation, [cancelDraftValidation]);

  const scheduleDraftValidation = useCallback(
    (path: string) => {
      cancelDraftValidation();
      validateTimerRef.current = setTimeout(() => {
        validateTimerRef.current = null;
        const draft = stateRef.current.drafts[path];
        if (!draft) return;
        const { errors, warnings } = validationFor(draft.prayer);
        const next = setDraftErrors(stateRef.current, path, errors, warnings);
        if (next === stateRef.current) return;
        stateRef.current = next;
        setState(next);
      }, DRAFT_VALIDATE_DEBOUNCE_MS);
    },
    [cancelDraftValidation],
  );

  const persistCurrentView = useCallback(() => {
    const catalog = stateRef.current.catalog;
    const path = stateRef.current.selectedPath;
    const cols = selectedDraft(stateRef.current)?.visibleVariants ?? [];
    if (!catalog || !path || cols.length === 0) return;
    savePrayerView(catalog.root, path, cols);
  }, []);

  const rememberRecent = useCallback((root: string) => {
    setRecentLibraries(pushRecentLibrary(root));
  }, []);

  const forgetRecent = useCallback((root: string) => {
    setRecentLibraries(removeRecentLibrary(root));
  }, []);

  const startCatalogScan = useCallback(
    async (root: string) => {
      const gen = ++scanGenRef.current;
      setAwaitingCatalog(true);
      rememberRecent(root);
      try {
        if (stateRef.current.catalog?.root !== root) {
          openedRef.current += 1;
          markGone(null);
          // What the closed one leaves: its layouts as on disk, a check still to come.
          forgetLayouts(root);
          cancelDraftValidation();
        }
        // Read again while it is gone: what is shown stays.
        else if (!(await libraryThereRef.current(root)) || scanGenRef.current !== gen) return;
        let first = true;
        for await (const catalog of scanLibraryCatalog(root, api)) {
          if (scanGenRef.current !== gen) return;
          // Not in a state updater: it may run after the notices are sent.
          const { state: next, notices } = applyCatalogChunk(stateRef.current, catalog, {
            replace: first,
          });
          stateRef.current = next;
          setState(next);
          first = false;
          setAwaitingCatalog(false);
          emit(notices);
        }
        if (scanGenRef.current !== gen) return;
        if (!(await libraryThereRef.current(root))) return;
        const catalog = stateRef.current.catalog;
        const paths = Object.keys(stateRef.current.drafts);
        if (catalog && paths.length > 0) {
          const files: { path: string; text: string | null }[] = [];
          const readNotices: SessionNotice[] = [];
          for (const path of paths) {
            try {
              const text = (await api.exists(catalog.root, path))
                ? await api.readText(catalog.root, path)
                : null;
              files.push({ path, text });
            } catch (err) {
              readNotices.push(errorNotice("Could not reload prayer", err));
            }
          }
          if (scanGenRef.current !== gen) return;
          if (stateRef.current.selectedPath) cancelDraftValidation();
          const result = applyReloadedDrafts(stateRef.current, files);
          commit({
            ...result,
            notices: [...readNotices, ...result.notices],
          });
        }
      } catch (err) {
        if (scanGenRef.current !== gen) return;
        setAwaitingCatalog(false);
        // The open one went while it was read: said where it is shown.
        if (stateRef.current.catalog?.root === root && !(await libraryThereRef.current(root))) return;
        if (scanGenRef.current !== gen) return;
        emit([errorNotice("Could not open library", err)]);
      } finally {
        if (scanGenRef.current === gen) setAwaitingCatalog(false);
      }
    },
    [api, cancelDraftValidation, commit, emit, rememberRecent],
  );

  const selected = selectedDraft(state);
  const draft = selected?.prayer ?? null;
  const draftErrors =
    selected?.errors ??
    state.catalog?.entries.find((e) => e.path === state.selectedPath)
      ?.errors ??
    [];
  const draftWarnings = useMemo(
    () =>
      selected?.warnings ??
      (selected ? validationFor(selected.prayer).warnings : []),
    [selected],
  );
  const visibleVariants = selected?.visibleVariants ?? [];
  const dirty = selected?.dirty === true;
  const openLayout = state.catalog && state.selectedPath ? getLayoutDraft(state.catalog.root, state.selectedPath) : undefined;
  // What a conflict of the open Prayer offers (choices.ts).
  const openStyles = state.catalog?.libraryStylesRaw;
  const textFile = useMemo(
    () => (selected?.diskConflict ? textFileState(selected.diskText, openStyles) : null),
    [selected?.diskConflict, selected?.diskText, openStyles],
  );
  const { choices, unsaved: layoutUnsavedNow } = describeChoices(selected, openLayout, textFile);
  const unsaved = dirtyDrafts(state);
  const unsavedCount = Object.keys(unsaved).length;
  // "Discard all" loses these for good: there is no file to go back to.
  const unsavedWithoutFile = useMemo(() => withoutFile(state).size, [state.drafts, state.catalog, layoutsVersion]);
  const sessionHasUnsaved = hasUnsaved(state);
  const library = state.catalog;
  const selectedPath = state.selectedPath;
  const busy = opBusy || awaitingCatalog;
  const activeVariant = visibleVariants[0] ?? null;

  /** Every kind the library knows (prayers, templates, style keys). */
  // Every edit makes a new `drafts`; keep the old array while the kinds are
  // the same, so resolvedStyles (and every memoized editor row) stays put.
  const libraryKindsRef = useRef<string[]>([]);
  const libraryKinds = useMemo(() => {
    const next = discoverKinds(libraryKindSources(library, state.drafts));
    const prev = libraryKindsRef.current;
    if (next.length === prev.length && next.every((k, i) => k === prev[i])) {
      return prev;
    }
    libraryKindsRef.current = next;
    return next;
  }, [library, state.drafts]);

  const resolvedStyles = useMemo(
    () =>
      resolveStyles({
        discoveredKinds: libraryKinds,
        libraryOverrides: library?.libraryStyles,
      }),
    [library, libraryKinds],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const startupRoot = await api.getStartupLibrary();
        if (cancelled || !startupRoot) return;
        await startCatalogScan(startupRoot);
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to open example library", err);
        emit([errorNotice("Example library", err)]);
      }
    })();
    return () => {
      cancelled = true;
      scanGenRef.current += 1;
    };
  }, [api, emit, startCatalogScan]);

  const activateLibraryRoot = useCallback(
    async (root: string): Promise<boolean> => {
      flushPendingEdits();
      // Settings still being written go into the Library they were typed for.
      await runLibraryOp.settled();
      if (anyUnsaved()) {
        commit(askLeave({ type: "open-folder", root }));
        return false;
      }
      commit({ state: resetForLibrary(), notices: [] });
      await startCatalogScan(root);
      return true;
    },
    [commit, startCatalogScan],
  );

  const openFolder = async (): Promise<boolean> => {
    if (isBrowserDev()) {
      emit([DESKTOP_REQUIRED_NOTICE]);
      return false;
    }
    const root = await api.openLibraryFolder();
    if (!root) return false;
    return activateLibraryRoot(root);
  };

  const openRecentLibrary = async (path: string): Promise<boolean> => {
    if (isBrowserDev()) {
      emit([DESKTOP_REQUIRED_NOTICE]);
      return false;
    }
    try {
      const root = await api.openLibraryPath(path);
      return await activateLibraryRoot(root);
    } catch (err) {
      // A stick that is not in keeps its entry; the row has its own X.
      emit([errorNotice("Could not open library", err)]);
      return false;
    }
  };

  /** Asks for the place and makes the folder; null: cancelled or refused (said). */
  const makeLibraryFolder = async (input: { name: string; manifest: LibraryManifest }): Promise<string | null> => {
    try {
      const root = await api.createLibraryFolder({
        name: input.name,
        manifestJson: `${JSON.stringify(input.manifest, null, 2)}\n`,
      });
      if (root) emit([{ color: "dark", title: "Library created", message: "" }]);
      return root;
    } catch (err) {
      emit([errorNotice("Could not create library", err)]);
      return null;
    }
  };

  /** False: not made, or unsaved work is asked about first (then it is made after the answer). */
  const createLibrary = async (input: {
    name: string;
    manifest: LibraryManifest;
  }): Promise<boolean> => {
    if (isBrowserDev()) {
      emit([DESKTOP_REQUIRED_NOTICE]);
      return false;
    }
    flushPendingEdits();
    await runLibraryOp.settled();
    if (anyUnsaved()) {
      commit(askLeave({ type: "create-library", input }));
      return false;
    }
    const root = await makeLibraryFolder(input);
    return root ? await activateLibraryRoot(root) : false;
  };

  const requestReloadLibrary = () => {
    const catalog = stateRef.current.catalog;
    if (!catalog) return;
    // Nothing to read over the drafts from: only a look whether it is back.
    if (goneRef.current === catalog.root) return void retryLibrary();
    flushPendingEdits();
    if (anyUnsaved()) {
      commit(askLeave({ type: "reload-library" }));
      return;
    }
    void startCatalogScan(catalog.root);
  };

  const saveLibraryManifest = async (manifest: LibraryManifest) => {
    setOpBusy(true);
    try {
      const result = await runOp((state) =>
        saveLibraryManifestOp(state, api, manifest),
      );
      if (result.notices.some((n) => n.color === "accent")) {
        throw new Error(result.notices[0]?.message ?? "Could not save");
      }
    } finally {
      setOpBusy(false);
    }
  };

  /** Save some fields of `manifest.json` (queued with the other library files). */
  const patchLibraryManifest = async (patch: Partial<LibraryManifest>) => {
    await runLibraryOp((state) => patchLibraryManifestOp(state, api, patch));
  };

  const openEntry = async (
    entry: LibraryEntry,
    opts?: { openSettings?: boolean; openStyles?: boolean },
  ): Promise<{ openSettings?: boolean; openStyles?: boolean } | null> => {
    if (!stateRef.current.catalog) return null;
    // Only the last click counts, however late an earlier one's file comes.
    const click = ++clickRef.current;
    if (
      stateRef.current.selectedPath === entry.path &&
      stateRef.current.drafts[entry.path]
    ) {
      return opts ?? null;
    }
    flushPendingEdits();
    cancelDraftValidation();
    persistCurrentView();
    const cached = stateRef.current.drafts[entry.path];
    if (cached) {
      const next = {
        ...evictPreviousClean(stateRef.current, entry.path),
        selectedPath: entry.path,
      };
      stateRef.current = next;
      setState(next);
      return opts ?? null;
    }
    try {
      const read = await inLibrary((root) => api.readText(root, entry.path));
      if (!read || clickRef.current !== click) return null;
      const raw = read.value;
      // Typed while the file was read: into the Prayer still shown, not this one.
      flushPendingEdits();
      let notices: SessionNotice[] = [];
      setState((current) => {
        const evicted = evictPreviousClean(current, entry.path);
        if (evicted.drafts[entry.path]) {
          const next = { ...evicted, selectedPath: entry.path };
          stateRef.current = next;
          return next;
        }
        const result = putPrayerFromText(evicted, entry.path, raw);
        notices = result.notices;
        stateRef.current = result.state;
        return result.state;
      });
      emit(notices);
      return stateRef.current.selectedPath === entry.path ? (opts ?? null) : null;
    } catch (err) {
      if (clickRef.current === click) emit([errorNotice("Could not open prayer", err)]);
      return null;
    }
  };

  const updateDraft = (next: Prayer, options?: EditOptions) => {
    const result = editDraft(stateRef.current, next, options);
    if (result.state === stateRef.current) return;
    commit(result);
    if (result.state.selectedPath) {
      scheduleDraftValidation(result.state.selectedPath);
    }
  };

  /**
   * Edit prayers by path (opened in the background when not yet open) as
   * unsaved changes, one undo step each. Returns the paths that changed.
   * `beforeApply` runs after the files are read, right before the edits.
   * A file that cannot be read stops all of it, or (`skipUnreadable`) only
   * its own change.
   */
  const editPrayersAt = async (
    changes: Array<{ path: string; edit: (prayer: Prayer) => Prayer }>,
    beforeApply?: () => void,
    options: { skipUnreadable?: boolean } = {},
  ): Promise<string[]> => {
    const read = await inLibrary(async (root) => {
      const texts = new Map<string, string>();
      for (const { path } of changes) {
        if (stateRef.current.drafts[path]) continue;
        try {
          texts.set(path, await api.readText(root, path));
        } catch (err) {
          if (!options.skipUnreadable) throw err;
        }
      }
      return texts;
    });
    if (!read) return [];
    const texts = read.value;
    beforeApply?.();
    let next = stateRef.current;
    const listed = new Set(next.catalog?.entries.map(entry => entry.path));
    for (const { path } of changes) {
      if (!listed.has(path)) throw new Error(`${path} is no longer in the Library.`);
      const text = texts.get(path);
      if (!next.drafts[path] && text !== undefined) {
        next = putPrayerFromText(next, path, text, { select: false }).state;
      }
      if (!next.drafts[path] && !options.skipUnreadable) {
        throw new Error(`Could not open ${path}.`);
      }
    }
    const changed: string[] = [];
    for (const { path, edit } of changes) {
      const current = next.drafts[path];
      if (!current) continue;
      const edited = edit(current.prayer);
      if (edited === current.prayer) continue;
      next = editDraftAt(next, path, edited).state;
      changed.push(path);
    }
    commit({ state: next, notices: [] });
    for (const path of changed) scheduleDraftValidation(path);
    return changed;
  };

  const stepHistory = (step: typeof undoDraft, path?: string): boolean => {
    const at = path ?? stateRef.current.selectedPath;
    const root = stateRef.current.catalog?.root;
    // A step may hold the print layout too (a restore): it changes places with the one there is.
    let put: PrayerLayoutFile | undefined;
    // Undo of someone else's change says so, seen or not.
    const outside = step === undoDraft && !!at && undoesOutside(stateRef.current.drafts[at]?.history);
    const next = step(stateRef.current, path, (layout) => {
      put = layout;
      return (at && root ? getLayoutDraft(root, at)?.file : undefined) ?? layout;
    });
    if (next === stateRef.current) return false;
    stateRef.current = next;
    setState(next);
    if (put && root && at) putStepLayout(root, at, put);
    const stepped = path ?? next.selectedPath;
    if (stepped) scheduleDraftValidation(stepped);
    if (outside) emit([{ color: "dark", title: "Change from outside undone", message: "" }]);
    return true;
  };

  const undo = () => stepHistory(undoDraft);
  const redo = () => stepHistory(redoDraft);
  /**
   * Undo or redo one change of the text of an open draft that need not be
   * selected. False also when a change of its print layout alone is next.
   */
  const stepPrayerAt = (path: string, direction: "undo" | "redo") =>
    !nextIsLayout(stateRef.current.drafts[path]?.history, direction) &&
    stepHistory(direction === "undo" ? undoDraft : redoDraft, path);

  const replaceState = (next: PrayerSessionState) => {
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
  };

  /** The print view shows its pages: their layout edits are steps of the Undo list. */
  const pagesRef = useRef(false);

  // The layout's part in the one Undo list.
  useEffect(
    () =>
      watchLayouts({
        edited: (root, path, before, after) => {
          const { catalog, selectedPath, drafts } = stateRef.current;
          const prayer = drafts[path]?.prayer;
          const changed = changedValues(before, after);
          // A setting given the value it has is no step, and ends no Redo.
          if (!pagesRef.current || root !== catalog?.root || path !== selectedPath || !prayer || changed.length === 0) return;
          // Typing in one field is one step; another setting starts the next.
          const step = {
            beside: { layout: before, pages: true as const },
            coalesceKey: `pages-layout:${changed.join()}`,
            maxGap: 700,
          };
          replaceState(editDraftAt(stateRef.current, path, prayer, step).state);
        },
        unread: (root, path, error) => {
          if (root !== stateRef.current.catalog?.root) return;
          const message = `“${prayerName(stateRef.current, path)}”: ${plainError(error)}`;
          emitRef.current([{ color: "accent", title: "Print layout not read", message }]);
        },
        replaced: (root, path, outside) => {
          if (root !== stateRef.current.catalog?.root) return;
          const seen = pagesRef.current && path === stateRef.current.selectedPath ? outside : null;
          replaceState(layoutReplaced(stateRef.current, path, seen));
        },
      }),
    [],
  );

  /**
   * While the pages show, each layout edit of the open Prayer is a step of its
   * history, among the text's in the order made. When they go or show another
   * Prayer, those steps are forgotten: no Undo changes a layout out of sight.
   * An app without Undo of layout edits never calls this.
   */
  const showPages = (shown: boolean) => {
    pagesRef.current = shown;
    replaceState(forgetPagesLayoutSteps(stateRef.current));
  };

  /**
   * Recovered work (after a crash) becomes an unsaved draft; nothing is
   * written. `asBefore`: the file is still what the work began from.
   */
  const restoreUnsaved = (path: string, disk: string | null, recovered: Recovered): boolean => {
    const root = stateRef.current.catalog?.root;
    // A layout not read since its file changed reads it first: that is from outside.
    if (root && recovered.layoutFile) takeLayoutText(root, path, recovered.layoutFile.disk);
    const next = restoreDraft(stateRef.current, path, disk, recovered);
    if (next === stateRef.current) return false;
    stateRef.current = next;
    setState(next);
    scheduleDraftValidation(path);
    return true;
  };

  /** Save these unsaved prayers only; why one was refused, or null. */
  const savePrayersAt = async (paths: readonly string[]): Promise<string | null> => {
    cancelDraftValidation();
    persistCurrentView();
    setOpBusy(true);
    try {
      if (!(await inLibrary(() => runLibraryOp.settled()))) return "Another Library is open.";
      const result = await runOp((state) => saveAllDirty(state, api, paths));
      return result.notices.find((n) => n.color === "accent")?.message ?? null;
    } finally {
      setOpBusy(false);
    }
  };

  /** A print layout changed outside under unsaved edits, and its Prayer did not. */
  const layoutInConflict = (path: string): boolean => {
    const root = stateRef.current.catalog?.root;
    const layout = root ? getLayoutDraft(root, path) : undefined;
    return !!layout?.conflict && isLayoutDirty(layout) && !stateRef.current.drafts[path]?.diskConflict;
  };

  /**
   * "Use the file": each part that waits takes what its file holds, where the
   * table says it can (choices.ts). Also reads a file that would not open.
   */
  const reloadFromDisk = async (path: string) => {
    const catalog = stateRef.current.catalog;
    if (!catalog) return;
    const root = catalog.root;
    // What is done is what was offered: anything else by now, and only the banner changes.
    const shown = offered(path);
    const readFile = async (file: string) => ((await api.exists(root, file)) ? api.readText(root, file) : null);
    let text: string | null;
    let layoutDisk: string | null;
    try {
      if (!(await inLibrary(() => observe(root, path))) || offered(path) !== shown) return;
      const read = await inLibrary(async () => [await readFile(path), await readFile(layoutPathFor(path))] as const);
      if (!read) return;
      [text, layoutDisk] = read.value;
    } catch (err) {
      emit([errorNotice("Could not reload prayer", err)]);
      return;
    }
    const draft = stateRef.current.drafts[path];
    const layout = getLayoutDraft(root, path);
    const waits = layout?.conflict === true && isLayoutDirty(layout);
    let takeText = true;
    let takeLayout = false;
    if (draft?.diskConflict || waits) {
      const layoutRead = parseLayout(layoutDisk);
      const { take } = choicesFor(
        {
          file: draft?.diskConflict ? textFileState(text, catalog.libraryStylesRaw) : "readable",
          unsaved: draft?.dirty === true,
          conflict: draft?.diskConflict !== undefined,
        },
        { file: layoutRead.unreadable ?? "readable", unsaved: !!layout && isLayoutDirty(layout), conflict: waits },
        { text: !!api.trashText && !draft?.noTrash, layout: !!api.trashText && !layout?.noTrash },
      );
      // The files changed since the choice was offered.
      if (take.length === 0) {
        emit([{ color: "accent", title: "Cannot use the file", message: "It can’t be read." }]);
        return;
      }
      takeText = take.includes("text");
      takeLayout = take.includes("layout");
    }
    // A Prayer that is there to take, or none: then the whole version goes.
    const gone = takeText && textFileState(text, catalog.libraryStylesRaw) !== "readable";
    const mine = takeLayout && !gone ? layout : undefined;
    if (mine) {
      try {
        if (!(await inLibrary(() => reloadLayout(root, path)))) return;
      } catch (err) {
        emit([errorNotice("Could not reload prayer", err)]);
        return;
      }
    }
    // Given up for good where the file's layout must not be written over.
    const back = mine && getLayoutDraft(root, path)?.readOnly === null ? mine.file : undefined;
    if (!takeText) {
      if (back) replaceState(layoutGivenUp(stateRef.current, path, back));
      return;
    }
    if (stateRef.current.selectedPath === path) {
      // Pending typing goes with the rest of the version the user gave up.
      flushPendingEdits();
      cancelDraftValidation();
    }
    const next = takeDiskVersion(stateRef.current, path, text, back && { layout: back });
    // No Prayer to hold it: the layout's edits go with the text's.
    if (gone && layout && (text === null || isLayoutDirty(layout))) forgetLayout(root, path);
    stateRef.current = next;
    setState(next);
  };

  // Other columns rebuild the text surface: what is being typed goes in first.
  const setVisibleVariants = (cols: ActiveVariant[]) => {
    flushPendingEdits();
    const next = setDraftVisibleVariants(stateRef.current, cols);
    stateRef.current = next;
    setState(next);
  };

  const setActiveVariant = (v: ActiveVariant) => {
    flushPendingEdits();
    const next = setActiveVariantOp(stateRef.current, v);
    stateRef.current = next;
    setState(next);
  };

  /** `path`: the Prayer the press was on; another may be opened while this waits. */
  const save = async (options: { overMine?: boolean } = {}, path = stateRef.current.selectedPath) => {
    // A Kind rename still on its way comes first: it would take this save for a change from outside.
    if (!(await inLibrary(() => runLibraryOp.settled()))) return;
    if (!path || !hasUnsavedWork(stateRef.current, path)) return;
    if (stateRef.current.selectedPath === path) cancelDraftValidation();
    setOpBusy(true);
    try {
      await runOp((state) => saveSelected(state, api, path, options));
    } finally {
      setOpBusy(false);
    }
  };

  const saveDraft = () => save();

  /**
   * "Save my version": writes the open Prayer (and its print layout) over what
   * changed outside, or makes its file again. Only a press on that button does:
   * a plain Save leaves a conflict alone.
   */
  const saveMyVersion = async (path: string) => {
    const root = stateRef.current.catalog?.root;
    if (!root || stateRef.current.selectedPath !== path) return;
    flushPendingEdits();
    const shown = offered(path);
    // A failed look is no matter: saving reads the file again and says why.
    if (!(await inLibrary(() => observe(root, path).catch(() => {})))) return;
    if (offered(path) !== shown) return;
    await save({ overMine: true }, path);
  };

  const saveAllUnsaved = async (): Promise<boolean> => {
    cancelDraftValidation();
    persistCurrentView();
    setOpBusy(true);
    try {
      if (!(await inLibrary(() => runLibraryOp.settled()))) return false;
      const result = await runOp((state) => saveAllDirty(state, api));
      return !result.notices.some((n) => n.color === "accent");
    } finally {
      setOpBusy(false);
    }
  };

  const beginCreate = async () => {
    await runOp((state) => beginCreatePrayer(state, api));
  };

  const cancelCreate = () => {
    const next = cancelCreatePrayer(stateRef.current);
    stateRef.current = next;
    setState(next);
    setCreateBusy(false);
  };

  /** A create with `onProblem` hands over why it failed instead of a toast. */
  const quiet = (onProblem: ((message: string) => void) | undefined) =>
    async <R extends SessionOpResult>(start: PrayerSessionState, op: () => Promise<R>): Promise<R> => {
      const result = await op();
      if (!onProblem || result.state !== start) return result;
      const failed = result.notices.find((n) => n.color === "accent");
      if (failed) {
        onProblem(failed.message);
        const root = start.catalog?.root;
        if (root) void libraryThere(root);
      }
      return { ...result, notices: result.notices.filter((n) => n !== failed) };
    };

  const commitCreate = async (onProblem?: (message: string) => void) => {
    persistCurrentView();
    setCreateBusy(true);
    try {
      await runOp((state) => quiet(onProblem)(state, () => commitCreatePrayer(state, api)));
    } finally {
      setCreateBusy(false);
    }
  };

  /** Save a finished prayer (e.g. an Import draft) as a new library file. */
  const createPrayer = async (
    prayer: Prayer,
    variant: ActiveVariant,
    onProblem?: (message: string) => void,
  ): Promise<boolean> => {
    persistCurrentView();
    setCreateBusy(true);
    try {
      const start = stateRef.current;
      const result = await runOp((state) =>
        quiet(onProblem)(state, () => createPrayerFile(state, api, prayer, variant)),
      );
      return result.state !== start;
    } finally {
      setCreateBusy(false);
    }
  };

  /** Copy a prayer file into the Library; why it was refused, or null. */
  const importPrayerContent = async (name: string, content: string): Promise<string | null> => {
    let problem: string | null = null;
    persistCurrentView();
    await runOp((state) =>
      quiet((message) => (problem = message))(state, () => importPrayerText(state, api, name, content)),
    );
    return problem;
  };

  const deleteQuestion = useRef(0);
  const setPendingDelete = async (entry: LibraryEntry | null) => {
    const question = ++deleteQuestion.current;
    let pending: PrayerSessionState["pendingDelete"] = entry;
    // A host without a Trash asks just once, before the first press.
    if (entry && !api.trashText) {
      try {
        const read = await inLibrary(async root => ({
          prayer: stateRef.current.drafts[entry.path]?.diskText ?? await api.readText(root, entry.path),
          layout: await textAt(api, root, layoutPathFor(entry.path)),
        }));
        if (!read || question !== deleteQuestion.current) return;
        pending = { ...entry, expected: read.value };
      } catch (err) {
        if (question === deleteQuestion.current) emit([errorNotice("Cannot delete prayer", err)]);
        return;
      }
    }
    commit({ state: { ...stateRef.current, pendingDelete: pending, deleteForGood: !!pending?.expected }, notices: [] });
  };

  const deleteEntry = async (entry: LibraryEntry) => {
    setDeleteBusy(true);
    try {
      if (stateRef.current.selectedPath === entry.path) {
        cancelDraftValidation();
      }
      const { deleteForGood: forGood, pendingDelete } = stateRef.current;
      await runOp((state) =>
        deletePrayer(state, api, entry, { forGood: forGood && pendingDelete?.path === entry.path }),
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  const exportEntryFn = async (
    entry: LibraryEntry,
    variant: ActiveVariant,
    format: ExportFormat = "flat-json",
    options: ExportOptions = {},
  ): Promise<string | null | false> => {
    const result = await exportEntry(
      stateRef.current,
      api,
      entry,
      variant,
      format,
      options,
    );
    emit(result.notices);
    return result.exportedPath;
  };

  const exportPrayerFileFn = async (entry: LibraryEntry) => {
    const result = await exportPrayerFile(stateRef.current, api, entry);
    emit(result.notices);
  };

  const importPrayerFileFn = async () => {
    setOpBusy(true);
    try {
      persistCurrentView();
      await runOp((state) => importPrayerFile(state, api));
    } finally {
      setOpBusy(false);
    }
  };

  /** Patch one kind's library style (queued; applied to the latest map). */
  const patchKindStyle = async (kind: string, partial: Partial<KindStyle>) => {
    await runLibraryOp((state) => patchLibraryKindStyle(state, api, kind, partial));
  };

  /** Library-wide rename (queued with the other library-file ops). */
  const renameRebase = (from: string, to: string) => (p: Prayer) =>
    renameKind(p, from, to);

  /** False: refused, nothing was renamed. */
  const requestKindRenameFn = async (from: string, to: string): Promise<boolean> => {
    cancelDraftValidation();
    persistCurrentView();
    setKindRenameBusy(true);
    try {
      const result = await runLibraryOp((state) => requestKindRename(state, api, from, to), {
        // Applied right away (no confirm) when it rewrote anything.
        rebaseDraft: () => renameRebase(from, to.trim()),
        rebaseLayout: () => (f) => renameLayoutFileKind(f, from, to.trim()),
      });
      return !result.refused;
    } finally {
      setKindRenameBusy(false);
    }
  };

  const confirmKindRename = async (): Promise<boolean> => {
    if (!stateRef.current.pendingKindRename) return false;
    setKindRenameBusy(true);
    try {
      cancelDraftValidation();
      persistCurrentView();
      const result = await runLibraryOp(
        (state): Promise<SessionOpResult> =>
          state.pendingKindRename
            ? applyKindRename(state, api, state.pendingKindRename)
            : Promise.resolve({ state, notices: [] }),
        {
          rebaseDraft: (start) =>
            start.pendingKindRename
              ? renameRebase(start.pendingKindRename.from, start.pendingKindRename.to)
              : undefined,
          rebaseLayout: (start) => {
            const rename = start.pendingKindRename;
            return rename ? (f) => renameLayoutFileKind(f, rename.from, rename.to) : undefined;
          },
        },
      );
      return !result.refused;
    } finally {
      setKindRenameBusy(false);
    }
  };

  /** Sync per-prayer edit op on the selected draft (undoable, re-validated). */
  const runDraftOp = (result: SessionOpResult) => {
    emit(result.notices);
    if (result.state === stateRef.current) return;
    commit({ ...result, notices: [] });
    if (result.state.selectedPath) {
      scheduleDraftValidation(result.state.selectedPath);
    }
  };

  const addKind = (id: string, options?: { speaker?: boolean }) => {
    flushPendingEdits();
    runDraftOp(addKindToPrayer(stateRef.current, id, options));
  };

  const deleteKind = (kind: string) => {
    flushPendingEdits();
    runDraftOp(deleteKindInPrayer(stateRef.current, kind));
  };

  /** Speakers a switch took from Blocks ("root\npath\nkind"): turning it on gives them back. */
  const takenSpeakers = useRef(new Map<string, ReadonlyMap<string, string>>());

  const setKindSpeaker = (kind: string, allowed: boolean) => {
    flushPendingEdits();
    const path = stateRef.current.selectedPath;
    const before = path ? stateRef.current.drafts[path]?.prayer : undefined;
    if (!path || !before) return;
    const key = `${stateRef.current.catalog?.root}\n${path}\n${kind}`;
    runDraftOp(setPrayerKindSpeaker(stateRef.current, kind, allowed, takenSpeakers.current.get(key)));
    const after = stateRef.current.drafts[path]?.prayer;
    const lost = allowed || after === before ? new Map<string, string>() : kindSpeakers(before, kind);
    if (lost.size === 0) return;
    takenSpeakers.current.set(key, lost);
    // Paths repeat across Libraries: the toast belongs to the one it came from.
    const still = thisLibrary();
    const undo = () => {
      if (!still()) return;
      // Nothing done since: the step itself. Else the speakers come back alone.
      if (stateRef.current.drafts[path]?.prayer === after && stepPrayerAt(path, "undo")) return;
      if (stateRef.current.selectedPath === path) return setKindSpeaker(kind, true);
      // Another Prayer is shown: that one takes them, opened behind if it was let go.
      void editPrayersAt([{ path, edit: (p) => withKindSpeaker(p, kind, true, lost) }]).catch((err) =>
        emit([errorNotice("Speakers not put back", err)]),
      );
    };
    emit([{ color: "dark", title: speakerRemovedTitle(lost.size), message: "", autoClose: 10_000, action: { label: "Undo", onPress: undo } }]);
  };

  const applyTemplate = (templateId: string) => {
    flushPendingEdits();
    runDraftOp(applyTemplateToPrayer(stateRef.current, templateId));
  };

  const setCreateTemplate = (templateId: string | null) => {
    const next = setCreateTemplateOp(stateRef.current, templateId);
    stateRef.current = next;
    setState(next);
  };

  const createTemplate = async (input: {
    label: string;
    id?: string;
    kinds?: KindDef[];
  }): Promise<string | null> => {
    const result = await runLibraryOp((state) =>
      createKindTemplate(state, api, input),
    );
    return result.templateId;
  };

  /** Pass a function to edit the template as it is when the write runs. */
  const updateTemplate = async (id: string, edit: TemplateEdit) => {
    await runLibraryOp((state) => updateKindTemplate(state, api, id, edit));
  };

  const deleteTemplate = async (id: string) => {
    await runLibraryOp((state) => deleteKindTemplate(state, api, id));
  };

  const removeLibraryStyle = async (kind: string) => {
    await runLibraryOp((state) => removeLibraryStyleOp(state, api, kind));
  };

  /** Run the library migration; the report lists written / skipped / failed paths. */
  const migrateLibrary = async (): Promise<LibraryMigrationReport | null> => {
    flushPendingEdits();
    cancelDraftValidation();
    setOpBusy(true);
    try {
      const result = await runLibraryOp(
        (state) => migrateLibraryOp(state, api),
        // The report notice comes first; the migration dialog shows the full report.
        { notices: (r) => (r.report ? r.notices.slice(1) : r.notices) },
      );
      return result.report;
    } finally {
      setOpBusy(false);
    }
  };

  const dismissMigration = () => {
    const next = dismissLibraryMigration(stateRef.current);
    stateRef.current = next;
    setState(next);
  };

  const cancelKindRename = () => {
    const next = { ...stateRef.current, pendingKindRename: null };
    stateRef.current = next;
    setState(next);
  };

  const finishLeave = async (action: LeaveAction) => {
    switch (action.type) {
      case "close-window":
        api.confirmClose();
        break;
      case "reload-library":
        if (stateRef.current.catalog) {
          await startCatalogScan(stateRef.current.catalog.root);
        }
        break;
      case "open-folder":
        await runLibraryOp.settled();
        commit({ state: resetForLibrary(), notices: [] });
        await startCatalogScan(action.root);
        break;
      case "install-update":
        api.confirmInstall();
        break;
      case "create-library": {
        const root = await makeLibraryFolder(action.input);
        if (!root) return;
        await runLibraryOp.settled();
        // "Discard all" drops only now that there is somewhere to go.
        await discardLayouts();
        commit({ state: resetForLibrary(), notices: [] });
        await startCatalogScan(root);
        break;
      }
    }
  };

  const handleLeaveSaveAll = async (): Promise<LeaveAction | null> => {
    const pending = stateRef.current.pendingLeave;
    if (!pending) return null;
    flushPendingEdits();
    setLeaveBusy(true);
    try {
      const ok = await saveAllUnsaved();
      if (!ok) return null;
      commit({
        state: clearPendingLeave(stateRef.current),
        notices: [],
      });
      await finishLeave(pending);
      return pending;
    } finally {
      setLeaveBusy(false);
    }
  };

  const handleLeaveDiscard = async (): Promise<LeaveAction | null> => {
    const pending = stateRef.current.pendingLeave;
    if (!pending) return null;
    setLeaveBusy(true);
    try {
      // A file that went or broke since the dialog opened is counted before anything goes.
      const counted = withoutFile(stateRef.current).size;
      const root = stateRef.current.catalog?.root;
      if (root) {
        const looked = await inLibrary(async () => {
          for (const path of new Set([...Object.keys(dirtyDrafts(stateRef.current)), ...dirtyLayoutPaths(root)])) {
            await observe(root, path).catch(() => {});
          }
        });
        if (!looked || withoutFile(stateRef.current).size > counted) return null;
      }
      // The new folder is not there yet: nothing is dropped before it is chosen.
      if (pending.type === "create-library") {
        commit({ state: clearPendingLeave(stateRef.current), notices: [] });
        await finishLeave(pending);
        return pending;
      }
      await discardLayouts();
      if (
        pending.type === "close-window" ||
        pending.type === "open-folder" ||
        pending.type === "install-update"
      ) {
        commit({
          state: clearPendingLeave(clearDirtyDrafts(stateRef.current)),
          notices: [],
        });
      } else {
        await runOp((state) => discardDirty(state, api));
        commit({
          state: clearPendingLeave(stateRef.current),
          notices: [],
        });
      }
      await finishLeave(pending);
      return pending;
    } finally {
      setLeaveBusy(false);
    }
  };

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flushPendingEdits();
      if (!anyUnsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    if (isBrowserDev()) return;
    const syncDirty = () => {
      api.setDirty(anyUnsaved() || hasUncommittedEdits());
    };
    syncDirty();
    window.addEventListener(UNCOMMITTED_CHANGE_EVENT, syncDirty);
    return () => window.removeEventListener(UNCOMMITTED_CHANGE_EVENT, syncDirty);
  }, [api, sessionHasUnsaved]);

  useEffect(() => {
    if (isBrowserDev()) return;
    return api.onCloseRequested(() => {
      flushPendingEdits();
      persistCurrentView();
      if (!anyUnsaved()) {
        api.confirmClose();
        return;
      }
      commit(askLeave({ type: "close-window" }));
    });
  }, [api, commit, persistCurrentView]);

  useEffect(() => {
    if (isBrowserDev()) return;
    return api.onInstallRequested(() => {
      flushPendingEdits();
      persistCurrentView();
      if (!anyUnsaved()) {
        api.confirmInstall();
        return;
      }
      commit(askLeave({ type: "install-update" }));
    });
  }, [api, commit, persistCurrentView]);

  const libraryRoot = library?.root ?? null;
  /** The Library whose folder watcher could not start. */
  const unwatchedRef = useRef<string | null>(null);
  const watchLibrary = useCallback(
    async (root: string | null) => {
      try {
        await api.watchLibrary(root);
        unwatchedRef.current = null;
      } catch (err) {
        console.error("Cannot watch library", err);
        if (unwatchedRef.current === root) return;
        unwatchedRef.current = root;
        emit([
          {
            color: "accent",
            title: "Changes outside the app are not noticed",
            message: "The Library folder cannot be watched. It is read again when you come back to the window.",
            autoClose: 10_000,
          },
        ]);
      }
    },
    [api, emit],
  );
  useEffect(() => {
    if (isBrowserDev()) return;
    void watchLibrary(libraryRoot);
  }, [libraryRoot, watchLibrary]);

  /**
   * Reads the Library again once its folder is back (the watcher starts anew).
   * False while it is not there.
   */
  const retryLibrary = async (): Promise<boolean> => {
    const root = stateRef.current.catalog?.root;
    if (!root) return false;
    const was = goneRef.current === root;
    if (!(await libraryThere(root)) || stateRef.current.catalog?.root !== root) return false;
    const watching = await inLibrary(async () => {
      if (was) await api.watchLibrary(null).catch(() => {});
      await watchLibrary(root);
    });
    if (!watching) return false;
    flushPendingEdits();
    await startCatalogScan(root);
    // A layout first read while the folder was away is read now.
    const path = stateRef.current.selectedPath;
    const layout = was && path ? getLayoutDraft(root, path) : undefined;
    if (layout?.readOnly && !isLayoutDirty(layout)) await reloadLayout(root, layout.prayerPath).catch(() => {});
    return true;
  };
  const retryRef = useRef(retryLibrary);
  retryRef.current = retryLibrary;

  // Coming back to the window looks for the folder; without a watcher, it reads it again.
  useEffect(() => {
    if (isBrowserDev()) return;
    const onFocus = () => {
      const root = stateRef.current.catalog?.root;
      if (!root) return;
      const was = goneRef.current === root;
      void libraryThereRef.current(root).then((there) => {
        if (there && (was || unwatchedRef.current === root)) void retryRef.current();
      });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    if (isBrowserDev()) return;
    /** A folder that came, or one with Prayers that went. */
    const counts = async (root: string, folder: string): Promise<boolean> => {
      const catalog = stateRef.current.catalog!;
      if (folder === "/" || catalog.entries.some((e) => e.path.startsWith(folder))) return true;
      const name = folder.slice(0, -1);
      return (catalog.unreadableFolders ?? []).includes(name) || api.exists(root, name).catch(() => false);
    };
    return api.onLibraryChanged(({ root, paths }) => {
      void (async () => {
        if (stateRef.current.catalog?.root !== root) return;
        const was = goneRef.current === root;
        const still = thisLibrary();
        // Its files going with it is no deletion.
        if (!(await libraryThereRef.current(root)) || !still()) return;
        if (was) return void retryRef.current();
        const folders = paths.filter((p) => p.endsWith("/"));
        const again = await inLibrary(async () => {
          let read = paths.some(isLibraryMetaPath);
          for (const folder of folders) read ||= await counts(root, folder);
          return read;
        });
        if (!again) return;
        if (again.value) await startCatalogScan(root);
        const prayerPaths = paths.filter(
          (p) => !p.endsWith("/") && !isLibraryMetaPath(p) && isPrayerFilename(p),
        );
        for (const path of prayerPaths) {
          let read: { value: string | null } | null;
          try {
            read = await inLibrary(async () => ((await api.exists(root, path)) ? api.readText(root, path) : null));
          } catch (err) {
            if (still()) emit([errorNotice(`Could not read “${path}”`, err)]);
            continue;
          }
          if (!still() || !read) return;
          const text = read.value;
          if (stateRef.current.selectedPath === path) {
            // Pending typing first: it makes this a conflict, not a reload.
            flushPendingEdits();
            cancelDraftValidation();
          }
          commit(applyDiskChange(stateRef.current, path, text));
        }
      })();
    });
  }, [api, cancelDraftValidation, commit, startCatalogScan]);

  useEffect(() => {
    if (!library || !selectedPath || visibleVariants.length === 0) return;
    savePrayerView(library.root, selectedPath, visibleVariants);
  }, [library, selectedPath, visibleVariants]);

  const folderBasename = library
    ? (library.root.split(/[/\\]/).filter(Boolean).pop() ?? null)
    : null;

  const listEntries = useMemo(() => sidebarEntries(state), [state.catalog, state.drafts]);
  const unusedStyleKeys = useMemo(() => unusedLibraryStyles(state), [state.catalog, state.drafts]);
  const migrationStatus = useMemo(() => libraryMigrationStatus(state), [state.catalog, state.migrationDismissed]);

  return {
    library,
    /** The open Library's folder is not there now; `retryLibrary` looks again. */
    libraryGone: library !== null && goneRoot === library.root,
    retryLibrary,
    selectedPath,
    editPrayersAt,
    stepPrayerAt,
    showPages,
    savePrayersAt,
    restoreUnsaved,
    /** Whether the file holds `prayer` already. */
    holdsPrayer: (disk: string | null, prayer: Prayer) => holdsPrayer(stateRef.current, disk, prayer),
    prayerIn: (disk: string | null) => prayerIn(stateRef.current, disk),
    /** The open draft of the prayer at `path`, selected or not. */
    draftAt: (path: string) => stateRef.current.drafts[path],
    draft,
    draftErrors,
    draftWarnings,
    unsaved,
    unsavedWithoutFile,
    visibleVariants,
    setVisibleVariants,
    activeVariant,
    busy,
    dirty,
    unsavedCount,
    hasUnsaved: sessionHasUnsaved,
    resolvedStyles,
    libraryKinds,
    folderBasename,
    folderLabel: folderBasename,
    sidebarEntries: listEntries,
    recentLibraries,
    removeRecentLibrary: forgetRecent,
    createDraft: state.createDraft,
    createVariant: state.createVariant,
    createBusy,
    pendingDelete: state.pendingDelete,
    deleteForGood: state.deleteForGood,
    /** Deleting puts the file in the system's Trash. */
    trashes: api.trashText !== undefined,
    setPendingDelete,
    deleteBusy,
    pendingLeave: state.pendingLeave,
    setPendingLeave: (action: LeaveAction | null) => {
      const next = { ...stateRef.current, pendingLeave: action };
      stateRef.current = next;
      setState(next);
    },
    leaveBusy,
    openFolder,
    openRecentLibrary,
    /** Taken before an await, asked after it: is the Library still that one. */
    thisLibrary,
    createLibrary,
    requestReloadLibrary,
    saveLibraryManifest,
    patchLibraryManifest,
    openEntry,
    updateDraft,
    undo,
    redo,
    canUndo: (selected?.history?.past.length ?? 0) > 0,
    canRedo: (selected?.history?.future.length ?? 0) > 0,
    diskConflict: selected?.diskConflict ?? null,
    layoutConflict: !!state.selectedPath && layoutInConflict(state.selectedPath),
    /** The open Prayer's layout file, when the app cannot read it. */
    layoutUnreadable: openLayout?.unreadable ?? null,
    /** Its layout has unsaved changes. */
    layoutUnsaved: layoutUnsavedNow,
    /** What the text's file holds, while the text waits for a choice. */
    textFile,
    /** The parts "Save my version" writes, joined by "+"; empty: not offered. */
    choiceWrite: choices.write.join("+"),
    /** The parts "Use the file" gives up, joined by "+"; empty: not offered. */
    choiceTake: choices.take.join("+"),
    choiceForGood: choices.forGood,
    /** And the file changed under them, whatever the text's file did: the user chooses. */
    layoutToChoose: !!openLayout?.conflict && isLayoutDirty(openLayout),
    /** The conflict came with a restore: the file is newer than the restored changes. */
    restoredNewer: selected?.diskConflict
      ? selected.restored?.newer === true
      : !!state.selectedPath && layoutInConflict(state.selectedPath) && !!getLayoutDraft(state.catalog!.root, state.selectedPath)?.restored,
    saveMyVersion,
    reloadFromDisk,
    saveAll: saveAllUnsaved,
    setActiveVariant,
    setCreateDraft: (prayer: Prayer | null) => {
      const next = { ...stateRef.current, createDraft: prayer };
      stateRef.current = next;
      setState(next);
    },
    setCreateVariant: (variant: ActiveVariant | null) => {
      const next = { ...stateRef.current, createVariant: variant };
      stateRef.current = next;
      setState(next);
    },
    saveDraft,
    beginCreatePrayer: beginCreate,
    cancelCreatePrayer: cancelCreate,
    commitCreatePrayer: commitCreate,
    createPrayer,
    deleteEntry,
    exportEntry: exportEntryFn,
    exportPrayerFile: exportPrayerFileFn,
    importPrayerFile: importPrayerFileFn,
    importPrayerContent,
    patchKindStyle,
    handleLeaveSaveAll,
    /** Resolves once every library file change is written. */
    librarySettled: () => runLibraryOp.settled(),
    handleLeaveDiscard,
    pendingKindRename: state.pendingKindRename,
    unfinishedKindRename: state.unfinishedKindRename,
    kindRenameBusy,
    requestKindRename: requestKindRenameFn,
    confirmKindRename,
    cancelKindRename,
    addKind,
    deleteKind,
    setKindSpeaker,
    applyTemplate,
    templates: library?.templates ?? [],
    templateErrors: library?.templateErrors ?? [],
    createTemplate,
    updateTemplate,
    deleteTemplate,
    createTemplateId: state.createTemplateId,
    setCreateTemplate,
    unusedStyleKeys,
    removeLibraryStyle,
    migrationStatus,
    migrateLibrary,
    dismissMigration,
  };
}
