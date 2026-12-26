/** The tools' view of the running app: the same session commands the UI uses. */
import { appInfo, untracked } from "nsh";
import { basename } from "path";
import { AgentFiles } from "agent-server";
import { ToolError, type AgentHost, type LoadedPrayer, type PrayerSummary } from "../../../../packages/agent/src";
import { nextIsLayout, undoesOutside } from "@orthodox-prayer-toolkit/editor/session/history";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import type { CatalogEntry } from "@orthodox-prayer-toolkit/editor/catalog";
import { libraryPrayer } from "@orthodox-prayer-toolkit/editor/session/libraryPrayer";
import { unreadFolders } from "@orthodox-prayer-toolkit/editor/catalog/incomplete";
import { parseVariantKey } from "@orthodox-prayer-toolkit/editor/variant";
import { dirtyLayoutPaths } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { dialogOpen } from "../app/commands";
import { bringForward, windowOpen } from "../app/lifecycle";
import { session } from "../app/store";
import { closeOverlays, editorApi } from "../app/ui";
import { agentApplyImport, agentImportSource, agentSaveImport } from "../import/agentImport";
import { importing, imports } from "../import/store";
import { api } from "../platform/api";
import { toast } from "../ui/Feedback";
import { askUser, withdrawQuestion } from "./question";
import { unfinishedNote } from "@orthodox-prayer-toolkit/import/builtInModel/useFirstDraft";

/** The id an agent knows a file by: its `id`, else its name. */
const idOf = (entry: CatalogEntry): string => entry.id ?? basename(entry.path).replace(/\.json$/, "");

const entriesOf = (id: string): CatalogEntry[] => session().sidebarEntries.filter((e) => idOf(e) === id);
/** An unsaved print layout is an unsaved change of its Prayer. */
const layoutUnsaved = (path: string): boolean => dirtyLayoutPaths(session().library?.root ?? null).includes(path);

/** Reads take the first; writes are refused for an id two files share (`files`). */
const entryOf = (id: string): CatalogEntry | undefined => entriesOf(id)[0];

function pathOf(id: string): string {
  const entry = entryOf(id);
  if (!entry) throw new ToolError(`No Prayer "${id}" in the Library`);
  return entry.path;
}

function summarize(entry: CatalogEntry): PrayerSummary {
  const draft = session().draftAt(entry.path);
  const prayer = draft?.prayer;
  return {
    id: idOf(entry),
    title: entry.title ?? "",
    variants: (prayer?.variants ?? entry.variants).map(({ lang, variant }) => ({ lang, variant })),
    kinds: prayer ? [...new Set(prayer.structure.map((b) => b.kind))] : entry.kinds,
    unsaved: draft?.dirty === true || layoutUnsaved(entry.path),
    valid: entry.valid,
    ...(entry.valid ? {} : { problem: entry.errors[0]?.message ?? "Invalid file" }),
  };
}

/** The text surface, while its window is there. */
const surface = () => (untracked(() => windowOpen()) ? untracked(() => editorApi()) : null);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The files an agent opened, until the user agrees to a change of them. Of the
 * app, not of one host: turning Agent access off and on must not forget it.
 */
const openedByAgent = new Set<string>();

export function createHost(): AgentHost {
  return {
    appVersion: appInfo().version ?? "0",

    library() {
      const s = session();
      const library = s.library;
      if (!library) return null;
      const { manifest } = library;
      return {
        key: library.root,
        name: s.folderBasename ?? "Library",
        ...(manifest?.description ? { description: manifest.description } : {}),
        ...(manifest?.defaultVariant ? { defaultVariant: manifest.defaultVariant } : {}),
        ...(manifest?.stylePrefixStem ? { stylePrefixStem: manifest.stylePrefixStem } : {}),
        problems: [
          ...library.collisions.map((c) => `Duplicate prayer id "${c.id}" (${c.paths.length} files)`),
          ...library.styleErrors.map((e) => `styles.json ${e.path}: ${e.message}`),
          ...library.templateErrors.map((e) => `templates.json ${e.path}: ${e.message}`),
          ...(library.scanComplete ? [] : ["The Library is still loading"]),
          ...(unreadFolders(library) ? [`${unreadFolders(library)}: what it holds is not listed`] : []),
        ],
        // Built when a tool reads them; most calls only need the key.
        get prayers() {
          return s.sidebarEntries.map(summarize);
        },
      };
    },

    files: (id) => entriesOf(id).map((e) => e.path),

    async load(id): Promise<LoadedPrayer | null> {
      flushPendingEdits();
      const s = session();
      const entry = entryOf(id);
      if (!s.library || !entry) return null;
      const read = await libraryPrayer(api, s.library.root, entry.path, s.draftAt(entry.path), s.library.libraryStylesRaw);
      return "unsaved" in read && layoutUnsaved(entry.path) ? { ...read, unsaved: true } : read;
    },

    open() {
      const s = session();
      // An Import draft covers the Prayer behind it: it is not what the user sees.
      if (importing() || !s.selectedPath || !s.draft) return null;
      const editor = surface();
      const range = editor?.selection();
      const variant = range && parseVariantKey(range.column);
      return {
        id: s.draft.id,
        columns: s.visibleVariants.map(({ lang, variant }) => ({ lang, variant })),
        openedByAgent: openedByAgent.has(s.selectedPath),
        selection:
          editor && range && variant
            ? { block: range.blockId, variant, start: range.start, end: range.end, text: editor.selectionText() }
            : null,
      };
    },

    async edit(changes) {
      const at = changes.map((c) => ({ id: c.id, path: pathOf(c.id), edit: c.apply }));
      // Typing is committed once the files are read, right before the change.
      await session().editPrayersAt(at, flushPendingEdits);
      return at.map(({ id, path }) => {
        const draft = session().draftAt(path);
        if (!draft) throw new ToolError(`"${id}" could not be opened`);
        return { id, prayer: draft.prayer };
      });
    },

    async step(id, direction) {
      flushPendingEdits();
      // Read before the step: it moves off the list.
      const history = session().draftAt(pathOf(id))?.history;
      const outside = direction === "undo" && undoesOutside(history);
      if (!session().stepPrayerAt(pathOf(id), direction)) {
        // A margin made on the pages comes first in the list: the agent's step is under it.
        throw new ToolError(
          nextIsLayout(history, direction)
            ? `“${id}”: its print layout was changed ${outside ? "outside the app" : "on the pages"} since; nothing was changed`
            : `The history of "${id}" is gone (it was closed); nothing was changed`,
        );
      }
      return outside ? { outside: true } : undefined;
    },

    async save(ids) {
      flushPendingEdits();
      const problem = await session().savePrayersAt(ids.map(pathOf));
      return problem ? { problem } : {};
    },

    async create(prayer) {
      const preferred = session().library?.manifest?.defaultVariant;
      const first =
        prayer.variants.find((v) => v.lang === preferred?.lang && v.variant === preferred.variant) ??
        prayer.variants[0]!;
      const created = await session().createPrayer(prayer, { lang: first.lang, variant: first.variant });
      return created ? {} : { problem: "The app could not create the file; it shows the reason" };
    },

    async remove(id) {
      const entry = entryOf(id);
      if (!entry) return { problem: `No Prayer "${id}" in the Library` };
      await session().deleteEntry(entry);
      const left = session().sidebarEntries.some((e) => e.path === entry.path);
      return left ? { problem: "The app could not delete the file; it shows the reason" } : {};
    },

    styles() {
      const s = session();
      return {
        resolved: s.resolvedStyles,
        overrides: s.library?.libraryStyles ?? {},
        problems: (s.library?.styleErrors ?? []).map((e) => `${e.path}: ${e.message}`),
      };
    },

    async setStyle(kind, style) {
      await session().patchKindStyle(kind, style);
      const now = session().resolvedStyles[kind];
      const written = Object.entries(style).every(([field, value]) => (now?.[field] ?? "") === value);
      return written ? {} : { problem: "styles.json could not be written; the app shows the reason" };
    },

    async resetStyle(kind) {
      await session().removeLibraryStyle(kind);
      const left = session().library?.libraryStyles[kind] !== undefined;
      return left ? { problem: "styles.json could not be written; the app shows the reason" } : {};
    },

    async show(id, { variants, block }) {
      if (dialogOpen()) return { problem: "A dialog is open in the app; ask the user to close it first" };
      if (importing()) return { problem: "An import is open in the app; ask the user to save or discard it first" };
      await bringForward();
      const entry = entryOf(id);
      if (!entry) return { problem: `No Prayer "${id}" in the Library` };
      const before = session().selectedPath;
      await session().openEntry(entry);
      if (session().selectedPath !== entry.path) return { problem: "The app could not open the Prayer" };
      if (before !== entry.path) openedByAgent.add(entry.path);
      closeOverlays();
      if (variants) session().setVisibleVariants(variants);
      if (block !== undefined) {
        // A newly opened Prayer gets its text surface a moment later.
        for (let i = 0; i < 40 && !surface(); i++) await pause(25);
        await pause(100);
        surface()?.reveal(block, "center");
        surface()?.flash(block);
      }
      return {};
    },

    accept(ids) {
      for (const id of ids) for (const entry of entriesOf(id)) openedByAgent.delete(entry.path);
    },

    async ask(question) {
      // The question is asked in the window, which may be closed or behind.
      await bringForward();
      // Never over another dialog: it waits a moment, then the agent is told.
      withdrawQuestion();
      for (let i = 0; i < 50 && dialogOpen(); i++) await pause(100);
      if (dialogOpen()) throw new ToolError("A dialog is open in the app; ask the user to close it first");
      return askUser(question);
    },

    importing() {
      const draft = imports().draft.currentDraft();
      if (!draft) return null;
      const { progress } = imports().firstDraft;
      const unfinished = unfinishedNote(imports().firstDraft) ?? undefined;
      return { id: `d${imports().draft.session}`, draft, sorting: progress !== null, unfinished };
    },

    busy: () => dialogOpen(),
    flush: flushPendingEdits,
    importSource: agentImportSource,
    applyImport: agentApplyImport,
    saveImport: agentSaveImport,

    saveFile: (name, content) => api.saveExport(name, content),

    document: (name) => AgentFiles.document(name) ?? "",

    notify(message, undo) {
      toast({
        color: "dark",
        title: message,
        message: "",
        ...(undo ? { action: { label: "Undo", onPress: undo }, autoClose: 10_000 } : {}),
      });
    },
  };
}
