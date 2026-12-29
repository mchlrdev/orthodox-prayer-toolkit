/** Unsaved changes and delete. */
import { Text, View } from "nsh";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { dirtyLayoutPaths } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { Button } from "../../ui/Button";
import { ConfirmDialog, Modal } from "../../ui/Modal";
import { pick, session } from "../../app/store";
import { api } from "../../platform/api";
import { TRASH } from "../../platform/shortcut";
import { WhatsNew } from "./WhatsNew";

export function UnsavedChanges() {
  const pending = pick((s) => s.pendingLeave);
  // A changed print layout is a change of its Prayer.
  const count = pick((s) =>
    Math.max(s.unsavedCount, new Set([...Object.keys(s.unsaved), ...dirtyLayoutPaths(s.library?.root ?? null)]).size),
  );
  const busy = pick((s) => s.leaveBusy || s.busy);
  const lost = pick((s) => s.unsavedWithoutFile);
  const loss = () => {
    if (lost() === 0) return "";
    if (count() === 1) return "Its file is gone or cannot be read: discarding loses this work for good.";
    return `For ${lost()} of them the file is gone or cannot be read: discarding loses that work for good.`;
  };
  const reason = () => (pending()?.type === "install-update" ? "The update installs and restarts the app afterwards." : "");
  return (
    <Modal
      open={pending() !== null}
      rank="guard"
      title="Unsaved changes"
      footerGap="sm"
      footerFlush
      size="sm"
      locked={busy()}
      onClose={() => session().setPendingLeave(null)}
      footer={
        <>
          <Button disabled={busy()} onPress={() => session().setPendingLeave(null)}>
            Cancel
          </Button>
          <Button variant="outline" testID="discard-all" disabled={busy()} onPress={() => void session().handleLeaveDiscard()}>
            Discard all
          </Button>
          <Button
            variant="filled"
            testID="save-all"
            loading={busy()}
            onPress={() => {
              flushPendingEdits();
              void session().handleLeaveSaveAll();
            }}
          >
            Save all
          </Button>
        </>
      }
    >
      <View class="gap-4">
        <Text class="text-sm text-popover-foreground">
          {count() === 1 ? "1 prayer has unsaved changes." : `${count()} prayers have unsaved changes.`}
        </Text>
        <If when={loss()}>
          <Text testID="discard-loses" class="text-sm text-muted-foreground">
            {loss()}
          </Text>
        </If>
        <If when={reason()}>
          <Text class="text-sm text-muted-foreground">{reason()}</Text>
        </If>
      </View>
    </Modal>
  );
}

function DeletePrayer() {
  const pending = pick((s) => s.pendingDelete);
  const busy = pick((s) => s.deleteBusy);
  /** The Trash would not take it (a network drive): asked again, for good. */
  const forGood = pick((s) => s.deleteForGood);
  const trashes = pick((s) => s.trashes);
  const entries = pick((s) => s.sidebarEntries);
  /** Edits of it that are nowhere but here go with it. */
  const edited = pick((s) => {
    const path = s.pendingDelete?.path;
    return path !== undefined && (path in s.unsaved || dirtyLayoutPaths(s.library?.root ?? null).includes(path));
  });
  /** The Prayer by its title; by its file where there is none, or two share it. */
  const name = () => {
    const entry = pending();
    const title = entry?.title?.trim();
    const shared = entries().filter((other) => other.title?.trim() === title).length > 1;
    return `“${(title && !shared ? title : entry?.path.replace(/\.json$/i, "")) ?? ""}”`;
  };
  return (
    <ConfirmDialog
      open={pending() !== null}
      title="Delete prayer?"
      message={`${
        forGood()
          ? `${name()} cannot be moved to the ${TRASH}. Delete it for good?`
          : trashes()
            ? `Move ${name()} to the ${TRASH}?`
            : `Delete ${name()}? This cannot be undone.`
      }${edited() ? " Its unsaved changes are lost." : ""}`}
      confirmLabel={forGood() ? "Delete for good" : trashes() ? `Move to ${TRASH}` : "Delete"}
      loading={busy()}
      onClose={() => session().setPendingDelete(null)}
      onConfirm={() => {
        const entry = session().pendingDelete;
        if (!entry) return;
        void session().deleteEntry(entry);
      }}
    />
  );
}

export function LeaveDialogs() {
  return (
    <>
      <UnsavedChanges />
      <DeletePrayer />
      <WhatsNew />
    </>
  );
}
