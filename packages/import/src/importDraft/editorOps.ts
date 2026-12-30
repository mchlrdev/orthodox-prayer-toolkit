import {
  suggestTitle,
  applyImportOps,
  draftBlocksInColumn,
  freeVariantKey,
  type Source,
  type SourceSegment,
  draftBlockPlainText,
  draftBlockVisible,
  type DraftBlock,
  type ImportDraft,
  type ImportOp,
  type InlineContent,
} from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { level } from "./sourceView";
import type { StartImportInput } from "./useImportDraft";

/**
 * Editor actions on the Import draft preview → Import operations. The
 * preview is the normal InlineEditor; its offsets are the draft's plain-text
 * offsets (verse lines joined by "\n", text kinds by " ").
 */

type Content = InlineContent | InlineContent[] | null;

export function draftVariantKey(
  draft: ImportDraft,
  col: ActiveVariant,
): string | null {
  return (
    draft.variants.find((v) => v.lang === col.lang && v.variant === col.variant)
      ?.key ?? null
  );
}

function block(draft: ImportDraft, id: string) {
  return draft.blocks.find((b) => b.id === id);
}

/** Typing in a cell: set the block's text (notes from the content runs). */
export function commitOps(
  draft: ImportDraft,
  blockId: string,
  col: ActiveVariant,
  content: Content,
): ImportOp[] {
  const variant = draftVariantKey(draft, col);
  if (!variant || !block(draft, blockId)) return [];
  return [{ op: "setText", block: blockId, variant, content: content ?? "" }];
}

/**
 * Enter at `start`–`end` of the cell content: commit the cell, drop the
 * selection, split. Null when there would be no text on one side.
 */
export function splitOps(
  draft: ImportDraft,
  blockId: string,
  col: ActiveVariant,
  at: { content: Content; start: number; end: number },
): { ops: ImportOp[]; newBlockId: string } | null {
  const variant = draftVariantKey(draft, col);
  if (!variant || !block(draft, blockId)?.content[variant]) return null;
  const ops = commitOps(draft, blockId, col, at.content);
  const committed = applyImportOps(draft, ops);
  if (!committed.ok) return null;
  const length = draftBlockPlainText(
    committed.draft,
    block(committed.draft, blockId)!,
    variant,
  ).length;
  const start = Math.min(at.start, length);
  const end = Math.min(at.end, length);
  if (end > start) ops.push({ op: "removeText", block: blockId, variant, start, end });
  ops.push({ op: "split", block: blockId, variant, at: start });
  const result = applyImportOps(draft, ops);
  if (!result.ok) return null;
  return { ops, newBlockId: `b${draft.nextBlock}` };
}

/**
 * ⌘Enter: the text after the caret goes to the front of the next block that
 * shows text. Null when there is none, or no text on one side of the caret.
 */
export function spillOps(
  draft: ImportDraft,
  blockId: string,
  col: ActiveVariant,
  at: { content: Content; start: number; end: number },
): { ops: ImportOp[]; nextBlockId: string } | null {
  const split = splitOps(draft, blockId, col, at);
  const index = draft.blocks.findIndex((b) => b.id === blockId);
  const next = split ? visibleNeighbour(draft, index, 1) : -1;
  if (!split || next < 0) return null;
  const ops: ImportOp[] = [...split.ops, { op: "merge", block: split.newBlockId, keep: "lower" }];
  return applyImportOps(draft, ops).ok ? { ops, nextBlockId: draft.blocks[next]!.id } : null;
}

function visibleNeighbour(
  draft: ImportDraft,
  index: number,
  dir: -1 | 1,
): number {
  for (let i = index + dir; i >= 0 && i < draft.blocks.length; i += dir) {
    if (draftBlockVisible(draft, draft.blocks[i]!)) return i;
  }
  return -1;
}

export type JoinPlan =
  | { kind: "removed"; ops: ImportOp[] }
  | {
      kind: "merged";
      ops: ImportOp[];
      survivorId: string;
      /** Caret in the survivor's plain text after the merge. */
      caret: number;
    };

/**
 * Backspace at a cell's start / Delete at its end. A block left without
 * text goes away; otherwise it merges with the neighbouring visible block.
 */
export function joinOps(
  draft: ImportDraft,
  blockId: string,
  col: ActiveVariant,
  direction: "backward" | "forward",
  current: Content,
): JoinPlan | null {
  const variant = draftVariantKey(draft, col);
  const index = draft.blocks.findIndex((b) => b.id === blockId);
  if (!variant || index < 0) return null;
  const commit = commitOps(draft, blockId, col, current);
  const committed = applyImportOps(draft, commit);
  if (!committed.ok) return null;
  const after = committed.draft;
  const self = block(after, blockId);
  if (!self || !draftBlockVisible(after, self)) {
    return { kind: "removed", ops: commit };
  }

  const backward = direction === "backward";
  const other = visibleNeighbour(after, after.blocks.indexOf(self), backward ? -1 : 1);
  if (other < 0) return null;
  const upper = backward ? after.blocks[other]! : self;
  const lower = backward ? self : after.blocks[other]!;
  const ops: ImportOp[] = [
    ...commit,
    { op: "merge", block: upper.id, keep: backward ? "lower" : "upper" },
  ];
  const merged = applyImportOps(draft, ops);
  if (!merged.ok) return null;
  const survivorId = backward ? lower.id : upper.id;
  const survivor = block(merged.draft, survivorId)!;
  const full = draftBlockPlainText(merged.draft, survivor, variant).length;
  const upperLen = draftBlockPlainText(after, upper, variant).length;
  const lowerLen = draftBlockPlainText(after, lower, variant).length;
  return {
    kind: "merged",
    ops,
    survivorId,
    caret: backward ? full - lowerLen : upperLen,
  };
}

/** Move one step among the blocks the editor shows. */
export function moveOps(
  draft: ImportDraft,
  blockId: string,
  dir: -1 | 1,
): ImportOp[] {
  const index = draft.blocks.findIndex((b) => b.id === blockId);
  if (index < 0) return [];
  const to = visibleNeighbour(draft, index, dir);
  if (to < 0) return [];
  return [{ op: "moveBlock", block: blockId, to }];
}

/** A pair offered by hand: `variant` goes from `from` to `block`; `other` is the one of the two the entry names. */
export type PairItem = { block: string; variant: string; from: string; other: DraftBlock };

/** How many are offered on each side. */
const NEAR = 3;

/**
 * The visible Blocks that fit, the nearest first (of two as near, the one
 * above). Lines that stand on their own count for themselves: they are what is
 * left over, and must not be hidden behind the paired ones.
 */
function nearest(draft: ImportDraft, block: DraftBlock, fits: (b: DraftBlock) => boolean): DraftBlock[] {
  const first = draft.variants[0]!.key;
  const shown = draft.blocks.filter((b) => b === block || draftBlockVisible(draft, b));
  const at = shown.indexOf(block);
  const found = new Set(
    [shown.slice(0, at).reverse(), shown.slice(at + 1)].flatMap((side) => {
      const fit = side.filter(fits);
      return [...fit.slice(0, NEAR), ...fit.filter((b) => !b.content[first]).slice(0, NEAR)];
    }),
  );
  return [...found].sort((a, b) => Math.abs(shown.indexOf(a) - at) - Math.abs(shown.indexOf(b) - at) || shown.indexOf(a) - shown.indexOf(b));
}

/**
 * What a Block of the first language can take `variant` from; for a Block
 * without the first language, where its text can go. The first language is
 * never what moves.
 */
export function pairItems(draft: ImportDraft, block: DraftBlock, variant: string): PairItem[] {
  const first = draft.variants[0]!.key;
  if (variant === first) return [];
  if (!block.content[first]) return moveItems(draft, block, variant);
  return nearest(draft, block, (b) => Boolean(b.content[variant])).map((other) => ({ block: block.id, variant, from: other.id, other }));
}

/** The Blocks of the first language the Block's `variant` can go to. */
export function moveItems(draft: ImportDraft, block: DraftBlock, variant: string): PairItem[] {
  const first = draft.variants[0]!.key;
  if (variant === first || !block.content[variant]) return [];
  return nearest(draft, block, (b) => Boolean(b.content[first])).map((other) => ({ block: other.id, variant, from: block.id, other }));
}

/** The languages "Pair with" is about: those the Block lacks, or its own where it lacks the first. */
export function pairVariants(draft: ImportDraft, block: DraftBlock): string[] {
  const first = draft.variants[0]!.key;
  const all = draft.variants.map((v) => v.key).filter((key) => key !== first);
  return block.content[first] ? all.filter((key) => !block.content[key]) : all.filter((key) => block.content[key]);
}

/** The one press without a list: the nearest entry that takes nothing from another pair. */
export function freePair(draft: ImportDraft, block: DraftBlock): PairItem | undefined {
  const first = draft.variants[0]!.key;
  const content = (id: string) => draft.blocks.find((b) => b.id === id)!.content;
  return pairVariants(draft, block)
    .flatMap((variant) => pairItems(draft, block, variant))
    .find((item) => !content(item.block)[item.variant] && !content(item.from)[first]);
}

/** Takes an entry: what stood there before becomes a paragraph of its own, in the order it had. */
export function pairOps(draft: ImportDraft, { block, variant, from }: PairItem): ImportOp[] {
  const at = (id: string) => draft.blocks.findIndex((b) => b.id === id);
  const taken: ImportOp = { op: "pairVariant", block, variant, from, hand: true };
  if (!draft.blocks[at(block)]?.content[variant]) return [taken];
  return [{ op: "unpairVariant", block, variant, above: at(from) > at(block) }, taken];
}

export type AddColumnInput = Pick<StartImportInput, "origin" | "variant"> & {
  /** 0-based text column (`segmentColumn`). */
  column: number;
};

/** Second language from another Source: new Variant, its blocks, paired by order. */
export function addLanguageOps(
  draft: ImportDraft,
  source: Source,
  { origin, ...variant }: ActiveVariant & { origin: string },
): ImportOp[] {
  const key = freeVariantKey(draft);
  return [
    {
      op: "addVariant",
      variant: { ...variant, source: origin.trim(), title: suggestTitle(source) ?? "" },
    },
    { op: "addSource", source, variant: key },
    { op: "pairByOrder", variant: key },
  ];
}

type SegmentOf = (block: DraftBlock) => SourceSegment | undefined;

/**
 * Which block of the moved column belongs to which of the first: the same table
 * row, else the same height on the page. Only where neither says anything (or
 * the columns flow past each other) does the order decide.
 */
function columnPartners(first: DraftBlock[], moved: DraftBlock[], segment: SegmentOf): Map<DraftBlock, DraftBlock> {
  const inOrder = () => new Map(moved.slice(0, first.length).map((b, i) => [b, first[i]!]));

  if ([...first, ...moved].some((b) => segment(b)?.row !== undefined)) {
    const open = new Map<number, DraftBlock[]>();
    for (const b of first) {
      const row = segment(b)?.row;
      if (row !== undefined) open.set(row, [...(open.get(row) ?? []), b]);
    }
    return new Map(
      moved.flatMap((b) => {
        const partner = open.get(segment(b)?.row ?? -1)?.shift();
        return partner ? [[b, partner] as const] : [];
      }),
    );
  }

  const beside = (a: DraftBlock, b: DraftBlock) => level(segment(a), segment(b));
  // The most level pairs that do not cross.
  const best = Array.from({ length: moved.length + 1 }, () => new Array<number>(first.length + 1).fill(0));
  for (let i = moved.length - 1; i >= 0; i--) {
    for (let j = first.length - 1; j >= 0; j--) {
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, beside(moved[i]!, first[j]!) ? best[i + 1]![j + 1]! + 1 : 0);
    }
  }
  // Fewer than half level: the columns are not set side by side.
  if (best[0]![0]! * 2 < Math.min(first.length, moved.length)) return inOrder();
  const found = new Map<DraftBlock, DraftBlock>();
  for (let i = 0, j = 0; i < moved.length && j < first.length; ) {
    if (beside(moved[i]!, first[j]!) && best[i]![j] === best[i + 1]![j + 1]! + 1) found.set(moved[i++]!, first[j++]!);
    else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  return found;
}

/**
 * Second language from a column of the draft's Source: the column's blocks
 * move to a new Variant and pair with the first column's blocks. Blocks outside
 * both columns (a heading across the page) stay as they are. One without a
 * partner stays in its table row; on a page, where the columns are read one
 * after the other, it goes beside its neighbours, never across such a heading.
 */
export function addColumnOps(draft: ImportDraft, { column, origin, variant }: AddColumnInput): ImportOp[] {
  const from = draft.variants[0]!.key;
  const key = freeVariantKey(draft);
  const first = draftBlocksInColumn(draft, 0, from);
  const moved = draftBlocksInColumn(draft, column, from);
  const segments = new Map(draft.sources.flatMap((s) => s.segments.map((seg) => [seg.id, seg])));
  const segment: SegmentOf = (b) => {
    const span = b.content[from]?.find((s) => "seg" in s);
    return span && "seg" in span ? segments.get(span.seg) : undefined;
  };
  const partners = columnPartners(first, moved, segment);
  const ops: ImportOp[] = [
    { op: "addVariant", variant: { ...variant, source: origin.trim() } },
    { op: "assignVariant", blocks: moved.map((b) => b.id), from, to: key },
    ...[...partners].map(([b, partner]): ImportOp => ({ op: "pairVariant", block: partner.id, variant: key, from: b.id })),
  ];
  // A table's rows are its order already.
  if ([...first, ...moved].some((b) => segment(b)?.row !== undefined)) return ops;
  // Those left alone go after the partner of the one before them (or ahead of the next one's).
  const order = draft.blocks.map((b) => b.id).filter((id) => !moved.some((b) => b.id === id && partners.has(b)));
  /** How many blocks across both columns stand before this one. */
  const stretch = (block: DraftBlock) => draft.blocks.slice(0, draft.blocks.indexOf(block)).filter((b) => !first.includes(b) && !moved.includes(b)).length;
  moved.forEach((b, i) => {
    if (partners.has(b)) return;
    const near = (x: DraftBlock) => partners.has(x) && stretch(partners.get(x)!) === stretch(b);
    const before = moved.slice(0, i).reverse().find(near);
    const after = moved.slice(i + 1).find(near);
    if (!before && !after) return;
    order.splice(order.indexOf(b.id), 1);
    let at = before ? order.indexOf(partners.get(before)!.id) + 1 : order.indexOf(partners.get(after!)!.id);
    // Behind others left alone that already went there.
    while (before && moved.slice(0, i).some((x) => x.id === order[at])) at++;
    order.splice(at, 0, b.id);
    ops.push({ op: "moveBlock", block: b.id, to: at });
  });
  return ops;
}
