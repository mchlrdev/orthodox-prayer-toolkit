/**
 * What is unsaved now, as recovery copies take it: every Prayer draft with its
 * print layout and the open Import draft, with what still waits in a field.
 */
import { Recovery } from "toolkit-native";
import { applyImportOps, resolveDisplayTitle, type ImportDraft, type Prayer } from "@orthodox-prayer-toolkit/core";
import { dirtyLayouts, getLayoutDraft, isLayoutDirty } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { applyCommittedContent } from "@orthodox-prayer-toolkit/editor/prayerEdit/commitContent";
import { parseVariantKey } from "@orthodox-prayer-toolkit/editor/variant";
import { commitOps } from "@orthodox-prayer-toolkit/import/importDraft/editorOps";
import { session, storesStarted } from "../app/store";
import { importRoot, imports, importing, sourceFiles, type SourceFile } from "../import/store";
import type { Work } from "./copies";
import { peekAll, type Waiting } from "./waiting";

/** What a copy of an Import draft holds. */
export type ImportData = {
  draft: ImportDraft;
  corrections: unknown[];
  /** The files the preview draws, by Source id; the pictures of them are not kept. */
  files: Record<string, SourceFile>;
};

/** What a copy of a Prayer holds. `base`: the mark of the file text it began from. */
export type PrayerData = {
  prayer: Prayer | null;
  /** The text was unsaved; if not, it is only there in case the file is gone. */
  edited: boolean;
  base: string | null;
  layout: { file: import("@orthodox-prayer-toolkit/core").PrayerLayoutFile; base: string | null } | null;
};

const marks = new Map<string, { text: string; mark: string }>();

/** A file text's mark; long texts are marked once. */
export function markOf(key: string, text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  let known = marks.get(key);
  if (!known || known.text !== text) marks.set(key, (known = { text, mark: Recovery.mark(text) }));
  return known.mark;
}

type Cell = Extract<Waiting, { of: "cell" }>;

/** One copy for each Prayer, one for a Library's Import draft. */
export const workKey = (kind: "prayer" | "import", root: string, path = ""): string =>
  kind === "import" ? `import\n${root}` : `prayer\n${root}\n${path}`;

function prayerWork(root: string, path: string, waiting: Waiting[]): Work {
  return {
    key: workKey("prayer", root, path),
    read: () => {
      const s = session();
      const here = s.library?.root === root;
      const draft = here ? s.draftAt(path) : undefined;
      const selected = here && s.selectedPath === path;
      let prayer = draft?.prayer ?? null;
      let layout = getLayoutDraft(root, path);
      for (const w of waiting) {
        if (w.of === "cell" && prayer && w.document === `${root}\n${path}`) {
          prayer = applyCommittedContent(prayer, w.blockId, parseVariantKey(w.column)!, w.content);
        } else if (w.of === "prayer" && prayer && selected) prayer = w.edit(prayer);
        else if (w.of === "layout" && layout && selected) layout = { ...layout, file: w.edit(layout.file) };
      }
      const data: PrayerData = {
        prayer,
        edited: draft?.dirty === true || prayer !== (draft?.prayer ?? null),
        // After a restore into a conflict, what it began from is only known by its mark.
        base:
          draft?.diskConflict && draft.restored
            ? draft.restored.base
            : markOf(path, draft?.diskConflict ? draft.conflictBase : draft?.diskText),
        layout:
          layout && isLayoutDirty(layout)
            ? { file: layout.file, base: layout.restored ? layout.restored.base : markOf(`layout:${path}`, layout.savedText) }
            : null,
      };
      return {
        kind: "prayer",
        root,
        path,
        id: prayer?.id ?? "",
        title: prayer ? resolveDisplayTitle(prayer, s.library?.manifest?.defaultVariant ?? null) : path,
        data,
        lists: prayer ? [prayer.structure] : [],
        same: [prayer, layout?.file, data.base, data.edited, data.layout?.base],
      };
    },
  };
}

/** Which Import draft a copy is of: the same after a restore. */
const lineages = new Map<number, string>();
let resumed: string | null = null;
/** Source files that were not there at a restore: the copies go on naming them. */
const missed = new Map<string, Record<string, SourceFile>>();

/** The draft that is resumed next is the one of this copy, without the files `missing`. */
export const resumedFrom = (id: string, missing: Record<string, SourceFile>): void => {
  resumed = id || null;
  if (id) missed.set(id, missing);
};

function lineage(draft: number): string {
  let id = lineages.get(draft);
  if (!id) lineages.set(draft, (id = resumed ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`));
  resumed = null;
  return id;
}

function importWork(waiting: Waiting[]): Work | null {
  const root = importRoot();
  if (!importing() || root === undefined) return null;
  return {
    key: workKey("import", root),
    read: () => {
      const { draft: open } = imports();
      let draft = open.currentDraft()!;
      for (const w of waiting) {
        if (w.of === "cell" && w.document === `import\n${open.session}`) {
          const ops = commitOps(draft, w.blockId, parseVariantKey(w.column)!, w.content);
          const result = applyImportOps(draft, ops);
          if (result.ok) draft = result.draft;
        } else if (w.of === "import") draft = w.edit(draft);
      }
      const id = lineage(open.session);
      const read = sourceFiles();
      const all = { ...missed.get(id), ...read };
      const files = Object.fromEntries(draft.sources.flatMap((s) => (all[s.id] ? [[s.id, all[s.id]!]] : [])));
      const data: ImportData = { draft, corrections: open.corrections(), files };
      return {
        kind: "import",
        root,
        path: "",
        id,
        title: draft.variants[0]?.title || "Untitled",
        data,
        lists: [draft.blocks, ...draft.sources.map((s) => s.segments)],
        same: [draft, read],
      };
    },
  };
}

export function unsavedNow(): Work[] {
  if (!storesStarted()) return [];
  const s = session();
  const root = s.library?.root;
  const waiting = peekAll();
  const prayers = new Map<string, { root: string; path: string }>();
  const add = (at: string, path: string) => prayers.set(`${at}\n${path}`, { root: at, path });
  if (root) {
    for (const path of Object.keys(s.unsaved)) add(root, path);
    for (const cell of waiting.filter((w): w is Cell => w.of === "cell")) {
      if (cell.document.startsWith(`${root}\n`)) add(root, cell.document.slice(root.length + 1));
    }
    if (s.selectedPath && s.draft && waiting.some((w) => w.of === "prayer" || w.of === "layout")) add(root, s.selectedPath);
  }
  for (const layout of dirtyLayouts()) add(layout.root, layout.prayerPath);
  const draft = importWork(waiting);
  return [...[...prayers.values()].map((p) => prayerWork(p.root, p.path, waiting)), ...(draft ? [draft] : [])];
}
