/** The edit operations of `prayers_edit`: each a pure change of one Prayer. */
import {
  declareKinds,
  isKindPreset,
  isValidKindId,
  isValidSpeakerId,
  keepNotes,
  markRangeAsNote,
  normalizeFormatVersion,
  normalizePrayerVariants,
  normalizeRuns,
  packInline,
  plainText,
  replaceRangeInInline,
  setKindSpeaker,
  setSpeakerLabel,
  toRuns,
  unmarkRange,
  validateForWrite,
  type Block,
  type InlineContent,
  type Prayer,
  type ValidationError,
  type VariantMeta,
} from "@orthodox-prayer-toolkit/core";
import { applyBlockEdits } from "@orthodox-prayer-toolkit/editor/prayerEdit/blockEdits";
import { applyCommittedContent } from "@orthodox-prayer-toolkit/editor/prayerEdit/commitContent";
import { findMatchesInPrayer, replaceAllMatchesInPrayer } from "@orthodox-prayer-toolkit/editor/prayerEdit/findReplace";
import { inlineToLines, mapOffsetToLine } from "@orthodox-prayer-toolkit/editor/prayerEdit/lines";
import { mergeBlocks } from "@orthodox-prayer-toolkit/editor/prayerEdit/mergeBlocks";
import { splitEditorContent } from "@orthodox-prayer-toolkit/editor/prayerEdit/splitContent";
import { createBlockId } from "@orthodox-prayer-toolkit/editor/prayerEdit/structure";
import { translationEditorContent, usesLines } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { patchVariantMeta } from "@orthodox-prayer-toolkit/editor/prayerEdit/variantMeta";
import { addVariant, removeVariant } from "@orthodox-prayer-toolkit/editor/prayerEdit/variants";
import * as s from "./schema";
import { ToolError } from "./tool";
import { cellPlainText, findVariant, parseNewRef, variantRef, VARIANT_HELP } from "./view";

const run = s.object({ t: s.oneOfStrings(["text", "note"]), v: s.string() });
export const inline = s.union([s.string(), s.array(run)], {
  description: 'A string, or runs [{"t":"text","v":"…"},{"t":"note","v":"…"}] when it holds inline notes.',
});

const blockId = s.string({ description: "Block id from prayer_read." });
const variant = s.string({ description: VARIANT_HELP });
const content = {
  text: s.optional(inline),
  lines: s.optional(s.array(inline, { description: "Verse: one entry per line." })),
};

export const editOp = s.tagged("op", {
  set_text: { block: blockId, variant, ...content },
  set_kind: { block: blockId, kind: s.string() },
  set_speaker: { block: blockId, speaker: s.nullable(s.string(), { description: "Speaker id, or null to clear." }) },
  insert_block: {
    after: s.optional(s.nullable(s.string(), { description: "Block to insert after; null = first; omitted = last." })),
    id: s.optional(s.string()),
    kind: s.optional(s.string({ description: 'Default "verse".' })),
    speaker: s.optional(s.string()),
    translations: s.optional(s.array(s.object({ variant, ...content }))),
  },
  delete_block: { block: blockId },
  move_block: { block: blockId, after: s.nullable(s.string(), { description: "Block to move behind; null = first." }) },
  split_block: {
    block: blockId,
    at: s.array(
      s.object({
        variant,
        before: s.optional(s.string({ minLength: 1, description: "Text the new Block starts with; must occur once." })),
        offset: s.optional(s.integer({ min: 0, description: "Or its plain-text offset." })),
      }),
      { min: 1, description: "Where to cut, per Variant. Variants not listed stay in the first Block." },
    ),
    id: s.optional(s.string({ description: "Id of the new second Block." })),
  },
  merge_blocks: {
    block: s.string({ description: "This Block takes over the text of the Block after it." }),
    separator: s.optional(s.string({ description: 'Between the two texts of a non-verse Block; default " ".' })),
  },
  set_note: {
    block: blockId,
    variant,
    match: s.optional(s.string({ minLength: 1, description: "The words to mark; must occur once." })),
    start: s.optional(s.integer({ min: 0 })),
    end: s.optional(s.integer({ min: 0 })),
    remove: s.optional(s.boolean({ description: "Turn the note back into prayer text." })),
  },
  set_details: {
    type: s.optional(s.string({ minLength: 1 })),
    book: s.optional(s.string({ description: '"" removes it.' })),
    occasion: s.optional(s.string({ description: '"" removes it.' })),
    tone: s.optional(s.nullable(s.integer({ min: 1, max: 8 }))),
    description: s.optional(s.string({ description: '"" removes it.' })),
    kinds: s.optional(
      s.array(s.object({ id: s.string(), speaker: s.optional(s.boolean()) }), {
        description: "Declare custom Kinds, or change whether they take a speaker.",
      }),
    ),
  },
  add_variant: {
    variant: s.string({ description: 'The new "lang/variant".' }),
    title: s.string({ minLength: 1 }),
    license: s.optional(s.string({ minLength: 1 })),
    source: s.optional(s.string({ minLength: 1 })),
    rtl: s.optional(s.boolean()),
  },
  update_variant: {
    variant,
    rename: s.optional(s.string({ description: 'New "lang/variant"; its text moves along.' })),
    title: s.optional(s.string({ minLength: 1 })),
    license: s.optional(s.string({ minLength: 1 })),
    source: s.optional(s.string({ minLength: 1 })),
    rtl: s.optional(s.boolean()),
    speakers: s.optional(
      s.record(s.object({ name: s.optional(s.string()), short: s.optional(s.string()) }), {
        description: 'Printed labels per speaker id; "" removes one.',
      }),
    ),
  },
  remove_variant: { variant },
  replace_text: {
    find: s.string({ minLength: 1 }),
    replace: s.string(),
    variant: s.optional(variant),
    block: s.optional(blockId),
    match_case: s.optional(s.boolean({ description: "Default true." })),
    whole_word: s.optional(s.boolean()),
  },
});

export type EditOp = s.Infer<typeof editOp>;
export type Content = { text?: InlineContent; lines?: InlineContent[] };

function indexOfBlock(prayer: Prayer, id: string): number {
  const index = prayer.structure.findIndex((b) => b.id === id);
  if (index === -1) throw new ToolError(`No Block "${id}" in "${prayer.id}"`);
  return index;
}

function normalized(value: InlineContent): InlineContent {
  return packInline(normalizeRuns(toRuns(value))) ?? "";
}

function joined(lines: InlineContent[]): InlineContent {
  return packInline(lines.flatMap((l, i) => [...(i > 0 ? [{ t: "text" as const, v: "\n" }] : []), ...toRuns(l)])) ?? "";
}

/** The given `text` or `lines` in the shape the Kind stores; null = no text. */
function contentFor(kind: string, given: Content): InlineContent | InlineContent[] | null {
  if ((given.text === undefined) === (given.lines === undefined)) {
    throw new ToolError("Give exactly one of text or lines");
  }
  if (usesLines(kind)) {
    const lines = given.lines ?? inlineToLines(given.text!);
    const out = lines.map(normalized).filter((l) => plainText(l).length > 0);
    return out.length > 0 ? out : null;
  }
  const text = normalized(given.text ?? joined(given.lines!));
  return plainText(text).trim().length > 0 ? text : null;
}

/** Put content into a cell; an empty one drops the translation. */
function setCell(prayer: Prayer, block: Block, ref: VariantMeta, value: InlineContent | InlineContent[] | null): Prayer {
  return applyCommittedContent(prayer, block.id, ref, value);
}

function freshId(prayer: Prayer, wanted: string | undefined): string {
  const taken = new Set(prayer.structure.map((b) => b.id));
  if (wanted !== undefined) {
    if (!wanted.trim()) throw new ToolError("A Block id must not be empty");
    if (taken.has(wanted)) throw new ToolError(`Block id "${wanted}" is already used`);
    return wanted;
  }
  let n = prayer.structure.length;
  let id = createBlockId(n);
  while (taken.has(id)) id = createBlockId(++n);
  return id;
}

/** `after`: a Block id, null for the start, undefined for the end. */
function positionAfter(prayer: Prayer, after: string | null | undefined): number {
  if (after === undefined) return prayer.structure.length;
  return after === null ? 0 : indexOfBlock(prayer, after) + 1;
}

function insert(prayer: Prayer, index: number, block: Block): Prayer {
  const structure = [...prayer.structure];
  structure.splice(index, 0, block);
  return { ...prayer, structure };
}

/** The one place `needle` occurs in `text`. */
function onlyIndex(text: string, needle: string): number {
  const first = text.indexOf(needle);
  if (first === -1) throw new ToolError(`"${needle}" is not in the text "${text}"`);
  if (text.indexOf(needle, first + 1) !== -1) {
    throw new ToolError(`"${needle}" occurs more than once; give a longer piece or an offset`);
  }
  return first;
}

/** Drop the blanks a cut leaves at the end of the first part or the start of the second. */
function trimEdge(value: InlineContent | InlineContent[] | null, lineMode: boolean, edge: "start" | "end") {
  if (value === null) return null;
  const trim = (line: InlineContent): InlineContent => {
    const text = plainText(line);
    const blanks = text.length - (edge === "end" ? text.trimEnd() : text.trimStart()).length;
    if (blanks === 0) return line;
    return edge === "end"
      ? replaceRangeInInline(line, text.length - blanks, text.length, "")
      : replaceRangeInInline(line, 0, blanks, "");
  };
  if (!lineMode) return trim(value as InlineContent);
  const lines = [...(value as InlineContent[])];
  const at = edge === "end" ? lines.length - 1 : 0;
  lines[at] = trim(lines[at]!);
  return lines;
}

function splitBlockAt(prayer: Prayer, op: Extract<EditOp, { op: "split_block" }>): Prayer {
  const index = indexOfBlock(prayer, op.block);
  const block = prayer.structure[index]!;
  const lineMode = usesLines(block.kind);
  const newId = freshId(prayer, op.id);
  let next = insert(prayer, index + 1, { id: newId, kind: block.kind, translations: [] });
  for (const cut of op.at) {
    const ref = findVariant(prayer, cut.variant);
    const text = cellPlainText(block, ref);
    if ((cut.before === undefined) === (cut.offset === undefined)) {
      throw new ToolError("Give exactly one of before or offset");
    }
    const offset = cut.offset ?? onlyIndex(text, cut.before!);
    if (offset <= 0 || offset >= text.length) {
      throw new ToolError(`A cut at ${offset} would leave an empty Block (the text has ${text.length} characters)`);
    }
    const tr = block.translations.find((t) => t.lang === ref.lang && t.variant === ref.variant);
    const parts = splitEditorContent(translationEditorContent(block.kind, tr), offset, offset, lineMode);
    next = setCell(next, block, ref, trimEdge(parts.before, lineMode, "end"));
    next = setCell(next, next.structure[index + 1]!, ref, trimEdge(parts.after, lineMode, "start"));
  }
  return next;
}

function mergeWithNext(prayer: Prayer, op: Extract<EditOp, { op: "merge_blocks" }>): Prayer {
  const index = indexOfBlock(prayer, op.block);
  const upper = prayer.structure[index]!;
  const lower = prayer.structure[index + 1];
  if (!lower) throw new ToolError(`"${op.block}" is the last Block; there is nothing to merge into it`);
  let next = prayer;
  // Text Kinds join with nothing between them; an agent means two sentences. A
  // separator it gives holds for every language, as given.
  if (!usesLines(upper.kind)) {
    for (const ref of prayer.variants) {
      const head = cellPlainText(upper, ref);
      const tail = cellPlainText(lower, ref);
      if (!head || !tail || (op.separator === undefined && (/\s$/.test(head) || /^\s/.test(tail)))) continue;
      const tr = next.structure[index]!.translations.find((t) => t.lang === ref.lang && t.variant === ref.variant);
      const runs = toRuns(translationEditorContent(upper.kind, tr) as InlineContent);
      const separator = { t: "text" as const, v: op.separator ?? " " };
      next = setCell(next, upper, ref, packInline([...runs, separator]));
    }
  }
  const merged = mergeBlocks(next, index, "upper", prayer.variants[0]!, op.separator === undefined);
  return merged ? merged.prayer : next;
}

function setNote(prayer: Prayer, op: Extract<EditOp, { op: "set_note" }>): Prayer {
  const block = prayer.structure[indexOfBlock(prayer, op.block)]!;
  const ref = findVariant(prayer, op.variant);
  const plain = cellPlainText(block, ref);
  let start = op.start;
  let end = op.end;
  if (op.match !== undefined) {
    start = onlyIndex(plain, op.match);
    end = start + op.match.length;
  }
  if (start === undefined || end === undefined || end <= start || end > plain.length) {
    throw new ToolError(`Give match, or start < end within the ${plain.length} characters of the text`);
  }
  const mark = op.remove ? unmarkRange : markRangeAsNote;
  const tr = block.translations.find((t) => t.lang === ref.lang && t.variant === ref.variant);
  const current = translationEditorContent(block.kind, tr);
  if (!usesLines(block.kind)) return setCell(prayer, block, ref, mark(current as InlineContent, start, end));
  const lines = [...(current as InlineContent[])];
  const from = mapOffsetToLine(lines, start);
  const to = mapOffsetToLine(lines, end);
  if (from.lineIndex !== to.lineIndex) throw new ToolError("A note cannot run over several verse lines");
  lines[from.lineIndex] = mark(lines[from.lineIndex]!, from.local, to.local);
  return setCell(prayer, block, ref, lines);
}

function setDetails(prayer: Prayer, op: Extract<EditOp, { op: "set_details" }>): Prayer {
  const next: Prayer = { ...prayer };
  if (op.type !== undefined) next.type = op.type;
  for (const key of ["book", "occasion", "description"] as const) {
    const value = op[key];
    if (value === undefined) continue;
    if (value.trim()) next[key] = value.trim();
    else delete next[key];
  }
  if (op.tone !== undefined) {
    if (op.tone === null) delete next.tone;
    else next.tone = op.tone;
  }
  let out = next;
  for (const def of op.kinds ?? []) {
    if (!isValidKindId(def.id) || isKindPreset(def.id)) {
      throw new ToolError(`"${def.id}" cannot be a custom Kind (letter first, then letters, digits, _ or -; not a preset)`);
    }
    out = declareKinds(out, [def.speaker ? { id: def.id, speaker: true } : { id: def.id }]);
    if (def.speaker !== undefined) out = setKindSpeaker(out, def.id, def.speaker);
  }
  return JSON.stringify(out) === JSON.stringify(prayer) ? prayer : out;
}

function updateVariant(prayer: Prayer, op: Extract<EditOp, { op: "update_variant" }>): Prayer {
  const current = findVariant(prayer, op.variant);
  const patch: Partial<VariantMeta> = {};
  if (op.rename !== undefined) {
    const ref = parseNewRef(op.rename);
    if (variantRef(ref) !== variantRef(current) && prayer.variants.some((v) => variantRef(v) === variantRef(ref))) {
      throw new ToolError(`Variant "${op.rename}" exists already`);
    }
    Object.assign(patch, ref);
  }
  for (const key of ["title", "license", "source", "rtl"] as const) {
    if (op[key] !== undefined) Object.assign(patch, { [key]: op[key] });
  }
  let next = patchVariantMeta(prayer, prayer.variants.indexOf(current), patch);
  const ref = { ...current, ...(op.rename !== undefined ? parseNewRef(op.rename) : {}) };
  for (const [id, label] of Object.entries(op.speakers ?? {})) {
    if (!isValidSpeakerId(id)) throw new ToolError(`Invalid speaker id "${id}"`);
    next = setSpeakerLabel(next, ref, id, label);
  }
  return next;
}

function replaceText(prayer: Prayer, op: Extract<EditOp, { op: "replace_text" }>): Prayer {
  const refs = op.variant === undefined ? prayer.variants : [findVariant(prayer, op.variant)];
  if (op.block !== undefined) indexOfBlock(prayer, op.block);
  const matches = findMatchesInPrayer(prayer, refs, op.find, {
    matchCase: op.match_case ?? true,
    wholeWord: op.whole_word ?? false,
  }).filter((m) => op.block === undefined || m.blockId === op.block);
  if (matches.length === 0) throw new ToolError(`"${op.find}" was not found`);
  return replaceAllMatchesInPrayer(prayer, matches, op.replace);
}

export function applyOp(prayer: Prayer, op: EditOp): Prayer {
  switch (op.op) {
    case "set_text": {
      const block = prayer.structure[indexOfBlock(prayer, op.block)]!;
      const ref = findVariant(prayer, op.variant);
      let content = contentFor(block.kind, op);
      // Plain words say nothing about notes: those on words that stay, stay.
      if (content !== null && [op.text ?? "", ...(op.lines ?? [])].every((c) => typeof c === "string")) {
        const tr = block.translations.find((t) => t.lang === ref.lang && t.variant === ref.variant);
        content = keepNotes(tr && translationEditorContent(block.kind, tr), content);
      }
      return setCell(prayer, block, ref, content);
    }
    case "set_kind":
      return applyBlockEdits(prayer, [{ block: op.block, kind: op.kind }]);
    case "set_speaker":
      return applyBlockEdits(prayer, [{ block: op.block, speaker: op.speaker }]);
    case "insert_block": {
      const id = freshId(prayer, op.id);
      const index = positionAfter(prayer, op.after);
      let next = insert(prayer, index, { id, kind: "verse", translations: [] });
      if (op.kind !== undefined) next = applyBlockEdits(next, [{ block: id, kind: op.kind }]);
      if (op.speaker !== undefined) next = applyBlockEdits(next, [{ block: id, speaker: op.speaker }]);
      for (const tr of op.translations ?? []) {
        const block = next.structure[index]!;
        next = setCell(next, block, findVariant(prayer, tr.variant), contentFor(block.kind, tr));
      }
      return next;
    }
    case "delete_block": {
      const index = indexOfBlock(prayer, op.block);
      return { ...prayer, structure: prayer.structure.filter((_, i) => i !== index) };
    }
    case "move_block": {
      if (op.after === op.block) throw new ToolError("A Block cannot move behind itself");
      const index = indexOfBlock(prayer, op.block);
      const without = { ...prayer, structure: prayer.structure.filter((_, i) => i !== index) };
      const target = positionAfter(without, op.after);
      return target === index ? prayer : insert(without, target, prayer.structure[index]!);
    }
    case "split_block":
      return splitBlockAt(prayer, op);
    case "merge_blocks":
      return mergeWithNext(prayer, op);
    case "set_note":
      return setNote(prayer, op);
    case "set_details":
      return setDetails(prayer, op);
    case "add_variant": {
      const ref = parseNewRef(op.variant);
      const next = addVariant(prayer, {
        ...ref,
        title: op.title,
        license: op.license ?? "unknown",
        source: op.source ?? "draft",
        ...(op.rtl ? { rtl: true } : {}),
      });
      if (next === prayer) throw new ToolError(`Variant "${op.variant}" exists already`);
      return next;
    }
    case "update_variant":
      return updateVariant(prayer, op);
    case "remove_variant": {
      const next = removeVariant(prayer, findVariant(prayer, op.variant));
      if (next === prayer) throw new ToolError("A Prayer keeps at least one Variant");
      return next;
    }
    case "replace_text":
      return replaceText(prayer, op);
  }
}

/** Errors `after` has that `before` had not (Block ids, not positions, compared). */
export function newErrors(before: Prayer, after: Prayer): ValidationError[] {
  const errorsOf = (prayer: Prayer) => {
    const result = validateForWrite(prayer);
    return result.ok ? [] : result.errors;
  };
  const key = (prayer: Prayer, e: ValidationError) =>
    `${e.path.replace(/^\/structure\/(\d+)/, (_, i) => `/block:${prayer.structure[Number(i)]?.id}`)}|${e.message}`;
  const had = new Set(errorsOf(before).map((e) => key(before, e)));
  return errorsOf(after).filter((e) => !had.has(key(after, e)));
}

/**
 * All operations, in order, or none. Returns the same Prayer when they change
 * nothing; throws when the result would break a rule it did not break before.
 */
export function applyOps(prayer: Prayer, ops: readonly EditOp[]): Prayer {
  let next = prayer;
  ops.forEach((op, i) => {
    try {
      next = applyOp(next, op);
    } catch (error) {
      throw new ToolError(`ops[${i}] (${op.op}): ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  if (next === prayer) return prayer;
  const tidy = normalizeFormatVersion(normalizePrayerVariants(next));
  const broken = newErrors(prayer, tidy);
  if (broken.length > 0) {
    throw new ToolError(`The result would not be a valid Prayer: ${broken.map((e) => `${e.path} ${e.message}`).join("; ")}`);
  }
  return tidy;
}
