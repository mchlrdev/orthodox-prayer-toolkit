import {
  KIND_PRESETS,
  isKindPreset,
  isValidKindId,
  plainText,
  type Block,
  type InlineContent,
  type Prayer,
  type Translation,
} from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "../variant";

export function usesLines(kind: string): boolean {
  return kind === "verse";
}

/**
 * What the editor shows for a translation. Verse is line-mode and reads
 * `lines`; if a file only has `text` on verse, treat it as one line.
 * Text kinds read `text`, and fall back to leftover `lines` (e.g. after a
 * kind change that was saved before payloads were reshaped).
 */
export function translationEditorContent(
  kind: string,
  tr: Translation | undefined,
): InlineContent | InlineContent[] {
  if (usesLines(kind)) {
    if (tr?.lines && tr.lines.length > 0) return tr.lines;
    if (tr?.text !== undefined) return [tr.text];
    return [];
  }
  if (tr?.text !== undefined) return tr.text;
  if (tr?.lines && tr.lines.length > 0) {
    if (tr.lines.length === 1) return tr.lines[0]!;
    return tr.lines.map((l) => plainText(l)).join("\n");
  }
  return "";
}

/**
 * Presets first (stable order), custom kinds sorted at the bottom. For
 * library-wide lists (Kind styles); a prayer's picker keeps its `kinds` order
 * (Core `pickerKinds`).
 */
export function orderKinds(options: Iterable<string>): string[] {
  const unique = [...new Set(options)];
  const presets = KIND_PRESETS.filter((k) => unique.includes(k));
  const custom = unique
    .filter((k) => !isKindPreset(k))
    .sort((a, b) => a.localeCompare(b));
  return [...presets, ...custom];
}

/**
 * Why `id` cannot become a new custom kind, or null. `existing`: the kinds
 * it must not collide with (a prayer's `kinds` when adding; the whole
 * library when renaming).
 */
export function kindAddIssue(
  id: string,
  existing: Iterable<string>,
): string | null {
  const next = id.trim();
  if (!next) return "Required";
  if (!isValidKindId(next)) return "Use Latin letters, digits, _ or -, starting with a letter";
  if (isKindPreset(next)) return "That name is reserved";
  for (const kind of existing) {
    if (kind === next) return "Already exists";
  }
  return null;
}

/** Why renaming `from` to `to` cannot proceed, or null if it is valid. */
export function kindRenameIssue(
  from: string,
  to: string,
  existing: Iterable<string>,
  /** A rename that stopped half-way: its new name is there already, and it may be run again. */
  unfinished: { from: string; to: string } | null = null,
): string | null {
  const next = to.trim();
  if (!next) return "Required";
  if (next === from || (unfinished?.from === from && unfinished.to === next)) return null;
  if (isKindPreset(from)) return "Built-in kinds cannot be renamed";
  return kindAddIssue(next, existing);
}

const blockPositions = new WeakMap<Block[], Map<string, number>>();

/**
 * The Block with this id. Looked up in an index kept per `structure` array, so
 * a pass over a long prayer stays linear. A hit is checked against the array,
 * and a miss rebuilds, so an array that was changed in place still works.
 */
export function findBlock(prayer: Prayer, blockId: string): Block | undefined {
  const blocks = prayer.structure;
  const known = blockPositions.get(blocks)?.get(blockId);
  if (known !== undefined && blocks[known]?.id === blockId) return blocks[known];
  const positions = new Map<string, number>();
  for (let i = blocks.length - 1; i >= 0; i--) positions.set(blocks[i]!.id, i);
  blockPositions.set(blocks, positions);
  const at = positions.get(blockId);
  return at === undefined ? undefined : blocks[at];
}

export function getTranslation(
  prayer: Prayer,
  blockId: string,
  active: ActiveVariant,
): Translation | undefined {
  const block = findBlock(prayer, blockId);
  return block?.translations.find(
    (t) => t.lang === active.lang && t.variant === active.variant,
  );
}

export function setTranslation(
  prayer: Prayer,
  blockId: string,
  active: ActiveVariant,
  payload: Omit<Translation, "lang" | "variant"> | null,
): Prayer {
  return {
    ...prayer,
    structure: prayer.structure.map((block) => {
      if (block.id !== blockId) return block;
      const others = block.translations.filter(
        (t) => !(t.lang === active.lang && t.variant === active.variant),
      );
      if (payload === null) {
        return { ...block, translations: others };
      }
      return {
        ...block,
        translations: [
          ...others,
          { lang: active.lang, variant: active.variant, ...payload },
        ],
      };
    }),
  };
}

export function isTranslationFilled(
  prayer: Prayer,
  blockId: string,
  col: ActiveVariant,
): boolean {
  const block = findBlock(prayer, blockId);
  return block ? isBlockTranslationFilled(block, col) : false;
}

/** `isTranslationFilled` for a Block already at hand (no lookup by id). */
export function isBlockTranslationFilled(
  block: Block,
  col: ActiveVariant,
): boolean {
  const tr = block.translations.find(
    (t) => t.lang === col.lang && t.variant === col.variant,
  );
  if (!tr) return false;
  if (usesLines(block.kind)) {
    const lines = translationEditorContent(block.kind, tr) as InlineContent[];
    return lines.some((l) => plainText(l).trim().length > 0);
  }
  const text = translationEditorContent(block.kind, tr) as InlineContent;
  return plainText(text).trim().length > 0;
}

/** Rounded, and never 100 before all are filled. */
export function percentFilled(filled: number, total: number): number {
  if (total === 0 || filled === total) return 100;
  return Math.min(99, Math.round((filled / total) * 100));
}

/** True when every declared prayer variant has no content for this block. */
export function isBlockEmptyAcrossVariants(
  prayer: Prayer,
  blockId: string,
  options?: { treatAsEmpty?: ActiveVariant },
): boolean {
  if (!prayer.structure.some((b) => b.id === blockId)) return true;
  const ignore = options?.treatAsEmpty;
  return prayer.variants.every((v) => {
    if (
      ignore &&
      v.lang === ignore.lang &&
      v.variant === ignore.variant
    ) {
      return true;
    }
    return !isTranslationFilled(prayer, blockId, {
      lang: v.lang,
      variant: v.variant,
    });
  });
}

export function fillPercent(
  prayer: Prayer,
  col: ActiveVariant,
): { filled: number; total: number; percent: number } {
  const total = prayer.structure.length;
  if (total === 0) return { filled: 0, total: 0, percent: 100 };
  // One pass. With duplicate ids (invalid drafts) every Block counts as the
  // first Block of its id, as a lookup by id would.
  const filledById = new Map<string, boolean>();
  let filled = 0;
  for (const block of prayer.structure) {
    let isFilled = filledById.get(block.id);
    if (isFilled === undefined) {
      isFilled = isBlockTranslationFilled(block, col);
      filledById.set(block.id, isFilled);
    }
    if (isFilled) filled += 1;
  }
  return {
    filled,
    total,
    percent: percentFilled(filled, total),
  };
}
