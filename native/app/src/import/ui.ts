/** What Import shows that is not the draft: sidebar mode, chat chips, derived lists. */
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { signal, untracked } from "nsh";
import { indexVariants, draftBlocksInColumn, draftBlockVisible, type ImportDraft } from "@orthodox-prayer-toolkit/core";
import { draftColumns } from "@orthodox-prayer-toolkit/import/importDraft/sourceView";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { pick } from "../app/store";

export const sidebarMode = signal<"library" | "assistant">("library");

/** The Block last focused in the editor: the chat's chip. */
export const chatBlocks = signal<string[]>([]);

/** The Variant key the import preview shows: chips use its numbers. */
export const shownVariant = signal<string | undefined>(undefined);

export const setShownVariant = (key: string | undefined): void => {
  if (untracked(shownVariant) !== key) shownVariant.set(key);
};

/** The Variants the Library and the open Prayers have (App.tsx's `availableVariants`). */
export const libraryVariants = () =>
  pick((s): ActiveVariant[] => {
    const library = s.library;
    if (!library) return [];
    const open = [
      ...Object.values(s.unsaved).map((u) => u.prayer),
      ...(s.draft ? [s.draft] : []),
      ...(s.createDraft ? [s.createDraft] : []),
    ];
    const byKey = new Map(library.variants.map((v) => [`${v.lang}::${v.variant}`, v] as const));
    for (const v of indexVariants(open)) byKey.set(`${v.lang}::${v.variant}`, v);
    return [...byKey.values()]
      .map(({ lang, variant }) => ({ lang, variant }))
      .sort((a, b) => a.lang.localeCompare(b.lang) || a.variant.localeCompare(b.variant));
  });

/** A column of a Source in the draft that can become the second language. */
export type DraftColumn = {
  column: number;
  sourceName: string;
  /** Its blocks' text, for the preview. */
  text: string;
  count: number;
};

/** "Add translation": the open draft the second language joins. */
export type AddLanguageTarget = {
  title: string;
  /** The first Variant, by name ("German"). */
  firstName: string;
  /** Blocks of the first Variant. */
  blockCount: number;
  /** Blocks of the first column, when the Source has columns. */
  firstColumnCount: number;
  columns: DraftColumn[];
  /** Variants the draft already has. */
  taken: ActiveVariant[];
  /** Id for the new Source. */
  sourceId: string;
};

export function addLanguageTarget(draft: ImportDraft, sourceId: string): AddLanguageTarget {
  const first = draft.variants[0]!;
  return {
    title: first.title,
    firstName: variantName(first, draft.variants),
    blockCount: draft.blocks.filter((b) => draftBlockVisible(draft, b) && b.content[first.key]).length,
    firstColumnCount: draftBlocksInColumn(draft, 0, first.key).length,
    columns: draftColumns(draft),
    taken: draft.variants.map((v) => ({ lang: v.lang, variant: v.variant })),
    sourceId,
  };
}
