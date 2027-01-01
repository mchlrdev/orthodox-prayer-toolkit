import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyImportOps,
  type DecisionBatch,
  type DecisionItem,
  type DecisionKind,
  type ImportDraft,
  type ImportOp,
  type ImportOrigin,
  type LibraryMemory,
} from "@orthodox-prayer-toolkit/core";
import { getImportApi } from "../host";
import type { useImportDraft } from "../importDraft/useImportDraft";
import { builtInModelRuntime, type DecisionRuntime } from "./decisionRuntime";
import { applyMemoryRules, applyReaderRules, runFirstDraft, type FirstDraftProgress } from "./firstDraft";
import { sameDraft } from "../importDraft/sameDraft";
import { ask, noQuestions, openNow, passOver } from "./questions";

export type FirstDraft = {
  /** While a sorting asks (not while pairs are checked again on the side). */
  progress: FirstDraftProgress | null;
  error: string | null;
  /** Sort the open Import draft; rejects when no model is installed. */
  start: (options?: { only?: DecisionKind[] }) => Promise<void>;
  /**
   * After the user loads a Source: Library memory's fixed rules, then the
   * model when one is there; never throws. Resolves once `progress` says
   * whether the model runs.
   */
  startIfAvailable: (options?: { only?: DecisionKind[] }) => Promise<void>;
  /** "Pair in order from here on": done at once, as by hand; the new pairs are then checked. */
  pairInOrder: (op: Extract<ImportOp, { op: "pairInOrder" }>) => void;
  stop: () => void;
  /** Something the user stopped is still open, and `resume` goes on with it. */
  stopped: boolean;
  /** Nothing is asked while Save is open; `unpause` goes on. */
  pause: () => void;
  unpause: () => void;
  /** Goes on after an error, or after Stop. */
  resume: () => void;
  dismissError: () => void;
  /** Some Kind or speaker of the sorting is still open. */
  unsorted: boolean;
  /** Some pair of the draft has not been checked by the model. */
  unchecked: boolean;
  /** …and is being checked on the side (a sorting that runs says so itself). */
  checking: boolean;
};

/** The Built-in model when installed, else null. */
export async function availableRuntime(): Promise<DecisionRuntime | null> {
  const status = await getImportApi().getModelStatus();
  return status.state === "installed" ? builtInModelRuntime() : null;
}

const NO_MODEL = "Download the Built-in model to sort.";

/** What saving now would leave open, in a line; null when nothing. */
export const unfinishedNote = ({ unsorted, unchecked }: Pick<FirstDraft, "unsorted" | "unchecked">): string | null =>
  unsorted && unchecked
    ? "Sorting and pair checks are not finished."
    : unsorted
      ? "Sorting is not finished."
      : unchecked
        ? "Pairs are not checked yet."
        : null;

/**
 * The Reader's fixed rules and Library memory's on one state of a draft; the
 * same draft where they have nothing to do. Blocks they cut get ids from
 * `next` on, the same in every state.
 */
function withRules(draft: ImportDraft, memory: LibraryMemory, next: number): ImportDraft {
  let made = { ...draft, nextBlock: Math.max(next, draft.nextBlock) };
  let changed = false;
  const apply = (ops: ImportOp[], origin: ImportOrigin) => {
    const result = applyImportOps(made, ops, origin);
    if (!result.ok || sameDraft(result.draft, made)) return;
    made = result.draft;
    changed = true;
  };
  applyReaderRules(made, apply);
  // Memory (the user's own corrections) after the Reader, so it wins.
  applyMemoryRules(made, memory, apply);
  return changed ? made : draft;
}

/** What the model is to do for one Import. */
type Asking = {
  session: number;
  questions: ReturnType<typeof noQuestions>;
  wants: { kinds: boolean; pairs: boolean };
  engaged: boolean;
  run: Run;
};

type Run =
  | { state: "idle" | "paused" | "stopped" }
  | { state: "asking"; abort: AbortController; shown: boolean; progress: FirstDraftProgress | null }
  | { state: "failed"; message: string };

const fresh = (session: number): Asking => ({
  session, questions: noQuestions(), wants: { kinds: false, pairs: false }, engaged: false, run: { state: "idle" },
});

/** A question of one round: its kind, its language and its Block. */
const nameOf = (batch: DecisionBatch, item: DecisionItem) =>
  `${batch.kind === "speaker" ? "prefix" : batch.kind} ${batch.pairWith ?? ""} ${item.block}`;

/**
 * The Built-in model on the Import draft. Its questions are state (see
 * `questions.ts`); one loop asks what is open, and asks again when the user's
 * changes open more.
 */
export function useFirstDraft(
  importDraft: ReturnType<typeof useImportDraft>,
  memory: () => LibraryMemory,
  /** The Block whose text is typed and not yet in the draft, where the editor can say. */
  typing?: () => string | null,
  /** The model a run asks when none is handed in; tests put their own here. */
  findRuntime: () => Promise<DecisionRuntime | null> = availableRuntime,
): FirstDraft {
  const askingRef = useRef<Asking>(fresh(-1));
  const [run, publish] = useState<Run>(askingRef.current.run);
  const transition = useCallback((s: Asking, next: Run) => {
    if (askingRef.current !== s) return;
    if (s.run.state === "asking" && (next.state !== "asking" || next.abort !== s.run.abort)) s.run.abort.abort();
    s.run = next;
    publish(next);
  }, []);
  const draftRef = useRef(importDraft);
  draftRef.current = importDraft;
  const memoryRef = useRef(memory);
  memoryRef.current = memory;
  const typingRef = useRef(typing);
  typingRef.current = typing;
  const findRef = useRef(findRuntime);
  findRef.current = findRuntime;

  const forget = useCallback(() => {
    const s = askingRef.current;
    const next = fresh(draftRef.current.currentSession());
    transition(s, next.run);
    askingRef.current = next;
  }, [transition]);

  const asking = useCallback(() => {
    if (askingRef.current.session !== draftRef.current.currentSession()) forget();
    return askingRef.current;
  }, [forget]);

  const failed = useCallback((s: Asking, e: unknown) =>
    transition(s, { state: "failed", message: e instanceof Error ? e.message : String(e) }), [transition]);

  /** Asks what is open until nothing is; a loop already under way gives way to this one. */
  const drive = useCallback(
    (given?: DecisionRuntime, required = false): Promise<void> => {
      const s = asking();
      // Once a run asks about Kinds, keep Stop through its remaining pairs.
      let shown = s.run.state === "asking" && s.run.shown;
      const abort = new AbortController();
      const { signal } = abort;
      const update = (progress: FirstDraftProgress | null) => {
        if (!signal.aborted) transition(s, { state: "asking", abort, shown, progress });
      };
      update(null);
      const live = () => (!signal.aborted && draftRef.current.currentSession() === s.session ? draftRef.current.currentDraft() : null);
      /** Asked since the user's last change: what stays open waits for the next one. */
      const tried = new Map<string, "deferred" | "done">();
      let changes = -1;
      const open = () => {
        const draft = live();
        if (changes !== draftRef.current.revision()) {
          changes = draftRef.current.revision();
          tried.clear();
        }
        // A commit can leave the text and revision unchanged. Retry a
        // deferred question once its Block is no longer being typed in.
        const typing = typingRef.current?.();
        return draft ? openNow(s.questions, draft, s.wants).filter((q) =>
          !tried.has(q.key) || (tried.get(q.key) === "deferred" && q.item.block !== typing),
        ) : [];
      };
      const loop = async () => {
        const runtime = given ?? (await findRef.current());
        if (signal.aborted) return;
        if (!runtime && required) throw new Error(NO_MODEL);
        if (!runtime) return forget();
        s.engaged = true;
        update(null);
        for (let round = open(); round.length > 0; round = open()) {
          const draft = live()!;
          const answered = new Map<string, "deferred" | "done">();
          shown ||= round.some(({ batch }) => batch.kind !== "pair");
          if (shown) update({ done: 0, total: 0, pending: null });
          await runFirstDraft({
            draft,
            runtime,
            current: live,
            round,
            amend: draftRef.current.amend,
            questions: s.questions,
            typing: () => typingRef.current?.() ?? null,
            onAnswer: (batch, item) => {
              answered.set(nameOf(batch, item), typingRef.current?.() === item.block ? "deferred" : "done");
            },
            onProgress: (p) => {
              update(shown ? p : null);
            },
            signal,
            memory: memoryRef.current(),
            readerRules: false,
          });
          if (signal.aborted) return;
          for (const q of round) {
            const status = answered.get(nameOf(q.batch, q.item));
            if (status) tried.set(q.key, status);
            else passOver(s.questions, q.key);
          }
        }
        transition(s, { state: "idle" });
      };
      return loop().catch((e: unknown) => {
        if (signal.aborted) return;
        failed(s, e);
        throw e;
      });
    },
    [asking, forget, transition, failed],
  );

  /** The fixed rules, into every state of the draft: they are no step. Not after adding a language (`only`). */
  const applyRules = useCallback((only?: DecisionKind[]) => {
    const draft = draftRef.current.currentDraft();
    if (!draft || only) return;
    const memory = memoryRef.current();
    draftRef.current.amend((state) => withRules(state, memory, draft.nextBlock));
  }, []);

  /** Opens the questions of a sorting; `only` pairs after a language was added. */
  const open = useCallback(
    (only?: DecisionKind[]) => {
      const s = asking();
      const draft = draftRef.current.currentDraft();
      if (!draft) return;
      if (!only) {
        ask(s.questions, draft);
        s.wants.kinds = true;
      }
      s.wants.pairs = true;
      if (s.run.state !== "asking") transition(s, { state: "idle" });
    },
    [asking, transition],
  );

  const start = useCallback(
    async (options: { only?: DecisionKind[]; runtime?: DecisionRuntime } = {}) => {
      if (!draftRef.current.currentDraft()) throw new Error("No Import draft is open");
      const runtime = options.runtime ?? (await findRef.current());
      if (!runtime) throw new Error(NO_MODEL);
      applyRules(options.only);
      open(options.only);
      await drive(runtime);
    },
    [applyRules, open, drive],
  );

  const startIfAvailable = useCallback(
    (options?: { only?: DecisionKind[] }) => {
      // The fixed rules at once, in the same turn as the draft: they hold the
      // thread on a long text, and a draft once shown should answer.
      applyRules(options?.only);
      open(options?.only);
      const s = asking();
      // Edits during the status read belong to this run too.
      const pending: Run = {
        state: "asking", abort: new AbortController(), progress: null,
        shown: s.run.state === "asking" && s.run.shown,
      };
      transition(s, pending);
      const current = () => askingRef.current === s && s.run === pending && draftRef.current.currentSession() === s.session;
      return findRef.current().then(
        (runtime) => {
          // Stopped, or Save opened, meanwhile.
          if (!current()) return;
          if (!runtime) return forget();
          drive(runtime).catch(() => undefined);
        },
        (e) => { if (current()) failed(s, e); },
      );
    },
    [applyRules, open, asking, forget, drive, failed, transition],
  );

  const pairInOrder = useCallback(
    (op: Extract<ImportOp, { op: "pairInOrder" }>) => {
      if (!draftRef.current.apply([op])) return;
      const s = asking();
      s.wants.pairs = true;
      if (s.run.state !== "asking") transition(s, { state: "idle" });
      drive().catch(() => undefined);
    },
    [asking, drive, transition],
  );

  const stop = useCallback(() => {
    const s = asking();
    s.wants = { kinds: false, pairs: false };
    if (s.run.state !== "failed") transition(s, { state: "stopped" });
  }, [asking, transition]);

  const pause = useCallback(() => {
    const s = asking();
    if (s.run.state !== "failed" && (s.wants.kinds || s.wants.pairs)) transition(s, { state: "paused" });
  }, [asking, transition]);

  const unpause = useCallback(() => {
    if (asking().run.state === "paused") drive().catch(() => undefined);
  }, [asking, drive]);

  const resume = useCallback(() => {
    const s = asking();
    s.wants = { kinds: true, pairs: true };
    drive(undefined, true).catch(() => undefined);
  }, [asking, drive]);

  // The user's changes can open questions again; the model's own do not.
  useEffect(() => {
    const s = asking();
    if ((s.wants.kinds || s.wants.pairs) && s.run.state === "idle") drive().catch(() => undefined);
    // The count too: typing and Undo at once leave the same draft, with questions passed by meanwhile.
  }, [importDraft.revision(), importDraft.unchangedCommits]);

  // Closing or saving the import stops the model.
  const isOpen = importDraft.draft !== null;
  useEffect(() => {
    if (!isOpen) {
      forget();
    }
  }, [isOpen]);

  const [unsorted, unchecked] = useMemo(() => {
    const s = askingRef.current;
    const draft = importDraft.draft;
    if (!draft || s.session !== importDraft.session) return [false, false];
    const kinds = s.questions.sorting.size > 0 && openNow(s.questions, draft, { kinds: true, pairs: false }, true).length > 0;
    return [kinds, s.engaged && openNow(s.questions, draft, { kinds: false, pairs: true }, true).length > 0];
  }, [importDraft.draft, importDraft.session, run]);
  const { kinds, pairs } = askingRef.current.wants;

  return {
    progress: run.state === "asking" ? run.progress : null,
    error: run.state === "failed" ? run.message : null,
    start,
    startIfAvailable,
    pairInOrder,
    stop,
    stopped: run.state !== "failed" && ((!kinds && unsorted) || (!pairs && unchecked)),
    pause,
    unpause,
    resume,
    // ✕ on an error is the user's Stop.
    dismissError: useCallback(() => {
      const s = asking();
      if (s.run.state === "failed") {
        s.wants = { kinds: false, pairs: false };
        transition(s, { state: "stopped" });
      }
    }, [asking, transition]),
    unsorted,
    unchecked,
    checking: unchecked && pairs && run.state === "asking" && !run.shown,
  };
}
