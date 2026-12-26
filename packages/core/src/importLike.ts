/**
 * Which Blocks of an Import draft are "like" one another, and what a change
 * made by hand to one of them suggests for the rest. One notion for both
 * "All N like it" and the suggestion beside a changed Block.
 *
 * It only compares (look, punctuation, repeated text), so it works in every
 * language: no word is ever looked up in a list.
 */
import { draftChanges, type DraftChange } from "./importChanges.js";
import {
  draftBlockContent,
  draftBlockPlainText,
  leaveOutOps,
  mayDecide,
  draftBlockSegments,
  draftBlockVisible,
  type DraftBlock,
  type ImportDraft,
  type ImportOp,
} from "./importDraft.js";
import { labelPrefixEnd } from "./importDecisions.js";
import type { SourceSegment } from "./importSource.js";
import { kindAllowsSpeaker } from "./kinds.js";
import { lookKey } from "./libraryMemory.js";
import { toRuns } from "./textRuns.js";

// --- Likeness -------------------------------------------------------------

type Like = {
  /** Source and look: what an inline annotation is compared within. */
  look: string;
  /** `look` and the structure. */
  key: string;
  /** Something sets these Blocks apart from the plain body text. */
  distinct: boolean;
};

type LikeIndex = {
  byBlock: Map<string, Like>;
  byKey: Map<string, DraftBlock[]>;
  visible: Set<string>;
};

// Drafts are immutable: one index per draft object.
const indexes = new WeakMap<ImportDraft, LikeIndex>();

/** A Block's text as its Source has it, also while it is left out. */
function ownText(block: DraftBlock, variant: string, segments: ReadonlyMap<string, SourceSegment>): string {
  const spans = block.content[variant] ?? Object.values(block.content)[0] ?? [];
  return spans
    .map((s) => ("seg" in s ? (segments.get(s.seg)?.text.slice(s.start, s.end) ?? "") : s.text))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A printed "Label:" as a form: case and numbers do not count. */
function labelForm(text: string): string {
  const end = labelPrefixEnd(text);
  if (end === 0) return "";
  return text.slice(0, end).replace(/\s*:\s*$/, "").toLowerCase().replace(/\d+/g, "#");
}

/** The label at the start of a Block, also one the first draft has cut off already. */
function blockLabel(block: DraftBlock, variant: string, segments: ReadonlyMap<string, SourceSegment>, text: string): string {
  const first = block.content[variant]?.find((s) => "seg" in s);
  if (first && "seg" in first) {
    const whole = segments.get(first.seg)?.text.trimStart() ?? "";
    const form = labelForm(whole.replace(/\s+/g, " "));
    if (form && first.start <= labelPrefixEnd(whole)) return form;
  }
  return labelForm(text);
}

const BRACKETS: ReadonlyArray<readonly [string, string]> = [
  ["(", ")"],
  ["[", "]"],
];

/** What the punctuation and the case of a line say about it. */
function shape(text: string): string {
  const out: string[] = [];
  const core = text.replace(/[.:;,!]+$/, "");
  for (const [open, close] of BRACKETS) if (core.startsWith(open) && core.endsWith(close)) out.push(open + close);
  if (text.endsWith(":")) out.push("colon");
  if (/\p{Lu}.*\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text)) out.push("caps");
  if (/^\d{1,3}[.)]/.test(text)) out.push("number");
  return out.join(" ");
}

/** A line that may come back word for word, as a refrain does. */
const refrainOf = (text: string) => text.toLowerCase().replace(/[\s.,;:!·]+$/u, "");

function likeIndex(draft: ImportDraft): LikeIndex {
  const known = indexes.get(draft);
  if (known) return known;
  const segments = new Map<string, SourceSegment>();
  const sourceOf = new Map<string, string>();
  const looks = new WeakMap<SourceSegment, string>();
  const lookFor = (segment: SourceSegment) => {
    let key = looks.get(segment);
    if (key === undefined) looks.set(segment, (key = lookKey(segment.look)));
    return key;
  };
  /** The look most of a Source's text has: its body text. */
  const body = new Map<string, string>();
  for (const source of draft.sources) {
    const chars = new Map<string, number>();
    for (const segment of source.segments) {
      segments.set(segment.id, segment);
      sourceOf.set(segment.id, source.id);
      chars.set(lookFor(segment), (chars.get(lookFor(segment)) ?? 0) + segment.text.length);
    }
    let best = "";
    let most = -1;
    for (const [key, n] of chars) if (n > most) [best, most] = [key, n];
    body.set(source.id, best);
  }

  const main = draft.variants[0]!.key;
  const visible = new Set(draft.blocks.filter((b) => draftBlockVisible(draft, b)).map((b) => b.id));
  const texts = draft.blocks.map((b) => ownText(b, main, segments));
  const refrains = new Map<string, number>();
  draft.blocks.forEach((b, i) => {
    if (!visible.has(b.id)) return;
    const line = refrainOf(texts[i]!);
    if (line) refrains.set(line, (refrains.get(line) ?? 0) + 1);
  });
  // The next visible Block's text, for every position.
  const following: string[] = new Array(draft.blocks.length);
  for (let i = draft.blocks.length - 1, next = ""; i >= 0; i--) {
    following[i] = next;
    if (visible.has(draft.blocks[i]!.id)) next = refrainOf(texts[i]!);
  }

  const byBlock = new Map<string, Like>();
  const byKey = new Map<string, DraftBlock[]>();
  draft.blocks.forEach((block, i) => {
    const seg = draftBlockSegments(block)[0];
    const segment = seg === undefined ? undefined : segments.get(seg);
    if (!segment || !texts[i]) return;
    const source = sourceOf.get(segment.id)!;
    const look = lookFor(segment);
    const distinctLook = look !== body.get(source);
    const label = blockLabel(block, main, segments, texts[i]!);
    let structure = label ? `label ${label}` : "";
    // Without a label and in the body's look, only the shape of the line and
    // its place among repeated lines can tell it apart.
    if (!label && !distinctLook) {
      const own = refrainOf(texts[i]!);
      const place =
        (refrains.get(own) ?? 0) > 1 ? `is ${own}` : (refrains.get(following[i]!) ?? 0) > 1 ? `before ${following[i]}` : "";
      structure = [shape(texts[i]!), place].filter(Boolean).join("\u0001");
    }
    const lookIn = `${source}\u0000${look}`;
    const key = `${lookIn}\u0000${structure}`;
    byBlock.set(block.id, { look: lookIn, key, distinct: distinctLook || structure !== "" });
    const list = byKey.get(key);
    if (list) list.push(block);
    else byKey.set(key, [block]);
  });
  const index = { byBlock, byKey, visible };
  indexes.set(draft, index);
  return index;
}

/**
 * The visible Blocks like this one, itself among them, in order: what "All N
 * like it" changes. Only the Block itself when nothing is comparable (plain
 * pasted text with no look and no structure).
 */
export function likeBlocks(draft: ImportDraft, blockId: string): string[] {
  const index = likeIndex(draft);
  const like = index.byBlock.get(blockId);
  // With neither a look nor any structure, "like it" would mean "everything".
  if (!like || like.key.endsWith("\u0000\u0000")) return [blockId];
  return index.byKey.get(like.key)!.flatMap((b) => (index.visible.has(b.id) ? [b.id] : []));
}

// --- What a hand did ------------------------------------------------------

/** One change to one Block, made by the user. */
export type HandEdit =
  | { what: "kind"; block: string; kind: string }
  | { what: "speaker"; block: string; speaker: string }
  | { what: "leaveOut"; block: string }
  | { what: "restore"; block: string }
  /** The printed "Label:" was taken off the start. */
  | { what: "label"; block: string; variant: string; label: string }
  /** A passage became an inline annotation, or stopped being one. */
  | { what: "note"; block: string; variant: string; passage: string; note: boolean };

function noteFlags(draft: ImportDraft, block: DraftBlock, variant: string): boolean[] {
  const content = draftBlockContent(draft, block, variant);
  if (!content) return [];
  const flags: boolean[] = [];
  const lines = "lines" in content ? content.lines : [content.text];
  lines.forEach((line, i) => {
    if (i > 0) flags.push(false);
    for (const run of toRuns(line)) {
      for (let k = 0; k < run.v.length; k++) flags.push(run.t === "note");
    }
  });
  return flags;
}

function noteEdit(before: ImportDraft, after: ImportDraft, id: string, variant: string): HandEdit | null {
  const old = noteFlags(before, before.blocks.find((b) => b.id === id)!, variant);
  const block = after.blocks.find((b) => b.id === id)!;
  const now = noteFlags(after, block, variant);
  const changed = now.flatMap((flag, i) => (flag === (old[i] ?? false) ? [] : [i]));
  if (changed.length === 0) return null;
  const note = now[changed[0]!]!;
  if (changed.some((i) => now[i] !== note)) return null;
  const passage = draftBlockPlainText(after, block, variant).slice(changed[0]!, changed.at(-1)! + 1).trim();
  return passage ? { what: "note", block: id, variant, passage, note } : null;
}

/**
 * The single change between two states of a draft, when it is one a hand makes
 * to one Block. Null for anything else: several Blocks, typing, splits.
 */
export function handEdit(before: ImportDraft, after: ImportDraft, changes = draftChanges(before, after)): HandEdit | null {
  const block = changes[0]?.block;
  if (block === undefined || changes.some((c) => c.block !== block)) return null;
  const of = <W extends DraftChange["what"]>(what: W) =>
    changes.find((c): c is Extract<DraftChange, { what: W }> => c.what === what);
  if (of("added") || of("removed")) return null;
  if (of("excluded")) return { what: "leaveOut", block };
  if (of("included")) return { what: "restore", block };
  const kind = of("kind");
  // A Kind that takes no speaker drops it with the same change.
  if (kind) return { what: "kind", block, kind: kind.to };
  const speaker = of("speaker");
  if (speaker) return changes.length === 1 && speaker.to ? { what: "speaker", block, speaker: speaker.to } : null;
  if (changes.length !== 1) return null;
  const note = of("note");
  if (note) return noteEdit(before, after, block, note.variant);
  const text = of("text");
  if (!text) return null;
  const end = labelPrefixEnd(text.from);
  if (end === 0 || text.from.slice(end).trim() !== text.to.trim()) return null;
  return { what: "label", block, variant: text.variant, label: labelForm(text.from) };
}

// --- The suggestion -------------------------------------------------------

/** What of a Block the user has decided by hand. (Typing decides nothing.) */
export type Decided = "kind" | "speaker" | "shown" | "note";

/** After this many dismissed suggestions a draft offers no more. */
export const SUGGESTIONS_END_AFTER = 3;

export type SuggestionLimits = {
  /** Block id → what the user decided there. */
  decided: ReadonlyMap<string, ReadonlySet<Decided>>;
  /** Keys of the suggestions the user turned down. */
  dismissed: readonly string[];
};

export type ImportSuggestion = {
  /** This kind of change in this context: a dismissal holds for it. */
  key: string;
  /** The Block that was changed; the suggestion is shown there. */
  block: string;
  /** The Blocks it would change (at least two). */
  targets: string[];
  /** One step for all of them. */
  ops: ImportOp[];
  edit: HandEdit;
};

const DECIDED_BY: Partial<Record<DraftChange["what"], Decided>> = {
  kind: "kind",
  speaker: "speaker",
  excluded: "shown",
  included: "shown",
  note: "note",
};

/** `decided` with what these changes of the user's decide. */
export function decidedBy(
  decided: SuggestionLimits["decided"],
  changes: readonly DraftChange[],
): SuggestionLimits["decided"] {
  let next: Map<string, ReadonlySet<Decided>> | null = null;
  for (const change of changes) {
    const what = DECIDED_BY[change.what];
    if (!what) continue;
    next ??= new Map(decided);
    next.set(change.block, new Set([...(next.get(change.block) ?? []), what]));
  }
  return next ?? decided;
}

/** Whole bracketed passages of the same kind of bracket, or the very same words. */
function passagesLike(text: string, passage: string): Array<{ start: number; end: number }> {
  const pair = BRACKETS.find(([open, close]) => passage.startsWith(open) && passage.replace(/[.:;,]+$/, "").endsWith(close));
  if (pair) {
    const [open, close] = pair.map((c) => `\\${c}`);
    const found = new RegExp(`${open}[^${open}${close}\\n]{1,80}${close}`, "g");
    return [...text.matchAll(found)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  }
  const out: Array<{ start: number; end: number }> = [];
  for (let at = text.indexOf(passage); at >= 0; at = text.indexOf(passage, at + passage.length)) {
    out.push({ start: at, end: at + passage.length });
  }
  return out;
}

/**
 * What to offer after the user changed one Block: the same for the other
 * Blocks in its context (as `before` the change had it) that the user has not
 * decided and that would change in `now`. Null for fewer than two, for a
 * context the user turned down, and once three were turned down.
 */
export function suggestLike(
  before: ImportDraft,
  now: ImportDraft,
  edit: HandEdit,
  limits: SuggestionLimits,
): ImportSuggestion | null {
  if (limits.dismissed.length >= SUGGESTIONS_END_AFTER) return null;
  const index = likeIndex(before);
  const like = index.byBlock.get(edit.block);
  if (!like) return null;
  let key: string;
  let context: DraftBlock[];
  if (edit.what === "note") {
    // An annotation is about a passage, not the line around it.
    key = `note ${edit.note} ${like.look} ${BRACKETS.find(([open]) => edit.passage.startsWith(open))?.[0] ?? edit.passage}`;
    context = before.blocks.filter((b) => index.byBlock.get(b.id)?.look === like.look);
  } else {
    if (!like.distinct) return null;
    key = `${edit.what} ${like.key}`;
    context = index.byKey.get(like.key)!;
  }
  if (limits.dismissed.includes(key)) return null;

  const current = new Map(now.blocks.map((b) => [b.id, b] as const));
  const open = (b: DraftBlock, what: Decided) => mayDecide(now, b, { offer: what }) && !limits.decided.get(b.id)?.has(what);
  const targets: string[] = [];
  const ops: ImportOp[] = [];
  const add = (id: string, ...own: ImportOp[]) => {
    targets.push(id);
    ops.push(...own);
  };
  for (const { id } of context) {
    const block = current.get(id);
    if (!block || id === edit.block) continue;
    const visible = draftBlockVisible(now, block);
    switch (edit.what) {
      case "kind":
        if (visible && block.kind !== edit.kind && open(block, "kind")) {
          add(id, { op: "setKind", target: { block: id }, kind: edit.kind });
        }
        break;
      case "speaker":
        if (
          visible &&
          block.speaker !== edit.speaker &&
          kindAllowsSpeaker(block.kind, now) &&
          open(block, "speaker")
        ) {
          add(id, { op: "setSpeaker", block: id, speaker: edit.speaker });
        }
        break;
      case "leaveOut":
        if (visible && open(block, "shown")) add(id, ...leaveOutOps(now, [id], true));
        break;
      case "restore": {
        if (visible || !open(block, "shown")) break;
        add(id, ...leaveOutOps(now, [id], false));
        break;
      }
      case "label": {
        if (!visible) break;
        const text = draftBlockPlainText(now, block, edit.variant);
        const end = labelPrefixEnd(text);
        if (end > 0 && labelForm(text) === edit.label && end < text.length) {
          add(id, { op: "removeText", block: id, variant: edit.variant, start: 0, end });
        }
        break;
      }
      case "note": {
        if (!visible || !open(block, "note")) break;
        const text = draftBlockPlainText(now, block, edit.variant);
        const flags = noteFlags(now, block, edit.variant);
        const own = passagesLike(text, edit.passage)
          .filter(({ start, end }) => flags.slice(start, end).some((flag) => flag !== edit.note))
          .map((range): ImportOp => ({ op: "setNote", block: id, variant: edit.variant, note: edit.note, ...range }));
        if (own.length > 0) add(id, ...own);
        break;
      }
    }
  }
  return targets.length < 2 ? null : { key, block: edit.block, targets, ops, edit };
}
