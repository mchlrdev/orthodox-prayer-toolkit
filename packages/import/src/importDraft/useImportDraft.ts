import { useCallback, useMemo, useRef, useState } from "react";
import {
  applyImportOps,
  createImportDraft,
  decidedBy,
  draftBlockGroup,
  draftChanges,
  draftCorrections,
  handEdit,
  likeBlocks,
  suggestLike,
  SUGGESTIONS_END_AFTER,
  mergeCorrections,
  draftBlockPlainText,
  importDraftToPrayer,
  createImportPrayerBuilder,
  kindAllowsSpeaker,
  suggestTitle,
  pairedLabelOps,
  type Decided,
  type DraftBlock,
  type HandEdit,
  type ImportDraft,
  type ImportOp,
  type ImportOrigin,
  type ImportSuggestion,
  type MemoryCorrection,
  type Prayer,
  type Source,
  draftBlockSegments,
  leaveOutOps,
} from "@orthodox-prayer-toolkit/core";
import type { EditorEdits } from "@orthodox-prayer-toolkit/editor/prayerEdit/editorEdits";
import { getTranslation, translationEditorContent } from "@orthodox-prayer-toolkit/editor/prayerEdit";
import {
  emptyHistory,
  mapHistory,
  recordEdit,
  stepBack,
  stepForward,
  type DraftHistory,
} from "@orthodox-prayer-toolkit/editor/session/history";
import { variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { sameDraft } from "./sameDraft";
import { groupLetters, sample } from "./sourceView";
import {
  addColumnOps,
  addLanguageOps,
  commitOps,
  joinOps,
  moveOps,
  splitOps,
  spillOps,
  draftVariantKey,
} from "./editorOps";

export type { AddColumnInput } from "./editorOps";
import type { AddColumnInput } from "./editorOps";

export type StartImportInput = {
  /** What a Reader made of the pasted text, file or page. */
  source: Source;
  /** The file itself when the Source view draws it (PDF pages). */
  file?: Uint8Array;
  /** Where the text comes from (Variant `source`, e.g. a site name). */
  origin: string;
  variant: ActiveVariant;
};

/** One step of the draft's history: the draft before and after it. */
export type DraftStep = { before: ImportDraft; after: ImportDraft };

/** Source ids given out so far: Undo brings old drafts back, it never frees an id. */
const sourceIds = (draft: ImportDraft): Set<string> => new Set(draft.sources.map((s) => s.id));

type ImportState = {
  draft: ImportDraft;
  taken: Set<string>;
  history: DraftHistory<ImportDraft>;
  /** Source files by Source id; not part of the draft or its undo. */
  files: Record<string, Uint8Array>;
  /**
   * The user's corrections of model decisions so far (Library memory learns
   * those that still hold when the draft is saved).
   */
  corrections: MemoryCorrection[];
  /** The suggestion beside a Block changed by hand (Core `suggestLike`). */
  offer: Offer | null;
  /** What the user decided by hand: never offered for again. */
  decided: ReadonlyMap<string, ReadonlySet<Decided>>;
  /** Keys of the suggestions the user turned down in this draft. */
  dismissed: readonly string[];
};

type Offer = ImportSuggestion & {
  /** The draft before the change, to work the offer out again. */
  before: ImportDraft;
  /** The changed Block as it was offered for: another change of it ends the offer. */
  anchor: DraftBlock;
};

function offerFor(
  before: ImportDraft,
  now: ImportDraft,
  edit: HandEdit,
  limits: Pick<ImportState, "decided" | "dismissed">,
): Offer | null {
  const found = suggestLike(before, now, edit, limits);
  return found && { ...found, before, anchor: now.blocks.find((b) => b.id === found.block)! };
}

export type ImportDraftSession = {
  draft: ImportDraft | null;
  /** Changes whenever a draft starts or is discarded (chat and marks belong to one draft). */
  session: number;
  /** `session` right now. */
  currentSession: () => number;
  /** The draft right now, including changes made earlier in this turn. */
  currentDraft: () => ImportDraft | null;
  /** The user's corrections of model decisions in this draft so far. */
  corrections: () => MemoryCorrection[];
  /** Source files by Source id (PDF bytes for the page view). */
  files: Record<string, Uint8Array>;
  /** The Prayer the draft stands for (what the preview edits). */
  prayer: Prayer | null;
  canUndo: boolean;
  canRedo: boolean;
  /** `step` is the draft's last change. */
  currentStep: (step: DraftStep) => DraftStep | null;
  /** Take back exactly `step`; false (and nothing done) when something came after it. */
  takeBack: (step: DraftStep) => boolean;
  /** An id for a new Source, one this draft has never had. */
  newSourceId: () => string;
  /** Counts the steps: not what the sorting puts in (see `amend`). */
  revision: () => number;
  /** Leaving a cell can release a deferred answer without adding a step. */
  unchangedCommits: number;
  /**
   * A model's answer: the change is made in every state of the draft, past and
   * future ones too. So it is no step of Undo, and Redo stays.
   */
  amend: (change: (draft: ImportDraft) => ImportDraft) => void;
  start: (input: StartImportInput) => void;
  /** A draft kept from before (after a crash), with the corrections made in it. */
  resume: (draft: ImportDraft, corrections: MemoryCorrection[]) => void;
  /** Second language from another Source, paired by order (one undo step). */
  addLanguage: (input: StartImportInput, origin?: ImportOrigin) => boolean;
  /** Second language from a column of a Source in the draft, paired row by row. */
  addColumn: (input: AddColumnInput, origin?: ImportOrigin) => boolean;
  discard: () => void;
  /** Apply Import operations as one undo step; false when one is refused. */
  apply: (ops: ImportOp[], options?: ApplyOptions) => boolean;
  /** "N more like this" for the last change made by hand; null when there is none. */
  offer: ImportSuggestion | null;
  /** Do it, as one undo step (the one passed, else the one offered now). */
  acceptOffer: (offer?: ImportSuggestion) => boolean;
  /** Not this kind of change in this context again, in this draft. */
  dismissOffer: () => void;
  /** Take the offer away without counting it as turned down. */
  closeOffer: () => void;
  /** Another suggestion (a Library memory hint) was turned down: it counts too. */
  decline: (key: string) => void;
  /** Three suggestions were turned down: this draft offers no more. */
  offersEnded: boolean;
  undo: () => boolean;
  redo: () => boolean;
  /** Editor actions in the preview, as Import operations. */
  edits: EditorEdits;
};

type ApplyOptions = {
  coalesceKey?: string;
  origin?: ImportOrigin;
  /**
   * "layout" (a language added) decides nothing about single Blocks;
   * "accepted" is a suggestion taken. Neither makes a new offer.
   */
  as?: "layout" | "accepted";
};

const NO_FILES: Record<string, Uint8Array> = {};

/** A new language's ops, plus cutting its speaker labels where the block has that speaker. */
function withPairedLabels(draft: ImportDraft, ops: ImportOp[]): ImportOp[] {
  const result = applyImportOps(draft, ops);
  if (!result.ok) return ops;
  const added = result.draft.variants[result.draft.variants.length - 1]!.key;
  return [...ops, ...pairedLabelOps(result.draft, added)];
}

/** What "All N like it" shows about the Blocks it would change. */
function likeScope(draft: ImportDraft, blockId: string, members: readonly string[]) {
  const block = draft.blocks.find((b) => b.id === blockId)!;
  const group = draftBlockGroup(draft, block);
  const key = draft.variants[0]!.key;
  return {
    blockLabel: "Only this",
    letter: (group && groupLetters(draft).get(group)) || "",
    count: members.length,
    samples: members
      .filter((id) => id !== blockId)
      .slice(0, 2)
      .map((id) => sample(draftBlockPlainText(draft, draft.blocks.find((b) => b.id === id)!, key), 20)),
  };
}

export function useImportDraft(): ImportDraftSession {
  const [state, setState] = useState<ImportState | null>(null);
  const [session, setSession] = useState(0);
  const sessionRef = useRef(0);
  const nextSession = useCallback(() => setSession(++sessionRef.current), []);
  // Edits in one turn (flush, then structural edit) must see each other.
  const stateRef = useRef<ImportState | null>(null);
  const revisionRef = useRef(0);
  const [unchangedCommits, leftUnchanged] = useState(0);
  // Answers replace a state without changing the identity of the user's step.
  const identities = useRef(new WeakMap<ImportDraft, object>());
  const identity = (d: ImportDraft) => identities.current.get(d) ?? d;
  const nextId = useRef(0);
  const numbered = (d: ImportDraft) => {
    if (d.nextBlock >= nextId.current) return d;
    const copy = { ...d, nextBlock: nextId.current };
    identities.current.set(copy, identity(d));
    return copy;
  };

  const commit = useCallback((next: ImportState | null) => {
    if (next) {
      nextId.current = Math.max(nextId.current, next.draft.nextBlock);
      if (next.draft.nextBlock < nextId.current) next = { ...next, draft: numbered(next.draft) };
    }
    stateRef.current = next;
    setState(next);
  }, []);

  const apply = useCallback(
    (ops: ImportOp[], options: ApplyOptions = {}): boolean => {
      const cur = stateRef.current;
      if (!cur || ops.length === 0) return false;
      const result = applyImportOps(cur.draft, ops, options.origin);
      if (!result.ok) return false;
      if (sameDraft(result.draft, cur.draft)) return true;
      revisionRef.current++;
      for (const s of result.draft.sources) cur.taken.add(s.id);
      const byUser = (options.origin?.by ?? "human") === "human";
      const history = recordEdit(cur.history, cur.draft, {
        coalesceKey: options.coalesceKey ?? null,
        now: Date.now(),
      });
      let { decided, offer } = cur;
      if (byUser) {
        offer = null;
        if (options.as !== "layout") {
          // Typing joins one step: the change is what the whole step did.
          const before = history.past[history.past.length - 1]!;
          const changes = draftChanges(before, result.draft);
          decided = decidedBy(decided, changes);
          const edit = options.as ? null : handEdit(before, result.draft, changes);
          if (edit) offer = offerFor(before, result.draft, edit, { decided, dismissed: cur.dismissed });
        }
      } else if (offer) {
        // The model or an agent changed the draft: offer only what still holds.
        offer = result.draft.blocks.includes(offer.anchor)
          ? offerFor(offer.before, result.draft, offer.edit, cur)
          : null;
      }
      commit({
        ...cur,
        draft: result.draft,
        corrections: byUser
          ? mergeCorrections(cur.corrections, draftCorrections(cur.draft, result.draft))
          : cur.corrections,
        history,
        decided,
        offer,
      });
      return true;
    },
    [commit],
  );

  const acceptOffer = useCallback(
    (offer?: ImportSuggestion): boolean => {
      const chosen = offer ?? stateRef.current?.offer;
      return chosen ? apply(chosen.ops, { as: "accepted" }) : false;
    },
    [apply],
  );

  const closeOffer = useCallback(() => {
    const cur = stateRef.current;
    if (cur?.offer) commit({ ...cur, offer: null });
  }, [commit]);

  const decline = useCallback(
    (key: string) => {
      const cur = stateRef.current;
      if (cur && !cur.dismissed.includes(key)) commit({ ...cur, dismissed: [...cur.dismissed, key], offer: null });
    },
    [commit],
  );

  const dismissOffer = useCallback(() => {
    const offer = stateRef.current?.offer;
    if (offer) decline(offer.key);
  }, [decline]);

  const addLanguage = useCallback(
    ({ source, file, origin, variant }: StartImportInput, by?: ImportOrigin): boolean => {
      const cur = stateRef.current;
      if (!cur) return false;
      const ops = withPairedLabels(cur.draft, addLanguageOps(cur.draft, source, { ...variant, origin }));
      const ok = apply(ops, { as: "layout", origin: by });
      if (ok && file) {
        const next = stateRef.current!;
        commit({ ...next, files: { ...next.files, [source.id]: file } });
      }
      return ok;
    },
    [apply, commit],
  );

  const addColumn = useCallback(
    (input: AddColumnInput, by?: ImportOrigin): boolean => {
      const cur = stateRef.current;
      return cur
        ? apply(withPairedLabels(cur.draft, addColumnOps(cur.draft, input)), { as: "layout", origin: by })
        : false;
    },
    [apply],
  );

  const step = useCallback(
    (fn: typeof stepBack<ImportDraft>): boolean => {
      const cur = stateRef.current;
      if (!cur) return false;
      const moved = fn(cur.history, cur.draft);
      if (!moved) return false;
      revisionRef.current++;
      commit({ ...cur, draft: moved.prayer, history: moved.history, offer: null });
      return true;
    },
    [commit],
  );

  const amend = useCallback(
    (change: (draft: ImportDraft) => ImportDraft) => {
      const cur = stateRef.current;
      if (!cur) return;
      let changed = false;
      const on = (draft: ImportDraft): ImportDraft => {
        const next = change(draft);
        if (next === draft) return draft;
        identities.current.set(next, identity(draft));
        nextId.current = Math.max(nextId.current, next.nextBlock);
        changed = true;
        return next;
      };
      const draft = on(cur.draft);
      const history = mapHistory(cur.history, on, (layout) => layout);
      if (!changed) return;
      const { offer } = cur;
      commit({
        ...cur,
        draft,
        history,
        offer: offer && draft.blocks.includes(offer.anchor) ? offerFor(on(offer.before), draft, offer.edit, cur) : null,
      });
    },
    [commit],
  );

  const currentStep = useCallback(({ before, after }: DraftStep): DraftStep | null => {
    const cur = stateRef.current;
    const previous = cur?.history.past.at(-1);
    if (!cur || !previous || identity(cur.draft) !== identity(after) || identity(previous) !== identity(before)) return null;
    return { before: numbered(previous), after: cur.draft };
  }, []);
  const takeBack = useCallback((of: DraftStep) => !!currentStep(of) && step(stepBack), [currentStep, step]);
  const revision = useCallback(() => revisionRef.current, []);
  const newSourceId = useCallback((): string => {
    const cur = stateRef.current;
    if (!cur) return "s1";
    let n = cur.taken.size + 1;
    while (cur.taken.has(`s${n}`)) n += 1;
    return `s${n}`;
  }, []);

  const edits = useMemo<EditorEdits>(() => {
    const draft = () => stateRef.current!.draft;
    return {
      commit: (blockId, col, content) => {
        const before = draft();
        const ok = apply(commitOps(before, blockId, col, content), {
          coalesceKey: `${blockId}\0${variantKey(col)}`,
        });
        if (ok && draft() === before) leftUnchanged((n) => n + 1);
      },
      split: (blockId, col, at) => {
        const plan = splitOps(draft(), blockId, col, at);
        if (!plan || !apply(plan.ops)) return null;
        return plan.newBlockId;
      },
      join: (blockId, col, direction, current) => {
        const plan = joinOps(draft(), blockId, col, direction, current);
        if (!plan || !apply(plan.ops)) return null;
        if (plan.kind === "removed") return { kind: "removed" };
        const prayer = importDraftToPrayer(draft());
        const block = prayer.structure.find((b) => b.id === plan.survivorId);
        if (!block || !draftVariantKey(draft(), col)) return null;
        return {
          kind: "merged",
          content: translationEditorContent(
            block.kind,
            getTranslation(prayer, block.id, col),
          ),
          caret: plan.caret,
        };
      },
      spill: (blockId, col, at) => {
        const plan = spillOps(draft(), blockId, col, at);
        if (!plan || !apply(plan.ops)) return null;
        return plan.nextBlockId;
      },
      setKind: (blockId, kind) => {
        apply([{ op: "setKind", target: { block: blockId }, kind }]);
      },
      setSpeaker: (blockId, speaker) => {
        apply([{ op: "setSpeaker", block: blockId, speaker }]);
      },
      remove: (blockId) => {
        // With text from a Source it is left out, and can come back.
        const d = draft();
        const block = d.blocks.find((b) => b.id === blockId)!;
        apply(draftBlockSegments(block).length > 0 ? leaveOutOps(d, [blockId], true) : [{ op: "deleteBlock", block: blockId }]);
      },
      move: (blockId, dir) => {
        apply(moveOps(draft(), blockId, dir));
      },
      kindGroup: (blockId) => {
        const members = likeBlocks(draft(), blockId);
        if (members.length < 2) return null;
        return {
          ...likeScope(draft(), blockId, members),
          onChangeGroup: (kind) => {
            apply(members.map((block): ImportOp => ({ op: "setKind", target: { block }, kind })));
          },
        };
      },
      speakerGroup: (blockId) => {
        const d = draft();
        const members = likeBlocks(d, blockId).filter((id) =>
          kindAllowsSpeaker(d.blocks.find((b) => b.id === id)!.kind, d),
        );
        if (members.length < 2 || !members.includes(blockId)) return null;
        return {
          ...likeScope(d, blockId, members),
          onChangeGroup: (speaker) => {
            apply(members.map((block): ImportOp => ({ op: "setSpeaker", block, speaker })));
          },
        };
      },
    };
  }, [apply]);

  const start = useCallback(
    ({ source, file, origin, variant }: StartImportInput) => {
      const draft = createImportDraft({
        sources: [source],
        variant: { ...variant, source: origin.trim(), title: suggestTitle(source) ?? "" },
      });
      nextId.current = draft.nextBlock;
      commit({
        draft,
        taken: sourceIds(draft),
        history: emptyHistory<ImportDraft>(),
        files: file ? { [source.id]: file } : {},
        corrections: [],
        offer: null,
        decided: new Map(),
        dismissed: [],
      });
      nextSession();
    },
    [commit],
  );

  const resume = useCallback(
    (draft: ImportDraft, corrections: MemoryCorrection[]) => {
      nextId.current = draft.nextBlock;
      commit({ draft, taken: sourceIds(draft), history: emptyHistory<ImportDraft>(), files: {}, corrections, offer: null, decided: new Map(), dismissed: [] });
      nextSession();
    },
    [commit],
  );

  // Reuses the Block of every draft block an op left alone, so the editor
  // re-renders only the rows that changed.
  const buildPrayerRef = useRef<((draft: ImportDraft) => Prayer) | null>(null);
  buildPrayerRef.current ??= createImportPrayerBuilder();
  const prayer = useMemo(
    () => (state ? buildPrayerRef.current!(state.draft) : null),
    [state],
  );

  return {
    draft: state?.draft ?? null,
    session,
    currentSession: useCallback(() => sessionRef.current, []),
    currentDraft: useCallback(() => stateRef.current?.draft ?? null, []),
    corrections: useCallback(() => stateRef.current?.corrections ?? [], []),
    files: state?.files ?? NO_FILES,
    prayer,
    canUndo: (state?.history.past.length ?? 0) > 0,
    canRedo: (state?.history.future.length ?? 0) > 0,
    currentStep,
    takeBack,
    newSourceId,
    revision,
    unchangedCommits,
    amend,
    start,
    resume,
    addLanguage,
    addColumn,
    discard: useCallback(() => {
      commit(null);
      nextSession();
    }, [commit]),
    apply,
    offer: state?.offer ?? null,
    acceptOffer,
    dismissOffer,
    closeOffer,
    decline,
    offersEnded: (state?.dismissed.length ?? 0) >= SUGGESTIONS_END_AFTER,
    undo: useCallback(() => step(stepBack), [step]),
    redo: useCallback(() => step(stepForward), [step]),
    edits,
  };
}
