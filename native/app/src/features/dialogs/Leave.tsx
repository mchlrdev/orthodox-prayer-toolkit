/** Unsaved changes, delete, Kind rename and What's new. */
import { signal, Text, View } from "nsh";
import {
  newestNotesVersion,
  notesForRunning,
  RELEASE_NOTES,
  shouldShowWhatsNew,
} from "@orthodox-prayer-toolkit/editor/releaseNotes";
import { loadLastSeenWhatsNew, saveLastSeenWhatsNew } from "@orthodox-prayer-toolkit/editor/whatsNewPrefs";
import { notesHeading } from "@orthodox-prayer-toolkit/editor/versionLabel";
import { loadRecentLibraries } from "@orthodox-prayer-toolkit/editor/recentLibraries";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { dirtyLayoutPaths } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { Button } from "../../ui/Button";
import { ConfirmDialog, Modal } from "../../ui/Modal";
import { pick, session } from "../../app/store";
import { api } from "../../platform/api";
import { TRASH } from "../../platform/shortcut";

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

function WhatsNew() {
  const open = signal(false);
  const version = signal("");
  const older = signal(false);
  void api
    .getAppInfo()
    .then((info) => info.version)
    .catch(() => newestNotesVersion(RELEASE_NOTES))
    .then((running) => {
      version.set(running);
      const lastSeen = loadLastSeenWhatsNew();
      // The very first start: nothing is new to whoever has not used the app.
      if (lastSeen === null && loadRecentLibraries().length === 0) return saveLastSeenWhatsNew(running);
      open.set(shouldShowWhatsNew({ lastSeen, runningVersion: running, notes: RELEASE_NOTES }));
    });
  const dismiss = () => {
    saveLastSeenWhatsNew(version());
    open.set(false);
  };
  const entries = () => (version() ? notesForRunning(RELEASE_NOTES, version()) : []);
  const shown = () => (older() ? entries() : entries().slice(0, 1));
  return (
    <Modal
      open={open() && entries().length > 0}
      rank="waits"
      title="What’s new"
      size="md"
      cap={576}
      onClose={dismiss}
      footer={
        <>
          <If when={!older() && entries().length > 1}>
            <Button variant="subtle" testID="older-versions" onPress={() => older.set(true)}>
              Show older versions
            </Button>
          </If>
          <View class="flex-1" />
          <Button variant="filled" onPress={dismiss}>
            Got it
          </Button>
        </>
      }
    >
      <View testID="whats-new" class="gap-4">
        <Each of={shown()} key={(e) => e.version}>
          {(entry) => (
            <View class="gap-1.5">
              <Text class="text-sm font-semibold leading-[21.7px] text-popover-foreground">{notesHeading(entry().version)}</Text>
              <View class="gap-1.5">
                <Each of={entry().items}>
                  {(item) => (
                    <View class="flex-row">
                      {/* The browser's list disc, rounder and larger than the "•" glyph. */}
                      <View class="h-[20.3px] w-4 justify-center pl-[3px]">
                        <View class="size-[5px] rounded-full bg-muted-foreground" />
                      </View>
                      <Text class="min-w-0 flex-1 text-sm leading-[20.3px] text-popover-foreground">{item()}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </View>
    </Modal>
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
