/** The three columns, the folding sidebars and which view the middle shows (App.tsx). */
import { cleanup, computed, createMotion, effect, signal, Text, untracked, View, type Motion } from "nsh";
import { isMac } from "../platform/shortcut";
import { bindCommands, dialogOpen, listenCommands } from "../app/commands";
import { ImportWorkspace } from "../import/ImportWorkspace";
import { droppedPath } from "../import/ImportDialog";
import { hasDraft, openImport } from "../import/store";
import { onCommand } from "../platform/commands";
import { pick } from "../app/store";
import { closeOverlays, overlayMode, overlayPinned, SIDEBAR_WIDTH, sidebars, toggleContent, toggleLibrary } from "../app/ui";
import { Icon, type IconName } from "../ui/Icon";
import { Tip } from "../ui/Tip";
import { Toaster } from "../ui/Feedback";
import { PRESS, tween } from "../ui/motion";
import { Sidebar } from "./Sidebar";
import { Welcome } from "./Welcome";
import { LibraryGone } from "./LibraryGone";
import { InvalidScreen } from "./InvalidScreen";
import { Workspace } from "./Workspace";
import { Outline } from "./Outline";
import { PrintPane } from "../print/PrintPane";
import { printActive, printLibraryOpen } from "../print/state";
import { Dialogs } from "./dialogs/Dialogs";
import { Pressable } from "../ui/Pressable";

function EdgeButton(props: { side: "left" | "right"; collapsed: boolean; label: string; onPress: () => void }) {
  const icon = (): IconName => ((props.side === "left") === props.collapsed ? "chevron-right" : "chevron-left");
  // Half over the seam; inside the window when the sidebar is away.
  const offset = () => (props.collapsed ? 2 : SIDEBAR_WIDTH - 12);
  return (
    <Pressable
      accessibilityLabel={props.label}
      tooltip={<Tip>{props.label}</Tip>}
      onPress={() => props.onPress()}
      class="absolute top-4 size-6 items-center justify-center rounded-full border border-border bg-popover hover:shadow-md active:scale-[0.92]"
      style={{ ...PRESS, ...(props.side === "left" ? { left: offset() } : { right: offset() }) }}
    >
      <Icon name={icon()} size={14} />
    </Pressable>
  );
}

/** What dims the window behind a sidebar that lies over the text. */
function Backdrop() {
  const appear = createMotion({ enter: "fadeIn", ...tween("slow") });
  return (
    <Pressable accessibilityLabel="Close sidebar" onPress={closeOverlays} class="absolute inset-0 bg-backdrop" style={{ opacity: appear.opacity }} />
  );
}

export function Shell() {
  bindCommands(isMac);
  cleanup(listenCommands());

  const library = pick((s) => s.library?.root ?? null);
  const gone = pick((s) => s.libraryGone);
  const selected = pick((s) => s.selectedPath);
  const open = pick((s) => Boolean(s.draft) && s.visibleVariants.length > 0);
  const view = computed(() => {
    if (hasDraft()) return "import";
    if (selected() && !open()) return "invalid";
    if (open()) return "prayer";
    if (library()) return "pick";
    return "welcome";
  });

  // Narrow window: sidebars lie over the text; without a Prayer the Library stays.
  let was: boolean | null = null;
  effect(() => {
    const overlay = overlayMode();
    const pinned = overlayPinned(library() !== null, view());
    untracked(() => {
      const before = was;
      was = overlay;
      if (!overlay) return;
      if (pinned) sidebars.set({ libraryCollapsed: false, contentCollapsed: true });
      else if (before === null || !before) sidebars.set({ libraryCollapsed: true, contentCollapsed: true });
    });
  });

  // The pages take the room: the Library folds while they show, the saved choice stays.
  const libraryCollapsed = () => (printActive() ? !printLibraryOpen() : sidebars().libraryCollapsed);
  // Without a Library there is nothing for the right sidebar to show.
  const hasContent = () => library() !== null || hasDraft();
  const contentCollapsed = () => !hasContent() || sidebars().contentCollapsed;
  const Content = () => (
    <If when={printActive()} else={<Outline />}>
      <PrintPane />
    </If>
  );
  const pinned = () => overlayPinned(library() !== null, view());
  const backdrop = () => overlayMode() && !pinned() && (!libraryCollapsed() || !contentCollapsed());

  // Only a press on an edge button slides a sidebar in; it closes at once.
  const slides = { left: createMotion(), right: createMotion() };
  const slideIn = (side: "left" | "right") => {
    const collapsed = side === "left" ? libraryCollapsed() : contentCollapsed();
    if (!overlayMode() || collapsed) return;
    const from = side === "left" ? -SIDEBAR_WIDTH : SIDEBAR_WIDTH;
    void slides[side].play({ keyframes: { translateX: [from, 0] }, ...tween("slow") });
  };

  const panel = (side: "left" | "right", collapsed: () => boolean, slide?: Motion) => ({
    class: `${overlayMode() ? `absolute bottom-0 top-0 ${side === "left" ? "left-0" : "right-0"} bg-popover shadow-lg` : "bg-sidebar"} ${side === "left" ? "border-r" : "border-l"} border-border px-3.5 py-3 ${collapsed() ? "hidden" : ""}`,
    style: { width: SIDEBAR_WIDTH, ...(slide ? { transform: slide.transform } : null) },
  });

  const pressLeft = () => {
    if (printActive()) printLibraryOpen.set(!printLibraryOpen());
    else toggleLibrary(pinned());
    slideIn("left");
  };
  const pressRight = () => {
    toggleContent();
    slideIn("right");
  };
  // The View menu's way to the edge buttons.
  cleanup(
    onCommand((command) => {
      if (dialogOpen()) return;
      if (command === "toggle-library") pressLeft();
      else if (command === "toggle-content") pressRight();
    }),
  );

  // A file dropped anywhere on the window opens the Import dialog with it.
  const dragging = signal(false);
  const takesFiles = () => library() !== null && !dialogOpen();

  return (
    <View
      class="flex-1 flex-row overflow-hidden"
      onFileDragEnter={({ uris }) => dragging.set(uris.length > 0 && untracked(takesFiles))}
      onFileDragLeave={() => dragging.set(false)}
      onFileDrop={({ uris }) => {
        dragging.set(false);
        if (uris[0] && untracked(takesFiles)) openImport(droppedPath(uris[0]));
      }}
    >
      <If when={!overlayMode()}>
        <View testID="library-sidebar" {...panel("left", libraryCollapsed)}>
          <Sidebar />
        </View>
      </If>

      <View class="min-h-0 min-w-0 flex-1">
        <If when={gone()}>
          <LibraryGone />
        </If>
        <If when={view() === "import"}>
          <ImportWorkspace />
        </If>
        <If when={view() === "prayer"}>
          <Workspace />
        </If>
        <If when={view() === "invalid"}>
          <InvalidScreen />
        </If>
        <If when={view() === "pick"}>
          <View testID="pick" class="flex-1 items-center justify-center">
            <Text class="text-sm text-muted-foreground">Select a prayer.</Text>
          </View>
        </If>
        <If when={view() === "welcome"}>
          <Welcome />
        </If>
      </View>

      <If when={!overlayMode()}>
        <View testID="content-sidebar" {...panel("right", contentCollapsed)}>
          <Content />
        </View>
      </If>

      <If when={backdrop()}>
        <Backdrop />
      </If>
      <If when={overlayMode()}>
        <View testID="library-sidebar" {...panel("left", libraryCollapsed, slides.left)}>
          <Sidebar />
        </View>
        <View testID="content-sidebar" {...panel("right", contentCollapsed, slides.right)}>
          <Content />
        </View>
      </If>

      <EdgeButton
        side="left"
        collapsed={libraryCollapsed()}
        label={libraryCollapsed() ? "Expand library sidebar" : "Collapse library sidebar"}
        onPress={pressLeft}
      />
      <If when={hasContent()}>
        <EdgeButton
          side="right"
          collapsed={contentCollapsed()}
          label={contentCollapsed() ? "Expand content sidebar" : "Collapse content sidebar"}
          onPress={pressRight}
        />
      </If>

      <If when={dragging()}>
        <View
          class="pointer-events-none absolute inset-2 items-center justify-center rounded-[14px] border-2 border-dashed border-brand bg-glass"
        >
          <Text class="text-[15px] font-medium text-foreground">Drop to import</Text>
        </View>
      </If>

      <Dialogs />
      <Toaster />
    </View>
  );
}
