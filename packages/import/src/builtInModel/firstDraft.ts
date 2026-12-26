import {
  decisionPrompts,
  applyImportOps,
  draftOrigin,
  MEMORY_ORIGIN,
  memoryRuleSteps,
  readerRuleOps,
  speakerBatch,
  withMemory,
  type DecisionBatch,
  type DecisionItem,
  type DecisionKind,
  type ImportDraft,
  type ImportOp,
  type ImportOrigin,
  type LibraryMemory,
} from "@orthodox-prayer-toolkit/core";
import { about, ask as beginSorting, noQuestions, openNow, take, type Questions } from "./questions";
import type { DecisionRuntime } from "./decisionRuntime";

export type FirstDraftProgress = {
  done: number;
  total: number;
  /** Block the model is deciding about next. */
  pending: string | null;
};

/**
 * The reader's fixed rules before any model (known speaker labels, bracketed
 * instructions; see `readerRuleOps`), with origin "reader". Returns whether
 * they changed anything.
 */
export function applyReaderRules(
  draft: ImportDraft,
  apply: (ops: ImportOp[], origin: ImportOrigin) => void,
): boolean {
  const ops = readerRuleOps(draft);
  // Confidence marks a fixed rule's decision (a correction of it is learned), unlike the plain reading.
  if (ops.length > 0) apply(ops, { by: "reader", confidence: 1 });
  return ops.length > 0;
}

/**
 * Library memory's fixed rules on the live draft (same origin + look as a
 * correction): applied before the model, with origin "memory". Returns how
 * many blocks they decided.
 */
export function applyMemoryRules(
  draft: ImportDraft,
  memory: LibraryMemory,
  apply: (ops: ImportOp[], origin: ImportOrigin) => void,
): number {
  const steps = memoryRuleSteps(draft, memory);
  for (const step of steps) apply(step.ops, MEMORY_ORIGIN);
  return steps.length;
}

/**
 * The Built-in model's first draft: asks the first-draft Decisions in order
 * (roles, "Label:" starts, unknown speakers, language pairs) and applies each
 * answer at once against the draft as it is then, so the user can keep
 * editing; their own decisions win (see `decisionStep`).
 */
export async function runFirstDraft(options: {
  draft: ImportDraft;
  runtime: DecisionRuntime;
  /** The live draft; null when the import was closed. */
  current: () => ImportDraft | null;
  amend: (change: (state: ImportDraft) => ImportDraft) => void;
  questions?: Questions;
  typing?: () => string | null;
  onProgress?: (progress: FirstDraftProgress) => void;
  signal: AbortSignal;
  /** Ask only these questions (e.g. ["pair"] after adding a language). */
  only?: DecisionKind[];
  /** Just these of the questions. */
  round?: ReturnType<typeof openNow>;
  /**
   * Library memory: its fixed rules decide first (see {@link applyMemoryRules}
   * — the caller applies them), its hints and similar examples go into every
   * Decision.
   */
  memory?: LibraryMemory;
  /** Apply the reader's fixed rules first (default; off when the caller did, see {@link applyReaderRules}). */
  readerRules?: boolean;
  /** Items per prompt (measurement only; the app keeps the default). */
  perPrompt?: number;
  /** Every answer with its probabilities, in option order (measurement only). */
  onAnswer?: (batch: DecisionBatch, item: DecisionItem, probabilities: number[]) => void;
}): Promise<void> {
  const { runtime, current, amend, onProgress, signal, only, memory } = options;
  if (options.readerRules !== false && !only) {
    const start = current() ?? options.draft;
    applyReaderRules(start, (ops, origin) => amend((state) => {
      const result = applyImportOps(state, ops, origin);
      return result.ok ? result.draft : state;
    }));
  }
  const draft = current() ?? options.draft;
  const questions = options.questions ?? noQuestions();
  const origin = draftOrigin(draft);
  // Pairs alone are asked after a language was added: that one, the last.
  const added = only?.join() === "pair" ? draft.variants.at(-1)!.key : undefined;
  if (!options.round && !added) beginSorting(questions, draft);
  const round = options.round ?? openNow(questions, draft, { kinds: !added, pairs: true });
  const grouped = new Map<DecisionBatch, DecisionItem[]>();
  const asked = new Map<DecisionItem, string>();
  for (const { batch, item, asked: words } of round) {
    if ((only && !only.includes(batch.kind)) || (added && batch.pairWith !== added)) continue;
    if (!grouped.has(batch)) grouped.set(batch, []);
    grouped.get(batch)!.push(item);
    asked.set(item, words);
  }
  const batches = [...grouped].map(([batch, items]) => ({ ...batch, items }))
    .filter((b) => b.items.length > 0)
    .map((b) => (memory ? withMemory(b, memory, origin) : b));
  let total = batches.reduce((n, b) => n + b.items.length, 0);
  let done = 0;

  async function ask(batch: DecisionBatch, onAnswer?: (item: DecisionItem, choice: string) => void) {
    for (const prompt of decisionPrompts(batch, options.perPrompt ?? 40)) {
      if (signal.aborted) return;
      onProgress?.({ done, total, pending: batch.items[prompt.first]?.block ?? null });
      await runtime.decide(
        batch,
        prompt,
        (index, probabilities) => {
          const now = current();
          const item = batch.items[index];
          if (!now || !item || signal.aborted) return;
          const best = probabilities.indexOf(Math.max(...probabilities));
          const change = take(questions, now, {
            batch, item, asked: asked.get(item) ?? about(draft, batch, item), probabilities, best, typing: options.typing?.() ?? null,
          });
          if (change) amend(change);
          options.onAnswer?.(batch, item, probabilities);
          onAnswer?.(item, batch.options[best]!.id);
          done += 1;
          onProgress?.({ done, total, pending: batch.items[index + 1]?.block ?? null });
        },
        signal,
      );
    }
  }

  for (const batch of batches) {
    if (signal.aborted) return;
    if (batch.kind !== "prefix") {
      await ask(batch);
      continue;
    }
    const speakers: DecisionItem[] = [];
    await ask(batch, (item, choice) => {
      if (choice === "speaker") speakers.push(item);
    });
    const found = speakerBatch(batch, speakers);
    const follow = found && memory ? withMemory(found, memory, origin) : found;
    if (follow && !signal.aborted) {
      total += follow.items.length;
      await ask(follow);
    }
  }
}
