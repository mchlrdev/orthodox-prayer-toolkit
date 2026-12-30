/**
 * Import in the running app: the shared hooks (draft, first draft, chat,
 * Library memory) in a hook store, which dialogs are up, and everything that
 * could throw an open draft away (App.tsx's import half).
 */
import { computed, effect, signal, untracked, type Accessor } from "nsh";
import {
  addMemoryHint,
  applyImportOps,
  dismissMemorySuggestion,
  importDraftToPrayer,
  importSaveOps,
  type ImportOrigin,
  learnCorrections,
  type DraftPrayerMeta,
  type DraftVariant,
  type ImportDraft,
  type ImportOp,
  type MemorySuggestion,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import { useImportDraft, type StartImportInput, type AddColumnInput } from "@orthodox-prayer-toolkit/import/importDraft/useImportDraft";
import { useFirstDraft } from "@orthodox-prayer-toolkit/import/builtInModel/useFirstDraft";
import { useLibraryMemory } from "@orthodox-prayer-toolkit/import/builtInModel/useLibraryMemory";
import { useChat } from "@orthodox-prayer-toolkit/import/builtInModel/useChat";
import type { ChatHost, ChatOverrides } from "@orthodox-prayer-toolkit/import/builtInModel/chatHost";
import {
  applyImportStep,
  editLibraryPrayers,
  type PrayerEditRequest,
} from "@orthodox-prayer-toolkit/import/builtInModel/chatTools";
import { editChatPrayers } from "@orthodox-prayer-toolkit/import/builtInModel/chatUndo";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import type { LibraryEntry } from "@orthodox-prayer-toolkit/editor/library";
import { createHookStore, type HookStore } from "../platform/react";
import { useFindReplace } from "@orthodox-prayer-toolkit/editor/findReplace/useFindReplace";
import { commitOps } from "@orthodox-prayer-toolkit/import/importDraft/editorOps";
import { getTranslation, translationEditorContent } from "@orthodox-prayer-toolkit/editor/prayerEdit";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { libraryPrayer } from "@orthodox-prayer-toolkit/editor/session/libraryPrayer";
import { api } from "../platform/api";
import { liveSession, session, type Find, type Finder } from "../app/store";
import { overlayMode, sidebars } from "../app/ui";
import { chatBlocks, shownVariant } from "./ui";
import { toast } from "../ui/Feedback";
import { painted, removePictures } from "../platform/readers";
import { peekAll } from "../recovery/waiting";

type ImportStores = {
  draft: ReturnType<typeof useImportDraft>;
  memory: ReturnType<typeof useLibraryMemory>;
  firstDraft: ReturnType<typeof useFirstDraft>;
  chat: ReturnType<typeof useChat>;
};

let store: HookStore<ImportStores> | null = null;
let findStore: HookStore<Find>;
/** The Library the open draft was begun in. */
let draftRoot: string | undefined;
export const importRoot = (): string | undefined => draftRoot;

/** Find and replace in the draft's preview: the language shown, per draft. */
export const draftFinder: Finder = {
  now: () => findStore.now(),
  live: () => findStore.value(),
  pick: (read) => computed(() => read(findStore.value())),
};

const NO_PRAYER: Prayer = { id: "", type: "", variants: [], structure: [] };
const NO_COLUMNS: ActiveVariant[] = [];
const columns = new Map<string, ActiveVariant[]>();
/** One array per language: find searches again only when it changes. */
function columnOf(lang: string, variant: string): ActiveVariant[] {
  const key = `${lang}\n${variant}`;
  let found = columns.get(key);
  if (!found) columns.set(key, (found = [{ lang, variant }]));
  return found;
}

/**
 * What find and replace made of the preview's Prayer, as Import operations on
 * the Blocks it changed: one Undo step, also for "Replace all".
 */
function replaceInDraft(next: Prayer): void {
  const { draft: session } = imports();
  const draft = session.currentDraft();
  const col = findStore.now().matches[0]?.col;
  if (!draft || !col) return;
  const before = new Map(session.prayer?.structure.map((b) => [b.id, b]));
  const ops = next.structure.flatMap((block) =>
    before.get(block.id) === block
      ? []
      : commitOps(draft, block.id, col, translationEditorContent(block.kind, getTranslation(next, block.id, col))),
  );
  session.apply(ops);
}

const memoryProblem = (title: string, message: string) => toast({ color: "accent", title, message, autoClose: 10_000 });

/** The Block of the preview with text that is typed and not yet committed. */
function typingIn(): string | null {
  const cell = peekAll().find((w) => w.of === "cell" && w.document.startsWith("import\n"));
  return cell?.of === "cell" ? cell.blockId : null;
}

/** Call once, with the other stores. */
export function startImportStore(): void {
  store = createHookStore(() => {
    const draft = useImportDraft();
    const memory = useLibraryMemory(session().library?.root ?? null, memoryProblem);
    const firstDraft = useFirstDraft(draft, memory.current, typingIn);
    const chat = useChat((overrides) => chatHost(overrides), draft, session().library?.root ?? null);
    return { draft, memory, firstDraft, chat };
  });
  findStore = createHookStore(() => {
    const { draft, prayer, session: number } = store!.now().draft;
    const shown = draft?.variants.find((v) => v.key === untracked(shownVariant)) ?? draft?.variants[0];
    return useFindReplace({
      prayer: prayer ?? NO_PRAYER,
      prayerPath: `import\n${number}`,
      visibleVariants: shown ? columnOf(shown.lang, shown.variant) : NO_COLUMNS,
      onChange: replaceInDraft,
      scrollRootRef: { current: null },
    });
  });
  effect(() => {
    store!.value();
    shownVariant();
    untracked(() => findStore.invalidate());
  });
  let begun = -1;
  effect(() => {
    const { draft, session: number } = store!.value().draft;
    untracked(() => {
      if (!draft) begun = -1;
      else if (begun !== number) {
        begun = number;
        draftRoot = session().library?.root;
      }
    });
  });
  // Nothing writes into the draft behind the Save dialog, or while it is written.
  // Closed without saving, the model goes on.
  effect(() => {
    const open = saveOpen() || saving();
    untracked(() => {
      if (!open) return store!.now().firstDraft.unpause();
      store!.now().firstDraft.pause();
      store!.now().chat.stop();
    });
  });
  // The chat's chip belongs to what it was taken from: ids repeat elsewhere.
  const where = computed(() => {
    const { draft, session: number } = store!.value().draft;
    return draft ? `import:${number}` : (liveSession().selectedPath ?? "");
  });
  effect(() => {
    where();
    untracked(() => chatBlocks.set([]));
  });
  // The Library (and so its memory) may be another after a session change.
  let first = true;
  effect(() => {
    liveSession();
    if (first) first = false;
    else store!.invalidate();
  });
}

/** For event handlers: as it is now. */
export const imports = (): ImportStores => store!.now();
/** For bindings: follows every change. */
export const liveImports = (): ImportStores => store!.value();

export function pickImport<T>(read: (s: ImportStores) => T): Accessor<T> {
  return computed(() => read(store!.value()));
}

export const importing = (): boolean => store !== null && imports().draft.draft !== null;
/** For bindings: an Import draft is open. */
export const hasDraft = (): boolean => store !== null && liveImports().draft.draft !== null;

// --- Dialogs ------------------------------------------------------------

export const importOpen = signal(false);
export const addLanguageOpen = signal(false);
export const saveOpen = signal(false);
/** A file dropped on the window: the Import dialog opens with it. */
export const droppedFile = signal<string | null>(null);

/** What waits for "discard the open Import draft?". */
export type Leaving =
  | { to: "entry"; entry: LibraryEntry }
  | { to: "new-import" }
  | { to: "new-prayer" }
  /** Another Library: `go` switches. */
  | { to: "library"; go: () => void }
  /** Quitting or restarting: `go` does it, `stay` calls it off. */
  | { to: "quit"; go: () => void; stay: () => void };

export const leaving = signal<Leaving | null>(null);

/** Ask instead of what waits: a quit that waited for its answer is called off. */
function askLeaving(next: Leaving): void {
  const before = untracked(leaving);
  leaving.set(next);
  if (before?.to === "quit") before.stay();
}

/** "Change language…" or "Remove …" of one Variant of the draft. */
export const editLanguage = signal<{ key: string; what: "change" | "remove" } | null>(null);

/** "More speakers…" or "More kinds…" from a Block of the preview. */
export const moreFrom = signal<{ pane: "speakers" | "kinds"; blockId: string; group: boolean } | null>(null);

export const importDialogOpen = (): boolean =>
  importOpen() || addLanguageOpen() || saveOpen() || leaving() !== null || moreFrom() !== null || editLanguage() !== null;

/** "Import…" in the menus. */
export function openImport(file: string | null = null): void {
  if (!session().library) return;
  moreFrom.set(null);
  droppedFile.set(file);
  if (importing()) askLeaving({ to: "new-import" });
  else importOpen.set(true);
}

/** "New prayer": with a draft open it would be made unseen behind it, so it asks first. */
export function newPrayer(): void {
  moreFrom.set(null);
  if (importing()) askLeaving({ to: "new-prayer" });
  else void session().beginCreatePrayer();
}

/** A Prayer chosen in the sidebar while a draft is open asks first. */
export function selectEntry(entry: LibraryEntry, select: (entry: LibraryEntry) => void): void {
  if (importing()) askLeaving({ to: "entry", entry });
  else select(entry);
}

/** A draft belongs to the Library it was begun in: switching asks first. */
export function guardLibrary(go: () => void): void {
  moreFrom.set(null);
  editLanguage.set(null);
  saveOpen.set(false);
  addLanguageOpen.set(false);
  if (importing()) askLeaving({ to: "library", go });
  else go();
}

/** Set by the dialog: a recognition has no draft yet, and takes up to an hour. */
export const scanRunning = signal(false);

/** Before the app goes away: asks when a draft is open or a scan is being recognised. */
export function guardImport(go: () => void, stay: () => void = () => {}): void {
  if (importing() || untracked(scanRunning)) askLeaving({ to: "quit", go, stay });
  else go();
}

export function discardImport(): void {
  moreFrom.set(null);
  editLanguage.set(null);
  saveOpen.set(false);
  addLanguageOpen.set(false);
  imports().draft.discard();
  dropPictures();
}

export function leaveImport(): void {
  const next = untracked(leaving);
  leaving.set(null);
  if (!next) return;
  // A quit keeps the draft until the app is really gone: the next question can still call it off.
  if (next.to === "quit") return next.go();
  discardImport();
  if (next.to === "library") next.go();
  else if (next.to === "entry") {
    flushPendingEdits();
    void session().openEntry(next.entry);
    if (overlayMode()) sidebars.update((s) => ({ ...s, libraryCollapsed: true }));
  } else if (next.to === "new-prayer") void session().beginCreatePrayer();
  else importOpen.set(true);
}

export function stayWithImport(): void {
  const next = untracked(leaving);
  leaving.set(null);
  droppedFile.set(null);
  if (next?.to === "quit") next.stay();
}

// --- Page pictures of the open draft ----------------------------------------

/** Folders with this draft's page pictures, removed with it. */
const folders = new Set<string>();
export const keepPictures = (folder: string): void => void folders.add(folder);

/** The page pictures are temporary files: gone with the draft, and with the app. */
export function dropPictures(): void {
  for (const folder of folders) removePictures(folder);
  folders.clear();
}

/** The file behind a Source that has pages: a PDF, or a scan's picture and its size. */
export type SourceFile = { path: string; size?: { width: number; height: number } };

export const sourceFiles = signal<Record<string, SourceFile>>({});

// --- Save ---------------------------------------------------------------

/** After the draft is saved: corrections that still hold become Library memory. */
function learnFromImport(): void {
  const { draft, memory } = imports();
  const current = draft.currentDraft();
  const corrections = draft.corrections();
  if (!current || corrections.length === 0) return;
  memory.update((m) => learnCorrections(m, current, corrections, new Date().toISOString()));
}

/** Attach a file only after the draft accepts its Source. The caller can
 * close the dialog at once or wait for the model status before replying. */
export function attachSource(input: StartImportInput | AddColumnInput, add: boolean, file: SourceFile | null, by?: ImportOrigin) {
  const { draft, firstDraft } = imports();
  if ("column" in input) {
    if (!draft.addColumn(input, by)) return null;
  } else {
    if (add) {
      if (!draft.addLanguage(input, by)) return null;
    } else {
      draft.start(input);
      if (overlayMode()) sidebars.update((s) => ({ ...s, libraryCollapsed: true }));
    }
    const files = add ? untracked(sourceFiles) : {};
    sourceFiles.set(file ? { ...files, [input.source.id]: file } : files);
  }
  return firstDraft.startIfAvailable(add ? { only: ["pair"] } : undefined);
}

export type VariantFields = Pick<DraftVariant, "title" | "license" | "source">;
export type ImportSaveInput = {
  meta: Partial<DraftPrayerMeta>;
  /** Per Variant key: each language keeps its own title, licence and source. */
  variants: Record<string, VariantFields>;
};

export const saving = signal(false);

/** `onProblem` hears why the Prayer was not written; the draft stays. */
export async function saveImport({ meta, variants }: ImportSaveInput, onProblem: (message: string) => void): Promise<void> {
  const problem = await saveDraft(importSaveOps(meta, variants), onProblem);
  if (problem) onProblem(problem);
}

/**
 * Writes the draft as a new Prayer with these last changes (of id, titles,
 * licences …). Null when saved, else why not: "" when the app has said so.
 */
export async function saveDraft(ops: ImportOp[], onProblem?: (message: string) => void): Promise<string | null> {
  if (!imports().draft.currentDraft()) return "No import is open";
  if (saving()) return "The import is being saved already";
  // Switching asks first; should the Library change anyway, nothing goes into the other one.
  if (session().library?.root !== draftRoot) {
    return `This import was started in ${draftRoot}. Open that Library to save it.`;
  }
  // Checking and writing a long text holds this thread: the spinner first.
  saving.set(true);
  try {
    await painted();
    // The draft as it stands now: what came while the spinner showed is saved too.
    const current = imports().draft.currentDraft();
    return current ? await write(current, ops, onProblem) : "No import is open";
  } finally {
    saving.set(false);
  }
}

async function write(current: ImportDraft, ops: ImportOp[], onProblem?: (message: string) => void): Promise<string | null> {
  const result = applyImportOps(current, ops);
  if (!result.ok) return result.error;
  // Keep what was typed in the dialog even when saving is refused.
  imports().draft.apply(ops);
  const { lang, variant } = result.draft.variants[0]!;
  // Never overwrites: the same path as a new Prayer.
  const saved = await session().createPrayer(importDraftToPrayer(result.draft), { lang, variant }, onProblem);
  if (!saved) return "";
  learnFromImport();
  saveOpen.set(false);
  discardImport();
  return null;
}

// --- Memory hints -------------------------------------------------------

/** False when the memory did not take it (a damaged file). */
export function keepHint(hint: MemorySuggestion): boolean {
  return imports().memory.update((m) =>
    addMemoryHint(m, { text: hint.text, from: "suggestion", key: hint.key, origin: hint.origin }, new Date().toISOString()),
  );
}

export function dismissSuggestion(key: string): void {
  imports().memory.update((m) => dismissMemorySuggestion(m, key));
}

// --- The chat's view of the app -----------------------------------------

/** Confirmations from the chat show as cards in it. */
function chatHost(overrides: ChatOverrides): ChatHost {
  /** Made when the instruction is sent: its changes are for this Library only. */
  const root = session().library?.root ?? null;
  /** The Prayer open then; the one open later is not the instruction's. */
  const open = !imports().draft.draft && session().draft ? { prayer: session().draft!, path: session().selectedPath } : null;
  const host = {
    importDraft: (): ImportDraft | null => imports().draft.currentDraft(),
    applyImportOps: overrides.applyImportOps,
    readPrayer: async (ref: string): Promise<Prayer | null> => {
      const s = session();
      // Paths repeat across Libraries.
      if (s.library?.root !== root) return null;
      const entry = s.library?.entries.find((e) => e.path === ref) ?? s.library?.entries.find((e) => e.id === ref);
      if (!s.library || !entry) return null;
      const read = await libraryPrayer(api, s.library.root, entry.path, s.draftAt(entry.path), s.library.libraryStylesRaw);
      return "prayer" in read ? read.prayer : null;
    },
    selectedPrayer: (): Prayer | null => open?.prayer ?? null,
    selectedPath: (): string | null => open?.path ?? null,
    confirm: overrides.confirm,
    editPrayers: (list: Array<{ prayer: string; apply: (prayer: Prayer) => Prayer }>) => editChatPrayers(session, root, list, overrides.changed),
  };
  return {
    library: () => {
      const library = session().library;
      return library ? { entries: library.entries.map(({ id, path }) => ({ id, path })) } : null;
    },
    readPrayer: host.readPrayer,
    importDraft: host.importDraft,
    selectedPrayer: host.selectedPrayer,
    selectedPath: host.selectedPath,
    tool: async (name, args) => {
      try {
        if (name === "import.apply") {
          applyImportStep(host, (args as { ops: ImportOp[] }).ops);
          return { ok: true, result: null };
        }
        return { ok: true, result: await editLibraryPrayers(host, (args as { edits: PrayerEditRequest[] }).edits) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
