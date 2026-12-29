/** What's new after an update: the unseen releases open, older ones as a list of dates. */
import { signal, Text, View, type ViewRef } from "nsh";
import {
  newestNotesVersion,
  noteGroups,
  notesForRunning,
  openVersions,
  RELEASE_NOTES,
  shouldShowWhatsNew,
  type ReleaseNotesEntry,
} from "@orthodox-prayer-toolkit/editor/releaseNotes";
import { loadLastSeenWhatsNew, saveLastSeenWhatsNew } from "@orthodox-prayer-toolkit/editor/whatsNewPrefs";
import { notesHeading } from "@orthodox-prayer-toolkit/editor/versionLabel";
import { loadRecentLibraries } from "@orthodox-prayer-toolkit/editor/recentLibraries";
import { Button } from "../../ui/Button";
import { createGlide, GlideFill, type Glide } from "../../ui/GlideHover";
import { Icon } from "../../ui/Icon";
import { Modal } from "../../ui/Modal";
import { Pressable } from "../../ui/Pressable";
import { GROW, SHRINK } from "../../ui/motion";
import { api } from "../../platform/api";

function Notes(props: { entry: ReleaseNotesEntry }) {
  return (
    <View class="gap-3">
      <Each of={noteGroups(props.entry)}>
        {(group) => (
          <View class="gap-1.5">
            <If when={group().heading}>
              <Text role="header" class="text-xs font-semibold text-muted-foreground">
                {group().heading}
              </Text>
            </If>
            <Each of={group().items}>
              {(item) => (
                <View class="flex-row">
                  {/* A list disc, rounder and larger than the "•" glyph. */}
                  <View class="h-[20.3px] w-4 justify-center pl-[3px]">
                    <View class="size-[5px] rounded-full bg-muted-foreground" />
                  </View>
                  <Text class="min-w-0 flex-1 text-sm leading-[20.3px] text-popover-foreground">{item()}</Text>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}

/** An older release: its date, which opens it in place. */
function OlderRelease(props: { entry: ReleaseNotesEntry; glide: Glide }) {
  const open = signal(false);
  let box: ViewRef | null = null;
  const toggle = () => {
    box?.animateLayout(open() ? SHRINK : GROW);
    open.set(!open());
  };
  return (
    <View ref={(node) => (box = node)} class="overflow-hidden">
      <View {...props.glide.row(() => props.entry.version)}>
        <GlideFill glide={props.glide} id={props.entry.version} />
        <Pressable
          testID={`release:${props.entry.version}`}
          accessibilityLabel={notesHeading(props.entry.version)}
          expanded={open()}
          onPress={toggle}
          class="min-h-8 flex-row items-center justify-between rounded-md px-2"
        >
          <Text class="text-sm text-popover-foreground">{notesHeading(props.entry.version)}</Text>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={14} />
        </Pressable>
      </View>
      <If when={open()}>
        <View class="px-2 pb-3 pt-1">
          <Notes entry={props.entry} />
        </View>
      </If>
    </View>
  );
}

export function WhatsNew() {
  const open = signal(false);
  const version = signal("");
  /** As it was when the app started: dismissing writes the new one. */
  const lastSeen = loadLastSeenWhatsNew();
  const glide = createGlide();
  void api
    .getAppInfo()
    .then((info) => info.version)
    .catch(() => newestNotesVersion(RELEASE_NOTES))
    .then((running) => {
      version.set(running);
      // The very first start: nothing is new to whoever has not used the app.
      if (lastSeen === null && loadRecentLibraries().length === 0) return saveLastSeenWhatsNew(running);
      open.set(shouldShowWhatsNew({ lastSeen, runningVersion: running, notes: RELEASE_NOTES }));
    });
  const dismiss = () => {
    saveLastSeenWhatsNew(version());
    open.set(false);
  };
  const entries = () => (version() ? notesForRunning(RELEASE_NOTES, version()) : []);
  const unseen = () => openVersions(RELEASE_NOTES, lastSeen, version());
  const fresh = () => entries().filter((e) => unseen().includes(e.version));
  const older = () => entries().filter((e) => !unseen().includes(e.version));
  return (
    <Modal
      open={open() && entries().length > 0}
      rank="waits"
      title="What’s new"
      size="md"
      cap={576}
      onClose={dismiss}
      footer={
        <Button variant="filled" onPress={dismiss}>
          Got it
        </Button>
      }
    >
      <View testID="whats-new" class="gap-6 pb-2">
        <Each of={fresh()} key={(e) => e.version}>
          {(entry) => (
            <View class="gap-3">
              <Text role="header" class="text-base font-semibold text-popover-foreground">
                {notesHeading(entry().version)}
              </Text>
              <Notes entry={entry()} />
            </View>
          )}
        </Each>
        <If when={older().length > 0}>
          {/* The rows' own padding lines their dates up with the text above. */}
          <View class="-mx-2">
            <Each of={older()} key={(e) => e.version}>
              {(entry) => <OlderRelease entry={entry()} glide={glide} />}
            </Each>
          </View>
        </If>
      </View>
    </Modal>
  );
}
