/**
 * What the model is still to be asked about an Import draft, and where its
 * answers go. One rule for late answers: a question is about a content (the
 * first language's words, for a speaker the Kind the user gave too, for a pair
 * the words of both sides), and its answer holds for every state of the draft
 * where that content stands, past and future ones included. So an answer is no
 * step of Undo, and it never ends Redo. Where the content stands no more, the
 * question stays open.
 */
import {
  applyImportOps,
  decisionStep,
  chosenKind,
  mayDecide,
  draftBlockSegments,
  draftBlockVisible,
  draftBlockWords,
  draftPairWords,
  firstDraftBatches,
  leaveOutOps,
  speakerForLabel,
  type DecisionBatch,
  type DecisionItem,
  type ImportDraft,
} from "@orthodox-prayer-toolkit/core";
import { sameDraft } from "../importDraft/sameDraft";

/**
 * What is still to be asked is read off the draft: a Block of the sorting whose
 * Kind is still the reader's, a "Label:", a pair, each unless an answer was had
 * for these words. So Undo to words never answered opens the question again.
 */
export type Questions = {
  /** The Blocks a sorting asks about, and their paragraphs: a part cut off one is sorted too. */
  sorting: Set<string>;
  parts: Set<string>;
  /** Answered: `role b3 <words>`, `prefix b3 <words>`, a pair's words. */
  answered: Set<string>;
};

export const noQuestions = (): Questions => ({ sorting: new Set(), parts: new Set(), answered: new Set() });

/** A speaker question follows up on its label's: one question of the Block. */
const keyOf = (batch: DecisionBatch, item: DecisionItem, asked: string) =>
  batch.kind === "pair" ? asked : `${batch.kind === "speaker" ? "prefix" : batch.kind} ${item.block} ${asked}`;

/** The state with this Block shown: a left-out one has its words and takes an answer as any other. */
function withShown(draft: ImportDraft, id: string): ImportDraft {
  const block = draft.blocks.find((b) => b.id === id);
  if (!block || draftBlockVisible(draft, block)) return draft;
  const back = applyImportOps(draft, leaveOutOps(draft, [id], false), { by: "model" });
  return back.ok ? back.draft : draft;
}

/** `made` with everything left out that was so in `was`; what was cut off Block `id` as that one. */
function leftOutAs(made: ImportDraft, was: ImportDraft, id: string): ImportDraft {
  const before = new Map(was.blocks.map((b) => [b.id, b]));
  const blocks = made.blocks.map((b) => {
    const out = (before.get(b.id) ?? before.get(id)!).out;
    if (b.out === out) return b;
    const { out: _, ...rest } = b;
    return out ? { ...rest, out } : rest;
  });
  return { ...made, excluded: was.excluded, excludedBy: was.excludedBy, blocks };
}

/** The content a question is about, as it stands in this state; "" where the Block is gone. */
export function about(draft: ImportDraft, batch: DecisionBatch, item: DecisionItem): string {
  const block = draft.blocks.find((b) => b.id === item.block);
  if (!block) return "";
  const read = withShown(draft, block.id);
  return content(read, read === draft ? block : read.blocks.find((b) => b.id === item.block)!, batch);
}

function content(draft: ImportDraft, block: ImportDraft["blocks"][number], batch: DecisionBatch) {
  if (batch.kind === "pair") {
    return block.content[batch.variant] && block.content[batch.pairWith!] ? draftPairWords(draft, block, batch.pairWith!) : "";
  }
  if (!block.content[batch.variant]) return "";
  const text = draftBlockWords(draft, block, batch.variant);
  return batch.kind === "role" ? text : JSON.stringify([text, chosenKind(block)]);
}

/** The Blocks a sorting begins with. */
export function ask(questions: Questions, draft: ImportDraft): void {
  const blocks = new Map(draft.blocks.map((b) => [b.id, b]));
  for (const batch of firstDraftBatches(draft)) {
    if (batch.kind === "pair") continue;
    for (const item of batch.items) {
      questions.sorting.add(item.block);
      for (const part of draftBlockSegments(blocks.get(item.block)!)) questions.parts.add(part);
    }
  }
}

const sorted = (questions: Questions, block: ImportDraft["blocks"][number]) =>
  questions.sorting.has(block.id) || draftBlockSegments(block).some((part) => questions.parts.has(part));

/** Stop at the first open question for the status bar and Save. */
export function openNow(
  questions: Questions,
  draft: ImportDraft,
  want: { kinds: boolean; pairs: boolean },
  firstOnly = false,
) {
  const result: Array<{ batch: DecisionBatch; item: DecisionItem; key: string; asked: string }> = [];
  if (!want.kinds && (!want.pairs || draft.variants.length < 2)) return result;
  const blocks = new Map(draft.blocks.map((b) => [b.id, b]));
  const right = new Set(draft.right);
  for (const batch of firstDraftBatches(draft)) {
    const pair = batch.kind === "pair";
    if (!(pair ? want.pairs : want.kinds)) continue;
    for (const item of batch.items) {
      const block = blocks.get(item.block)!;
      if (!pair && !sorted(questions, block)) continue;
      if (batch.kind === "role" && !mayDecide(draft, block, { role: true })) continue;
      const asked = content(draft, block, batch);
      if (pair && (!asked || right.has(asked))) continue;
      const key = keyOf(batch, item, asked);
      if (questions.answered.has(key)) continue;
      result.push({ batch, item, key, asked });
      if (firstOnly) return result;
    }
  }
  return result;
}

/** A question the model gave no answer to: not asked for ever. */
export const passOver = (questions: Questions, key: string) => void questions.answered.add(key);

export type Answer = {
  batch: DecisionBatch;
  item: DecisionItem;
  /** {@link about} when it was asked. */
  asked: string;
  probabilities: number[];
  best?: number;
  /** The Block whose text is typed and not yet in the draft. */
  typing: string | null;
};

/**
 * Takes an answer in: it is had for these words where the draft as it is now
 * reads them, and gives the change for every state of the draft (null:
 * none). What someone decided in a state stands there (`decisionStep`).
 */
export function take(questions: Questions, now: ImportDraft, { batch, item, asked, probabilities, typing, best = probabilities.indexOf(Math.max(...probabilities)) }: Answer): ((draft: ImportDraft) => ImportDraft) | null {
  if (!asked) return null;
  const choice = batch.options[best]?.id;

  const key = keyOf(batch, item, asked);
  if (batch.kind === "pair") {
    questions.answered.add(asked);
    // The mark goes by the words: it is there also in states that come to read so.
    if (choice !== "different") return null;
    return (draft) => (draft.doubted?.includes(asked) ? draft : { ...draft, doubted: [...(draft.doubted ?? []), asked] });
  }

  // An unknown label: who speaks is asked next, and that answer closes the question.
  if (batch.kind === "prefix" && choice === "speaker" && !speakerForLabel(item.prefix!.label)) return null;
  const stands = (draft: ImportDraft) => about(draft, batch, item) === asked;
  // Typed into: asked again once the typing is in.
  const typed = typing === item.block;
  if (stands(now) && !typed) questions.answered.add(key);
  // One id for a Block the answer cuts off, in every state.
  const next = now.nextBlock;
  return (draft) => {
    if (!stands(draft) || (typed && draft === now)) return draft;
    const at = { ...draft, nextBlock: Math.max(next, draft.nextBlock) };
    const block = draft.blocks.find((b) => b.id === item.block)!;
    // The answer is about the words: a state with the Block left out gets it too.
    const shown = withShown(at, block.id);
    const step = decisionStep(shown, batch, item, probabilities, best);
    if (!step) return draft;
    const made = applyImportOps(shown, step.ops, step.origin);
    if (!made.ok) return draft;
    const answered = shown === at ? made.draft : leftOutAs(made.draft, at, block.id);
    return sameDraft(answered, at) ? draft : answered;
  };
}
