/**
 * A field whose value stays local while typing and writes through on idle,
 * Enter, blur and whenever the app is about to save or leave (app/flush.ts),
 * so a long Prayer behind a dialog is not rebuilt on every key.
 */
import { cleanup, linkedSignal, signal, untracked } from "nsh";
import {
  applyIdleCommitTrigger,
  cancelIdleCommitTimer,
  type IdleCommitTimer,
} from "@orthodox-prayer-toolkit/editor/idleCommit";
import { onFlushEdits } from "../app/flush";
import { onPeek, typed, type Waiting } from "../recovery/waiting";

export type DraftOptions = {
  /** Commit while focused after idle. Off for identity fields (lang / edition). */
  idle?: boolean;
  /** Commit on every change (New prayer id, so Create sees the value). */
  live?: boolean;
  /** An emptied field is not written: the value stays until something is typed. */
  required?: boolean;
  /** What `next`, not yet committed, would change: recovery copies have it. */
  waiting?: (next: string) => Waiting | null;
};

export function draftField(value: () => string, commit: (next: string) => void, options: DraftOptions = {}) {
  const live = options.live === true;
  const idle = !live && options.idle !== false;
  const timer: IdleCommitTimer = { id: null };
  /** The value the field last agreed with, and what it holds. */
  let committed: string | undefined;
  let held = "";
  const draft = linkedSignal(() => {
    const next = value();
    // Another value than our own write is from outside (undo, another file): it shows.
    if (next !== committed) held = committed = next;
    return held;
  });
  const left = signal(false);

  const flush = () => {
    cancelIdleCommitTimer(timer);
    const next = untracked(draft);
    if (next === committed || (options.required && !next.trim())) return;
    committed = next;
    commit(next);
  };
  onFlushEdits(flush);
  const { waiting } = options;
  if (waiting) {
    onPeek(() => {
      const next = untracked(draft);
      return next === committed || (options.required && !next.trim()) ? null : waiting(next);
    });
  }
  cleanup(flush);

  return {
    value: draft,
    /** A required field left empty (or one that was empty already): say so at it. */
    missing: () => options.required === true && !draft().trim() && (left() || !value().trim()),
    onChange(next: string) {
      draft.set(next);
      held = next;
      if (waiting) typed();
      if (live) {
        committed = next;
        commit(next);
      } else if (idle) applyIdleCommitTrigger(timer, { type: "input", isComposing: false }, flush);
    },
    onBlur() {
      left.set(true);
      flush();
    },
    onSubmit: flush,
  };
}
