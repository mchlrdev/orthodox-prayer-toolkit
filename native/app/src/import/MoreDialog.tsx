/**
 * "More speakers…" and "More kinds…" over the Import preview: the panes of
 * Prayer settings, on the draft. What is made from a Block is given to it.
 */
import { toast } from "../ui/Feedback";
import { speakerRemovedTitle } from "@orthodox-prayer-toolkit/editor/session";
import { untracked } from "nsh";
import { draftBlockGroup, importDraftToPrayer, type ImportOp } from "@orthodox-prayer-toolkit/core";
import {
  addKindOps,
  applyTemplateOps,
  createTakenSpeakers,
  speakerOps,
  type KindFor,
} from "@orthodox-prayer-toolkit/import/importDraft/settingsOps";
import { Kinds, type KindTarget } from "../features/settings/Kinds";
import { Speakers, type SpeakerTarget } from "../features/settings/Speakers";
import { Modal } from "../ui/Modal";
import { session } from "../app/store";
import { imports, moreFrom, pickImport } from "./store";

const current = () => imports().draft.currentDraft()!;
const apply = (ops: ImportOp[], coalesceKey?: string): void => {
  imports().draft.apply(ops, coalesceKey ? { coalesceKey } : undefined);
  // The pane reads the draft again in the same turn.
  imports();
};

const speakers = (forBlock: string | null): SpeakerTarget => ({
  current: () => importDraftToPrayer(current()),
  change: (next, { coalesceKey, ...change } = {}) => apply(speakerOps(current(), next, change, forBlock), coalesceKey),
});

const taken = createTakenSpeakers();

/** As for an open Prayer: says what turning speakers off took, and gives it back. */
function setDraftSpeaker(kind: string, allowed: boolean): void {
  const session = imports().draft.currentSession();
  const { ops, lost } = taken.switch(session, current(), kind, allowed);
  apply(ops);
  if (lost === 0) return;
  const after = current();
  const undo = () => {
    // The toast belongs to the draft it came from.
    if (imports().draft.currentSession() !== session || !imports().draft.currentDraft()) return;
    if (imports().draft.currentDraft() === after) imports().draft.undo();
    else setDraftSpeaker(kind, true);
  };
  toast({ color: "dark", title: speakerRemovedTitle(lost), message: "", autoClose: 10_000, action: { label: "Undo", onPress: undo } });
}

export const draftKinds = (at: KindFor): KindTarget => ({
  add: (def) => apply(addKindOps(def, at)),
  remove: (kind) => apply([{ op: "removeKind", kind }]),
  rename: (from, to) => apply([{ op: "renameKind", from, to }]),
  setSpeaker: setDraftSpeaker,
  applyTemplate: (id) => {
    const template = session().templates.find((t) => t.id === id);
    if (template) apply(applyTemplateOps(current(), template));
  },
  draftOnly: true,
});

/** The Block it was opened from, or all that look like it. */
function kindFor(blockId: string, group: boolean): KindFor {
  const draft = current();
  const block = draft.blocks.find((b) => b.id === blockId);
  const look = group && block ? draftBlockGroup(draft, block) : undefined;
  return look ? { group: look } : { block: blockId };
}

export function MoreDialog() {
  const prayer = pickImport((s) => s.draft.prayer);
  const at = () => (prayer() ? moreFrom() : null);
  return (
    <Modal
      open={at() !== null}
      title={at()?.pane === "kinds" ? "Kinds" : "Speakers"}
      size="lg"
      onClose={() => moreFrom.set(null)}
    >
      <If when={at()?.pane === "speakers"}>
        <Speakers prayer={prayer()!} target={untracked(() => speakers(at()!.blockId))} />
      </If>
      <If when={at()?.pane === "kinds"}>
        <Kinds prayer={prayer()!} target={untracked(() => draftKinds(kindFor(at()!.blockId, at()!.group)))} />
      </If>
    </Modal>
  );
}
