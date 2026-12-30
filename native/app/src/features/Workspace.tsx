/** The open Prayer: header, find and replace, text or pages (PrayerWorkspace.tsx). */
import { findFrom } from "../editor/handle";
import { cleanup, computed, effect, keymap, signal, Text, untracked, View, type InputRef, type ViewRef } from "nsh";
import { locateValidationErrors, resolveDisplayTitle, type ValidationError } from "@orthodox-prayer-toolkit/core";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { dirtyLayoutPaths } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import { Button, IconButton } from "../ui/Button";
import { TextField } from "../ui/Field";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { Badge } from "../ui/Feedback";
import { ConfirmDialog } from "../ui/Modal";
import { ConfirmButton } from "../ui/ConfirmButton";
import { find, pick, pickFind, prayerFinder, session } from "../app/store";
import { conflictAsked, editorApi, exportOpen, libraryPane, librarySettings, prayerSettings, uncommitted } from "../app/ui";
import { save } from "../app/commands";
import { shortcut, TRASH } from "../platform/shortcut";
import { EditorHost } from "./EditorHost";
import { FindPanel, ReplaceAllDialog } from "./FindPanel";
import { PrintView } from "../print/PrintView";
import { printActive, togglePrintView } from "../print/state";
import { Pressable } from "../ui/Pressable";
import { Segmented } from "../ui/Choice";

export function Workspace() {
  const prayer = pick((s) => s.draft);
  const visible = pick((s) => s.visibleVariants);
  const errors = pick((s) => s.draftErrors);
  const warnings = pick((s) => s.draftWarnings);
  const busy = pick((s) => s.busy);
  // A changed print layout is a change of its Prayer.
  const dirty = pick((s) =>
    s.selectedPath ? s.selectedPath in s.unsaved || dirtyLayoutPaths(s.library?.root ?? null).includes(s.selectedPath) : false,
  );
  const diskConflict = pick((s) => s.diskConflict);
  const layoutConflict = pick((s) => s.layoutConflict);
  const conflict = () => diskConflict() ?? (layoutConflict() ? "changed" : null);
  const restoredNewer = pick((s) => s.restoredNewer);
  const layoutBroken = pick((s) => s.layoutUnreadable);
  const layoutUnsaved = pick((s) => s.layoutUnsaved);
  // Said before it happens: on the pages, where a change is made, and wherever one waits to be saved.
  const damaged = () => layoutBroken() === "damaged" && (printActive() || layoutUnsaved());
  const open = pickFind((f) => f.state.open);
  const libraryOpen = pick((s) => Boolean(s.library));

  // Named in the Library's default language, as in the sidebar.
  const preferred = pick((s) => s.library?.manifest?.defaultVariant ?? null);
  const file = pick((s) => s.selectedPath);
  const title = () => {
    const p = prayer();
    return p ? resolveDisplayTitle(p, preferred()) : "";
  };
  const located = computed(() => {
    const p = prayer();
    return p ? locateValidationErrors(p, errors()) : [];
  });
  const issuesOpen = signal(false);
  const words = (problem: ValidationError) => plainProblem(problem, { prayer: prayer() ?? undefined });

  const jump = (blockId: string) => {
    issuesOpen.set(false);
    editorApi()?.reveal(blockId, "center");
    editorApi()?.flash(blockId);
  };

  function Issues() {
    const count = () => errors().length;
    const warned = () => warnings().length;
    const label = () =>
      count() > 0
        ? `${count()} ${count() === 1 ? "issue" : "issues"}`
        : `${warned()} ${warned() === 1 ? "warning" : "warnings"}`;
    const accessible = () =>
      count() > 0
        ? `${label()}${warned() > 0 ? `, ${warned()} warning${warned() === 1 ? "" : "s"}` : ""}`
        : label();
    return (
      <Popover
        width={340}
        open={issuesOpen()}
        onOpenChange={(next) => issuesOpen.set(next)}
        trigger={
          <Pressable testID="issues" accessibilityLabel={accessible()} class="rounded-full">
            <Badge variant={count() > 0 ? "filled" : "gray"} icon="alert-triangle">
              {label()}
            </Badge>
          </Pressable>
        }
      >
        <View class="gap-1.5">
          <If when={count() > 0}>
            <Text class="text-xs text-muted-foreground">Fix these before saving.</Text>
            <Each of={located()}>
              {(item) => (
                <Pressable
                  disabled={!item().blockId}
                  accessibilityLabel={words(item().error)}
                  onPress={() => jump(item().blockId!)}
                  class="items-start rounded-md px-2 py-1 hover:bg-hover"
                >
                  <Text class="text-sm text-popover-foreground">{words(item().error)}</Text>
                </Pressable>
              )}
            </Each>
          </If>
          <If when={warned() > 0}>
            <Text class={`text-xs font-semibold text-muted-foreground ${count() > 0 ? "mt-1.5" : ""}`}>
              Warnings
            </Text>
            <Text class="text-xs text-muted-foreground">Does not block saving.</Text>
            <Each of={warnings()}>
              {(warning) => (
                <View class="px-2 py-1">
                  <Text class="text-sm text-muted-foreground">{words(warning())}</Text>
                </View>
              )}
            </Each>
          </If>
        </View>
      </Popover>
    );
  }

  return (
    <View testID="workspace" class="min-h-0 flex-1 bg-background">
      <View class="shrink-0 border-b border-border bg-glass">
        {/* Clear of the sidebar buttons, which sit in these corners when a sidebar is away. */}
        <View class="flex-row items-center justify-between gap-3 px-8 pb-2.5 pt-3">
          <View class="min-w-0 flex-1 flex-row items-center gap-3">
            <Segmented
              name="View"
              size="xs"
              iconsOnly
              class="w-[64px] shrink-0"
              value={printActive() ? "pages" : "text"}
              onChange={(v) => {
                if ((v === "pages") !== printActive()) togglePrintView();
              }}
              options={[
                { value: "text", label: "Text", icon: "file-text" },
                { value: "pages", label: "Pages", icon: "columns-2" },
              ]}
            />
            <View class="min-w-0 shrink">
              <Text role="header" testID="title" class="line-clamp-1 text-[15px] font-semibold leading-[18px] text-foreground">
                {title()}
              </Text>
              <Text testID="file-name" class="line-clamp-1 text-[10px] leading-[13px] text-muted-foreground">
                {file() ?? ""}
              </Text>
            </View>
            <If when={dirty()}>
              <Badge>Unsaved</Badge>
            </If>
            <If when={errors().length > 0 || warnings().length > 0}>
              <Issues />
            </If>
          </View>
          <View class="flex-row items-center gap-1.5">
            <IconButton
              icon="search"
              size={22}
              label="Find"
              tip={`Find (${shortcut("Mod+F")})`}
              pressed={open()}
              onPress={() => find().toggleFind({ from: findFrom() })}
            />
            <If when={libraryOpen()}>
              <IconButton
                icon="palette"
                size={22}
                label="Kind styles"
                tip="Kind styles (whole Library)"
                onPress={() => {
                  libraryPane.set("styles");
                  librarySettings.set(true);
                }}
              />
            </If>
            <IconButton icon="settings" size={22} label="Prayer settings" tip onPress={() => prayerSettings.set(true)} />
            <IconButton
              icon="download"
              size={22}
              label="Export"
              tip
              onPress={() => {
                flushPendingEdits();
                exportOpen.set(true);
              }}
            />
            <Button
              variant="filled"
              size="xs"
              testID="save"
              loading={busy()}
              disabled={Boolean(conflict()) || (!dirty() && !uncommitted())}
              onPress={save}
            >
              Save
            </Button>
          </View>
        </View>

        <If when={conflict() || damaged()}>
          <ConflictBanner kind={conflict()} layoutOnly={!diskConflict()} newer={restoredNewer()} />
        </If>

        <If when={open()}>
          <FindPanel finder={prayerFinder} />
        </If>
      </View>

      <If when={printActive()} else={<EditorHost />}>
        <PrintView />
      </If>

      <ReplaceAllDialog finder={prayerFinder} />
    </View>
  );
}

/**
 * The file changed or went outside the app under unsaved work: which version
 * stands. `newer`: the work was restored, and the file is newer than it. Also
 * what a save does about a print layout file that cannot be read (`kind` null:
 * nothing else to say). The buttons are the choices that work, and only those
 * (session/choices.ts).
 */
function ConflictBanner(props: { kind: "changed" | "deleted" | null; layoutOnly: boolean; newer: boolean }) {
  const busy = pick((s) => s.busy);
  const textFile = pick((s) => s.textFile);
  const textUnsaved = pick((s) => s.dirty);
  const layoutFile = pick((s) => s.layoutUnreadable);
  const layoutUnsaved = pick((s) => s.layoutUnsaved);
  const layoutWaits = pick((s) => s.layoutToChoose);
  const write = pick((s) => s.choiceWrite);
  const take = pick((s) => s.choiceTake);
  const forGood = pick((s) => s.choiceForGood);
  let first: ViewRef | null = null;
  let seen = untracked(conflictAsked);
  effect(() => {
    const asked = conflictAsked();
    if (asked !== seen) first?.focus();
    seen = asked;
  });
  const act = (run: (path: string) => unknown) => {
    const path = session().selectedPath;
    if (path) void run(path);
  };
  const other = () => act((path) => session().reloadFromDisk(path));
  const mine = () => act((path) => session().saveMyVersion(path));

  const writes = (part: "text" | "layout") => write().includes(part);
  const takes = (part: "text" | "layout") => take().includes(part);

  const textWords = () => {
    const file = textFile();
    if (file === "gone") return "Deleted outside the app";
    if (file === "newer") return "The file is from a newer version of the app";
    if (file === "damaged") return writes("text") ? `The file is damaged. Saving moves it to the ${TRASH}` : "The file is damaged";
    return props.newer ? "The file is newer than the restored changes" : "Changed outside the app";
  };
  /** A layout file that cannot be read: said where a change is made, and where one waits. */
  const unreadableWords = () => {
    if (layoutFile() === "damaged" && (printActive() || layoutUnsaved())) {
      // Without a Trash for it, no save moves it: nothing is promised.
      if (layoutWaits() && !writes("layout")) return "The print layout file is damaged";
      return `The print layout file is damaged. Saving a change moves it to the ${TRASH}.`;
    }
    return layoutFile() === "newer" && layoutUnsaved()
      ? "The print layout file is from a newer version of the app, so your layout changes cannot be saved."
      : null;
  };
  const words = () => {
    const layout = unreadableWords();
    if (props.kind === null) return layout;
    if (props.layoutOnly) return layout ?? (props.newer ? "The file is newer than the restored changes" : "Print layout changed outside the app");
    return layout ? `${textWords()}. ${layout}` : textWords();
  };

  /** Writing over a newer saved file: asked on the button. */
  const overNewer = () => props.newer && (props.layoutOnly ? !layoutFile() : textFile() === "readable");
  const writeLabel = () => {
    const left = (textUnsaved() && !writes("text")) || (layoutUnsaved() && !writes("layout"));
    if (left) return writes("text") ? "Save my text" : "Save my layout";
    return overNewer() ? "Save restored version" : "Save my version";
  };
  /** No file to take: the choice is to give the work up. */
  const discard = () =>
    takes("text") ? textFile() === "gone" || textFile() === "damaged" : layoutFile() === "damaged";
  const takeLabel = () => {
    if (discard()) return takes("text") ? "Discard my version" : "Discard my layout changes";
    // What stays behind is named with what is taken.
    if (take() === "text" && layoutWaits()) return "Use the file's text";
    if (take() === "layout" && props.kind !== null && !props.layoutOnly) return "Use the file's layout";
    return props.newer || forGood() ? "Use the file" : "Use the other version";
  };
  const takeConfirm = () => {
    if (discard()) return "Discard for good";
    return takes("text") && textFile() === "newer" ? "Discard my version" : "Discard my layout changes";
  };
  // The keys go to the first button there is.
  const ref = (node: ViewRef) => (first = node);
  const takeRef = (node: ViewRef) => {
    if (!write()) first = node;
  };
  return (
    <View role="alert" testID="disk-conflict" class="mx-5 mb-2.5 flex-row flex-wrap items-center gap-2.5 rounded-lg bg-brand-soft p-2.5">
      <Icon name="alert-triangle" size={16} class="tint-brand" />
      {/* As high as with a button, so that nothing moves when one comes. */}
      <View testID="conflict-words" class="min-h-6 min-w-0 flex-1 justify-center">
        <Text class="text-sm font-bold text-brand">{words()}</Text>
      </View>
      <If when={write() || take()}>
        <View class="flex-row gap-1.5">
          <If when={write()}>
            <If
              when={writeLabel() === "Save restored version"}
              else={
                <Button size="compact" ref={ref} testID="save-mine" loading={busy()} onPress={mine}>
                  {writeLabel()}
                </Button>
              }
            >
              <ConfirmButton
                size="compact"
                variant="default"
                ref={ref}
                testID="save-restored"
                confirm="Replace the newer file"
                loading={busy()}
                onConfirm={mine}
              >
                Save restored version
              </ConfirmButton>
            </If>
          </If>
          <If when={take()}>
            <If
              when={forGood() || discard()}
              else={
                <Button size="compact" variant="light" ref={takeRef} testID="take-other" onPress={other}>
                  {takeLabel()}
                </Button>
              }
            >
              {/* No Undo brings it back: asked on the button. */}
              <ConfirmButton
                size="compact"
                variant="light"
                ref={takeRef}
                testID={discard() ? "discard-mine" : "take-other"}
                confirm={takeConfirm()}
                onConfirm={other}
              >
                {takeLabel()}
              </ConfirmButton>
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
