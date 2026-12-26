/**
 * What the Speakers and Kinds panes do to an Import draft, as Import
 * operations: each change of a pane is one batch, so one Undo step.
 */

import type { ImportDraft, ImportOp, KindDef, KindTemplate, Prayer } from "@orthodox-prayer-toolkit/core";

/** Which speaker a pane change renamed (`to`) or removed (`to: null`), or made (`added`). */
export type SpeakerChange = { moved?: { from: string; to: string | null }; added?: string };

/**
 * The pane edits the draft's Prayer; `next` is its result. Names per language
 * are read off it; a rename or removal also reaches left-out Blocks, which the
 * Prayer does not hold. A speaker made from a Block (`forBlock`) is given to it.
 */
export function speakerOps(draft: ImportDraft, next: Prayer, change: SpeakerChange = {}, forBlock: string | null = null): ImportOp[] {
  const ops: ImportOp[] = [];
  const { moved, added } = change;
  if (moved) {
    for (const block of draft.blocks) {
      if (block.speaker === moved.from) ops.push({ op: "setSpeaker", block: block.id, speaker: moved.to });
    }
  }
  draft.variants.forEach((variant, i) => {
    const speakers = next.variants[i]?.speakers ?? {};
    if (JSON.stringify(speakers) !== JSON.stringify(variant.speakers ?? {})) {
      ops.push({ op: "setVariantMeta", variant: variant.key, patch: { speakers } });
    }
  });
  if (added && forBlock) ops.push({ op: "setSpeaker", block: forBlock, speaker: added });
  return ops;
}

/** The Block a pane was opened from, or all Blocks that look like it. */
export type KindFor = { block: string } | { group: string } | null;

/** A new Kind, given to the Block it was made from. */
export function addKindOps(def: KindDef, forBlock: KindFor = null): ImportOp[] {
  return [
    { op: "declareKind", kind: def },
    ...(forBlock ? [{ op: "setKind" as const, target: forBlock, kind: def.id }] : []),
  ];
}

/** The Kinds of a template the draft does not declare yet. */
export function applyTemplateOps(draft: ImportDraft, template: KindTemplate): ImportOp[] {
  const have = new Set(draft.kinds.map((k) => k.id));
  return template.kinds.filter((k) => !have.has(k.id)).map((kind) => ({ op: "declareKind", kind }));
}

/**
 * The speakers a pane's switch took from a draft's Blocks, by Kind, so turning
 * it on gives them back. Bound to that draft (`session`): Block ids repeat in
 * the next one.
 */
export function createTakenSpeakers() {
  const taken = new Map<string, ReadonlyMap<string, string>>();
  let of = -1;
  return {
    /** The operations that turn `kind`'s speakers on or off, and how many Blocks lose theirs. */
    switch(session: number, draft: ImportDraft, kind: string, allowed: boolean): { ops: ImportOp[]; lost: number } {
      if (session !== of) taken.clear();
      of = session;
      const declare: ImportOp = { op: "declareKind", kind: allowed ? { id: kind, speaker: true } : { id: kind } };
      if (allowed) {
        const back = draft.blocks.flatMap((b): ImportOp[] => {
          const speaker = b.kind === kind && b.speaker === undefined ? taken.get(kind)?.get(b.id) : undefined;
          return speaker === undefined ? [] : [{ op: "setSpeaker", block: b.id, speaker }];
        });
        return { ops: [declare, ...back], lost: 0 };
      }
      const lost = new Map(draft.blocks.flatMap((b) => (b.kind === kind && b.speaker !== undefined ? [[b.id, b.speaker] as const] : [])));
      if (lost.size > 0) taken.set(kind, lost);
      return { ops: [declare], lost: lost.size };
    },
  };
}
