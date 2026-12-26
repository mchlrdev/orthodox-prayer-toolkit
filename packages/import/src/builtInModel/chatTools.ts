/**
 * The two changes the app's tools make for the chat and for agents: Import
 * operations on the open draft, and kind or speaker of blocks in Library
 * prayers. They throw with a message for whoever asked.
 */

import { applyImportOps, type Block, type ImportDraft, type ImportOp, type ImportOrigin, type Prayer } from "@orthodox-prayer-toolkit/core";
import { applyBlockEdits, type BlockEdit } from "@orthodox-prayer-toolkit/editor/prayerEdit/blockEdits";
import type { ConfirmRequest } from "./chatHost";

export type ImportToolHost = {
  importDraft(): ImportDraft | null;
  /** Apply as one undo step; false when refused. */
  applyImportOps(ops: ImportOp[]): boolean;
};

export function openDraft(host: Pick<ImportToolHost, "importDraft">): ImportDraft {
  const draft = host.importDraft();
  if (!draft) throw new Error("No Import draft is open. Start one with import.start.");
  return draft;
}

/** Import operations on the open draft as one step; all or none. */
export function applyImportStep(host: ImportToolHost, ops: ImportOp[], origin?: ImportOrigin): void {
  if (ops.length === 0) throw new Error("ops is empty");
  const result = applyImportOps(openDraft(host), ops, origin);
  if (!result.ok) throw new Error(result.error);
  if (!host.applyImportOps(ops)) throw new Error("The draft changed meanwhile; read it again");
}

export type PrayerEditRequest = {
  /** The Prayer: its id, or (the chat) its path, which a change of its File name leaves alone. */
  prayer: string;
  block: string;
  kind?: string;
  speaker?: string;
  removeSpeaker?: boolean;
  /** (The chat) the Block as the change was planned: changed since, it is left as it is. */
  was?: Block;
};

export type PrayerEditHost = {
  /** By path or id, unsaved edits and all. */
  readPrayer(prayer: string): Promise<Prayer | null>;
  /** The prayer open in the editor, or null (none, or the import view). */
  selectedPrayer(): Prayer | null;
  /** Its path, where the host names Prayers by path. */
  selectedPath?(): string | null;
  confirm(request: ConfirmRequest): Promise<boolean>;
  /**
   * Unsaved changes with each prayer's own undo: `apply` gets the Prayer as it
   * is by then, and returns it unchanged to leave it. Resolves to the prayers
   * changed.
   */
  editPrayers(changes: Array<{ prayer: string; apply: (prayer: Prayer) => Prayer }>): Promise<number>;
};

/**
 * `missed`: blocks that were gone or changed between the plan and the change.
 * `refused`: blocks that cannot take it (a heading has no speaker). Both stay as they are.
 */
export type PrayerEditResult = { changed: number; blocks: number; missed?: number; refused?: number };

/**
 * Change blocks of Library prayers. Every edit is checked before anything
 * changes; changing more than the open prayer asks the user first. What cannot
 * be changed is left out and counted; the rest goes on.
 */
export async function editLibraryPrayers(host: PrayerEditHost, raw: PrayerEditRequest[]): Promise<PrayerEditResult> {
  if (raw.length === 0) throw new Error("edits is empty");
  const byPrayer = new Map<string, BlockEdit[]>();
  /** By edit: what its Block has to be still. */
  const planned = new Map<BlockEdit, string>();
  for (const e of raw) {
    const edit: BlockEdit = { block: e.block };
    if (e.kind !== undefined) edit.kind = e.kind;
    if (e.removeSpeaker) edit.speaker = null;
    else if (e.speaker !== undefined) edit.speaker = e.speaker;
    if (e.was) planned.set(edit, JSON.stringify(e.was));
    byPrayer.set(e.prayer, [...(byPrayer.get(e.prayer) ?? []), edit]);
  }
  const titles = new Map<string, string>();
  let missed = 0;
  let refused = 0;
  /** Said when nothing at all can be done. */
  let why: unknown;
  for (const [ref, edits] of byPrayer) {
    const prayer = await host.readPrayer(ref);
    const doable = edits.filter((edit) => {
      if (!prayer) {
        why ??= new Error(`No prayer "${ref}" in the Library`);
        missed++;
        return false;
      }
      try {
        applyBlockEdits(prayer, [edit]);
        return true;
      } catch (error) {
        why ??= error;
        if (prayer.structure.some((b) => b.id === edit.block)) refused++;
        else missed++;
        return false;
      }
    });
    if (doable.length === 0) byPrayer.delete(ref);
    else {
      byPrayer.set(ref, doable);
      titles.set(ref, prayer!.variants[0]?.title || prayer!.id);
    }
  }
  if (byPrayer.size === 0) throw why;
  const open = [host.selectedPrayer()?.id, host.selectedPath?.()];
  if (byPrayer.size > 1 || !open.includes([...byPrayer.keys()][0])) {
    const blocks = [...byPrayer.values()].reduce((n, edits) => n + edits.length, 0);
    const ok = await host.confirm({
      title: `Change ${blocks} ${blocks === 1 ? "block" : "blocks"} in ${byPrayer.size} ${byPrayer.size === 1 ? "prayer" : "prayers"}?`,
      message: `Text stays unchanged. The ${byPrayer.size === 1 ? "prayer stays unsaved until you save it" : "prayers stay unsaved until you save them"}; Undo takes the change back.`,
      confirmLabel: "Change",
      items: [...byPrayer].map(([ref, edits]) => ({ label: titles.get(ref)!, count: edits.length })),
    });
    if (!ok) throw new Error("The user declined the change");
  }
  let applied = 0;
  /** Had the value already: nothing to do, and nothing missed. */
  let same = 0;
  const asked = [...byPrayer.values()].reduce((n, edits) => n + edits.length, 0);
  let kept = 0;
  const changed = await host.editPrayers(
    [...byPrayer].map(([ref, edits]) => ({
      prayer: ref,
      apply: (prayer: Prayer) => {
        let next = prayer;
        for (const edit of edits) {
          const block = next.structure.find((b) => b.id === edit.block);
          if (!block) continue;
          const already =
            (edit.kind === undefined || block.kind === edit.kind) && (edit.speaker === undefined || (block.speaker ?? null) === edit.speaker);
          if (already) {
            same++;
            continue;
          }
          const was = planned.get(edit);
          if (was !== undefined && JSON.stringify(block) !== was) continue;
          try {
            next = applyBlockEdits(next, [edit]);
            applied++;
          } catch {
            // Its kind no longer takes it: left as it is.
            kept++;
          }
        }
        return next;
      },
    })),
  );
  missed += asked - applied - same - kept;
  refused += kept;
  return { changed, blocks: applied, ...(missed > 0 ? { missed } : {}), ...(refused > 0 ? { refused } : {}) };
}
