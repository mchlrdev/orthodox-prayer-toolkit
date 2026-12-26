/** How prayers look to an agent: Variant refs, revisions, compact Blocks. */
import {
  plainText,
  type Block,
  type InlineContent,
  type Prayer,
  type ValidationError,
  type VariantMeta,
} from "@orthodox-prayer-toolkit/core";
import { translationEditorContent, usesLines } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import type { VariantRef } from "./host";
import { ToolError } from "./tool";

export const variantRef = (v: VariantRef): string => `${v.lang}/${v.variant}`;

export const VARIANT_HELP = 'A Variant as "lang/variant" (e.g. "de/standard"); "lang" alone when that language has one Variant.';

/** The Variant an agent means; throws with the choices. */
export function findVariant(prayer: Prayer, ref: string): VariantMeta {
  const exact = prayer.variants.find((v) => variantRef(v) === ref);
  if (exact) return exact;
  const byLang = prayer.variants.filter((v) => v.lang === ref);
  if (byLang.length === 1) return byLang[0]!;
  throw new ToolError(`No Variant "${ref}" in "${prayer.id}". Variants: ${prayer.variants.map(variantRef).join(", ")}`);
}

/** "lang/variant" of something not in the prayer yet. */
export function parseNewRef(ref: string): VariantRef {
  const slash = ref.indexOf("/");
  const lang = ref.slice(0, slash).trim();
  const variant = ref.slice(slash + 1).trim();
  if (slash <= 0 || !variant) throw new ToolError(`Write a new Variant as "lang/variant", not "${ref}"`);
  return { lang, variant };
}

/**
 * A short content hash of a prayer (two FNV-1a lanes). The same prayer gives
 * the same revision; any change, the user's typing included, gives another.
 */
export function revisionOf(prayer: Prayer): string {
  const text = JSON.stringify(prayer);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** Text of one cell: a string where it can be, verse lines joined by "\n". */
export function compactText(block: Block, translation: Block["translations"][number]): InlineContent | InlineContent[] {
  const content = translationEditorContent(block.kind, translation);
  if (!usesLines(block.kind)) return content as InlineContent;
  const lines = content as InlineContent[];
  return lines.every((l) => typeof l === "string" && !l.includes("\n")) ? lines.join("\n") : lines;
}

export type CompactBlock = {
  id: string;
  kind: string;
  speaker?: string;
  text: Record<string, InlineContent | InlineContent[]>;
};

/** `refs`: only these Variants (all when omitted). */
export function compactBlock(block: Block, refs?: ReadonlySet<string>): CompactBlock {
  const text: CompactBlock["text"] = {};
  for (const tr of block.translations) {
    const ref = variantRef(tr);
    if (!refs || refs.has(ref)) text[ref] = compactText(block, tr);
  }
  return { id: block.id, kind: block.kind, ...(block.speaker !== undefined ? { speaker: block.speaker } : {}), text };
}

/** The plain text of a cell as the editor shows it (offsets count in it). */
export function cellPlainText(block: Block, ref: VariantRef): string {
  const tr = block.translations.find((t) => t.lang === ref.lang && t.variant === ref.variant);
  const content = translationEditorContent(block.kind, tr);
  return usesLines(block.kind)
    ? (content as InlineContent[]).map((l) => plainText(l)).join("\n")
    : plainText(content as InlineContent);
}

export type Problem = { block?: string; path: string; message: string };

/** Validation errors with the Block they concern. */
export function problemsOf(prayer: unknown, errors: readonly ValidationError[]): Problem[] {
  const structure = (prayer as Partial<Prayer> | null)?.structure;
  return errors.map(({ path, message }) => {
    const index = /^\/structure\/(\d+)/.exec(path)?.[1];
    const block = index === undefined ? undefined : structure?.[Number(index)]?.id;
    return { ...(typeof block === "string" ? { block } : {}), path, message };
  });
}

export type BlockDiff = { changed: string[]; added: string[]; removed: string[]; moved: string[] };

/** What differs between two states of one prayer, by Block id. */
export function diffBlocks(before: Prayer, after: Prayer): BlockDiff {
  const old = new Map(before.structure.map((b) => [b.id, b]));
  const now = new Map(after.structure.map((b) => [b.id, b]));
  const added = after.structure.filter((b) => !old.has(b.id)).map((b) => b.id);
  const removed = before.structure.filter((b) => !now.has(b.id)).map((b) => b.id);
  const changed = after.structure
    .filter((b) => {
      const was = old.get(b.id);
      return was !== undefined && was !== b && JSON.stringify(was) !== JSON.stringify(b);
    })
    .map((b) => b.id);
  // Moved: outside the longest run of kept Blocks still in their old order.
  const rank = new Map(before.structure.filter((b) => now.has(b.id)).map((b, i) => [b.id, i]));
  const kept = after.structure.filter((b) => rank.has(b.id)).map((b) => b.id);
  const stay = new Set(longestIncreasing(kept.map((id) => rank.get(id)!)).map((i) => kept[i]!));
  return { changed, added, removed, moved: kept.filter((id) => !stay.has(id)) };
}

/** Indices of one longest increasing subsequence. */
function longestIncreasing(values: number[]): number[] {
  const tails: number[] = [];
  const previous = new Array<number>(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (values[tails[mid]!]! < values[i]!) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[i] = tails[low - 1]!;
    tails[low] = i;
  }
  const out: number[] = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = previous[i]!) out.push(i);
  return out.reverse();
}

export const touched = (diff: BlockDiff): number =>
  new Set([...diff.changed, ...diff.added, ...diff.removed, ...diff.moved]).size;

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
