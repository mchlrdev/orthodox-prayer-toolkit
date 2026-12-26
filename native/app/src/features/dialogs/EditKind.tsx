/** "Edit kind", from the pencil in a Kind picker (KindSelect.tsx). */
import { computed, effect, signal, Text, untracked, View } from "nsh";
import {
  FALLBACK_KIND_STYLE,
  isKindPreset,
  kindDisplayLabel,
  pickerKinds,
} from "@orthodox-prayer-toolkit/core";
import { kindRenameIssue } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { Button } from "../../ui/Button";
import { Switch } from "../../ui/Choice";
import { TextField } from "../../ui/Field";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Modal } from "../../ui/Modal";
import { pick, session, stillHere } from "../../app/store";
import { editKind } from "../../app/ui";
import { draftKinds } from "../../import/MoreDialog";
import { importing, pickImport } from "../../import/store";
import { KindStyleFields } from "../settings/KindStyle";
import { openPrayerKinds } from "../settings/Kinds";
import { KindRenameConfirm } from "../settings/KindRenameConfirm";
import { onFlushEdits } from "../../app/flush";

export function EditKindDialog() {
  const opened = pick((s) => s.draft);
  const imported = pickImport((s) => s.draft.prayer);
  // Over the Import preview it is the draft that changes.
  const prayer = () => (importing() ? imported() : opened());
  const target = () => (importing() ? draftKinds(null) : openPrayerKinds);
  const libraryKinds = pick((s) => s.libraryKinds);
  const resolved = pick((s) => s.resolvedStyles);
  const libraryOpen = pick((s) => Boolean(s.library));
  const renameTo = signal("");
  effect(() => {
    const kind = editKind();
    untracked(() => renameTo.set(kind ?? ""));
  });

  const kind = () => editKind();
  const custom = () => kind() !== null && !isKindPreset(kind()!);
  const def = () => prayer()?.kinds?.find((k) => k.id === kind());
  // A name the Library already has stands in other Prayers: a draft does not change it.
  const renamable = () => custom() && !(importing() && libraryKinds().includes(kind()!));
  const used = () => prayer()?.structure.filter((b) => b.kind === kind()).length ?? 0;
  const existing = computed(() => [...(prayer() ? pickerKinds(prayer()!) : []), ...libraryKinds()]);
  const unfinished = pick((s) => s.unfinishedKindRename);
  const issue = () => (kind() && renamable() ? kindRenameIssue(kind()!, renameTo(), existing(), unfinished()) : null);
  const pending = pick((s) => s.pendingKindRename !== null);

  const done = async () => {
    const current = kind();
    if (current && renamable()) {
      if (issue() || session().pendingKindRename) return;
      const next = renameTo().trim();
      // Refused: the dialog stays, with the name the Kind has.
      if (next && next !== current && (await target().rename(current, next)) === false) return void renameTo.set(current);
    }
    // A rename of several files asks first, here.
    if (!session().pendingKindRename) editKind.set(null);
  };
  // A name typed but not confirmed is taken before the app saves or goes.
  onFlushEdits(() => {
    const current = untracked(kind);
    const next = untracked(renameTo).trim();
    if (!current || !next || next === current || !untracked(renamable) || untracked(issue) || session().pendingKindRename) return;
    const still = stillHere();
    void Promise.resolve(target().rename(current, next)).then((done) => {
      if (!still() && done !== false && !session().pendingKindRename) editKind.set(next);
    });
  });
  const remove = () => {
    const current = kind();
    if (!current || isKindPreset(current)) return;
    target().remove(current);
    editKind.set(null);
  };

  return (
    <Modal
      open={kind() !== null}
      title={kind() ? `Edit kind “${kindDisplayLabel(kind()!)}”` : "Edit kind"}
      size="sm"
      footerFlush
      onClose={() => editKind.set(null)}
      footer={
        <View class="flex-1 flex-row items-center justify-between">
          <If when={custom()} else={<View />}>
            <ConfirmButton
              testID="delete-kind"
              label={`Delete ${kind() ? kindDisplayLabel(kind()!) : "kind"}`}
              icon="trash"
              asks={used() > 0}
              confirm={used() === 1 ? "Delete from 1 block" : `Delete from ${used()} blocks`}
              onConfirm={remove}
            >
              Delete
            </ConfirmButton>
          </If>
          <Button variant="filled" disabled={Boolean(issue()) || pending()} onPress={() => void done()}>
            Done
          </Button>
        </View>
      }
    >
      <If when={kind()}>
        <View class="gap-2.5">
          <If when={renamable()}>
            <TextField
              label="Name"
              testID="kind-name"
              autoFocus
              value={renameTo()}
              error={issue()}
              onChange={(v) => renameTo.set(v)}
              onSubmit={() => void done()}
            />
            <If when={!importing()}>
              <KindRenameConfirm onRenamed={() => editKind.set(null)} onCancel={() => renameTo.set(kind()!)} />
            </If>
          </If>
          <If when={def()}>
            <Switch label="Speakers" checked={def()?.speaker === true} onChange={(on) => target().setSpeaker(kind()!, on)} />
          </If>
          <If when={libraryOpen()}>
            <Text class="mt-1 text-xs font-semibold text-foreground">Style in the whole Library</Text>
            <KindStyleFields
              style={resolved()[kind()!] ?? FALLBACK_KIND_STYLE}
              onChange={(partial) => void session().patchKindStyle(kind()!, partial)}
            />
          </If>
        </View>
      </If>
    </Modal>
  );
}
