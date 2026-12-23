import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  discoverKinds,
  isPrayerFilename,
  renameKind,
  resolveStyles,
  type KindDef,
  type KindStyle,
  type LibraryManifest,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import { getToolkitApi, isBrowserDev } from "./api";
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
  unusedLibraryStyles,
  updateKindTemplate,
  applyCatalogChunk,
  beginCreatePrayer,
  cancelCreatePrayer,
  clearDirtyDrafts,
  clearPendingLeave,
  clearSelection,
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
  emptySessionState,
  errorNotice,
  exportEntry,
  exportPrayerFile,
  importPrayerFile,
  isLibraryMetaPath,
  hasUnsaved,
  keepLocalVersion,
  evictPreviousClean,
  createLibraryOpQueue,
  mergeOpResult,
  patchLibraryKindStyle,
  putPrayerFromText,
  redoDraft,
  requestKindRename,
  resetForLibrary,
  saveAllDirty,
  saveLibraryManifest as saveLibraryManifestOp,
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
  type SessionNotice,
  type LibraryOpRunner,
  type SessionOpResult,
  type TemplateEdit,
} from "./session";
import type { ActiveVariant } from "./variant";
import {
  loadRecentLibraries,
  pushRecentLibrary,
  removeRecentLibrary,
  type RecentLibrary,
} from "./recentLibraries";
import { savePrayerView } from "./viewPrefs";
import { discardLayouts, hasDirtyLayouts, saveAllLayouts, saveLayout } from "./layoutDrafts";
import {
  flushPendingEdits,
  hasUncommittedEdits,
  UNCOMMITTED_CHANGE_EVENT,
} from "./appCommands";

export function usePrayerSession(opts?: {
  onNotice?: (n: SessionNotice) => void;
}) {
  const api = getToolkitApi();
  const onNotice = opts?.onNotice;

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
  /** Unsaved Prayers or print layouts. */
  const anyUnsaved = () => hasUnsaved(stateRef.current) || hasDirtyLayouts();
  /** Asks before leaving (unlike `requestLeave`, also for unsaved layouts). */
  const askLeave = (action: LeaveAction) => ({
    state: { ...stateRef.current, pendingLeave: action },
    notices: [],
  });
  const validateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanGenRef = useRef(0);

  const emit = useCallback(
    (notices: SessionNotice[]) => {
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
      const result = await op(start);
      commit(result, start);
      return result;
    },
    [commit],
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
  });
  const runLibraryOp = runLibraryOpRef.current;

  const cancelDraftValidation = useCallback(() => {
    if (validateTimerRef.current !== null) {
      clearTimeout(validateTimerRef.current);
      validateTimerRef.current = null;
    }
  }, []);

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
        let first = true;
        for await (const catalog of scanLibraryCatalog(root, api)) {
          if (scanGenRef.current !== gen) return;
          let notices: SessionNotice[] = [];
          setState((current) => {
            const result = applyCatalogChunk(current, catalog, {
              replace: first,
            });
            notices = result.notices;
            stateRef.current = result.state;
            return result.state;
          });
          first = false;
          setAwaitingCatalog(false);
          emit(notices);
        }
        if (scanGenRef.current !== gen) return;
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
  const unsaved = dirtyDrafts(state);
  const unsavedCount = Object.keys(unsaved).length;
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
      forgetRecent(path);
      emit([errorNotice("Could not open library", err)]);
      return false;
    }
  };

  const createLibrary = async (input: {
    name: string;
    manifest: LibraryManifest;
  }): Promise<boolean> => {
    if (isBrowserDev()) {
      emit([DESKTOP_REQUIRED_NOTICE]);
      return false;
    }
    try {
      const root = await api.createLibraryFolder({
        name: input.name,
        manifestJson: `${JSON.stringify(input.manifest, null, 2)}\n`,
      });
      if (!root) return false;
      emit([
        {
          color: "dark",
          title: "Library created",
          message: "manifest.json written",
        },
      ]);
      return await activateLibraryRoot(root);
    } catch (err) {
      emit([errorNotice("Could not create library", err)]);
      return false;
    }
  };

  const requestReloadLibrary = () => {
    const catalog = stateRef.current.catalog;
    if (!catalog) return;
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

  const openEntry = async (
    entry: LibraryEntry,
    opts?: { openSettings?: boolean; openStyles?: boolean },
  ): Promise<{ openSettings?: boolean; openStyles?: boolean } | null> => {
    if (!stateRef.current.catalog) return null;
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
      const raw = await api.readText(stateRef.current.catalog.root, entry.path);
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
      emit([errorNotice("Could not open prayer", err)]);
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
   */
  const editPrayersAt = async (
    changes: Array<{ path: string; edit: (prayer: Prayer) => Prayer }>,
  ): Promise<string[]> => {
    const root = stateRef.current.catalog?.root;
    if (!root) return [];
    const texts = new Map<string, string>();
    for (const { path } of changes) {
      if (!stateRef.current.drafts[path]) texts.set(path, await api.readText(root, path));
    }
    let next = stateRef.current;
    const changed: string[] = [];
    for (const { path, edit } of changes) {
      const text = texts.get(path);
      if (!next.drafts[path] && text !== undefined) {
        next = putPrayerFromText(next, path, text, { select: false }).state;
      }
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

  const stepHistory = (step: typeof undoDraft): boolean => {
    const next = step(stateRef.current);
    if (next === stateRef.current) return false;
    stateRef.current = next;
    setState(next);
    if (next.selectedPath) scheduleDraftValidation(next.selectedPath);
    return true;
  };

  const undo = () => stepHistory(undoDraft);
  const redo = () => stepHistory(redoDraft);

  const keepLocal = (path: string) => {
    const next = keepLocalVersion(stateRef.current, path);
    stateRef.current = next;
    setState(next);
  };

  const reloadFromDisk = async (path: string) => {
    const catalog = stateRef.current.catalog;
    if (!catalog) return;
    let text: string | null = null;
    try {
      if (await api.exists(catalog.root, path)) {
        text = await api.readText(catalog.root, path);
      }
    } catch (err) {
      emit([errorNotice("Could not reload prayer", err)]);
      return;
    }
    if (stateRef.current.selectedPath === path) cancelDraftValidation();
    const next = takeDiskVersion(stateRef.current, path, text);
    stateRef.current = next;
    setState(next);
  };

  const setVisibleVariants = (cols: ActiveVariant[]) => {
    const next = setDraftVisibleVariants(stateRef.current, cols);
    stateRef.current = next;
    setState(next);
  };

  const setActiveVariant = (v: ActiveVariant) => {
    const next = setActiveVariantOp(stateRef.current, v);
    stateRef.current = next;
    setState(next);
  };

  const saveDraft = async () => {
    // The layout first: saving a renamed Prayer moves its layout file along.
    const root = stateRef.current.catalog?.root;
    const path = stateRef.current.selectedPath;
    if (root && path) {
      try {
        await saveLayout(root, path);
      } catch (err) {
        onNotice?.({ color: "accent", title: "Not saved", message: `The print layout was not saved. ${err instanceof Error ? err.message : String(err)}` });
        return;
      }
    }
    if (!selectedDraft(stateRef.current)?.dirty) return;
    cancelDraftValidation();
    setOpBusy(true);
    try {
      await runOp((state) => saveSelected(state, api));
    } finally {
      setOpBusy(false);
    }
  };

  const saveAllUnsaved = async (): Promise<boolean> => {
    cancelDraftValidation();
    persistCurrentView();
    setOpBusy(true);
    try {
      try {
        await saveAllLayouts();
      } catch (err) {
        onNotice?.({ color: "accent", title: "Not saved", message: `A print layout was not saved. ${err instanceof Error ? err.message : String(err)}` });
        return false;
      }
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

  const commitCreate = async () => {
    persistCurrentView();
    setCreateBusy(true);
    try {
      await runOp((state) => commitCreatePrayer(state, api));
    } finally {
      setCreateBusy(false);
    }
  };

  /** Save a finished prayer (e.g. an Import draft) as a new library file. */
  const createPrayer = async (
    prayer: Prayer,
    variant: ActiveVariant,
  ): Promise<boolean> => {
    persistCurrentView();
    setCreateBusy(true);
    try {
      const start = stateRef.current;
      const result = await runOp((state) =>
        createPrayerFile(state, api, prayer, variant),
      );
      return result.state !== start;
    } finally {
      setCreateBusy(false);
    }
  };

  const deleteEntry = async (entry: LibraryEntry) => {
    setDeleteBusy(true);
    try {
      if (stateRef.current.selectedPath === entry.path) {
        cancelDraftValidation();
      }
      await runOp((state) => deletePrayer(state, api, entry));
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

  const requestKindRenameFn = async (from: string, to: string) => {
    cancelDraftValidation();
    persistCurrentView();
    setKindRenameBusy(true);
    try {
      await runLibraryOp((state) => requestKindRename(state, api, from, to), {
        // Applied right away (no confirm) when it rewrote anything.
        rebaseDraft: () => renameRebase(from, to.trim()),
      });
    } finally {
      setKindRenameBusy(false);
    }
  };

  const confirmKindRename = async () => {
    if (!stateRef.current.pendingKindRename) return;
    setKindRenameBusy(true);
    try {
      cancelDraftValidation();
      persistCurrentView();
      await runLibraryOp(
        (state) =>
          state.pendingKindRename
            ? applyKindRename(state, api, state.pendingKindRename)
            : Promise.resolve({ state, notices: [] }),
        {
          rebaseDraft: (start) =>
            start.pendingKindRename
              ? renameRebase(start.pendingKindRename.from, start.pendingKindRename.to)
              : undefined,
        },
      );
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

  const setKindSpeaker = (kind: string, allowed: boolean) => {
    flushPendingEdits();
    runDraftOp(setPrayerKindSpeaker(stateRef.current, kind, allowed));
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
        commit({ state: resetForLibrary(), notices: [] });
        await startCatalogScan(action.root);
        break;
      case "install-update":
        api.confirmInstall();
        break;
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
      discardLayouts();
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
  useEffect(() => {
    if (isBrowserDev()) return;
    void api.watchLibrary(libraryRoot).catch((err: unknown) => {
      console.error("Cannot watch library", err);
    });
  }, [api, libraryRoot]);

  useEffect(() => {
    if (isBrowserDev()) return;
    return api.onLibraryChanged(({ root, paths }) => {
      void (async () => {
        if (stateRef.current.catalog?.root !== root) return;
        if (paths.some(isLibraryMetaPath)) {
          await startCatalogScan(root);
        }
        const prayerPaths = paths.filter(
          (p) => !isLibraryMetaPath(p) && isPrayerFilename(p),
        );
        for (const path of prayerPaths) {
          let text: string | null = null;
          try {
            if (await api.exists(root, path)) text = await api.readText(root, path);
          } catch {
            continue;
          }
          if (stateRef.current.catalog?.root !== root) return;
          if (stateRef.current.selectedPath === path) cancelDraftValidation();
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

  const listEntries = useMemo(() => sidebarEntries(state), [state]);
  const unusedStyleKeys = useMemo(() => unusedLibraryStyles(state), [state]);
  const migrationStatus = useMemo(() => libraryMigrationStatus(state), [state]);

  return {
    library,
    selectedPath,
    editPrayersAt,
    draft,
    draftErrors,
    draftWarnings,
    unsaved,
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
    setPendingDelete: (entry: LibraryEntry | null) => {
      const next = { ...stateRef.current, pendingDelete: entry };
      stateRef.current = next;
      setState(next);
    },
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
    createLibrary,
    requestReloadLibrary,
    saveLibraryManifest,
    openEntry,
    updateDraft,
    undo,
    redo,
    canUndo: (selected?.history?.past.length ?? 0) > 0,
    canRedo: (selected?.history?.future.length ?? 0) > 0,
    diskConflict: selected?.diskConflict ?? null,
    keepLocal,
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
    patchKindStyle,
    handleLeaveSaveAll,
    handleLeaveDiscard,
    clearEditor: () => {
      cancelDraftValidation();
      const next = clearSelection(stateRef.current);
      stateRef.current = next;
      setState(next);
    },
    pendingKindRename: state.pendingKindRename,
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
