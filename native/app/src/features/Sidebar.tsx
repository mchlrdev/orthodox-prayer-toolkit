/** The Library sidebar (PrayerList.tsx): the Prayers, or the Assistant. */
import { ShowFile } from "./ShowFile";
import { computed, List, signal, Text, View } from "nsh";
import { recentLibraryLabel } from "@orthodox-prayer-toolkit/editor/recentLibraries";
import type { LibraryEntry } from "@orthodox-prayer-toolkit/editor/library";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import { Button, IconButton } from "../ui/Button";
import { Pressable } from "../ui/Pressable";
import { createGlide, GlideFill } from "../ui/GlideHover";
import { PRESS, ROW_PRESS } from "../ui/motion";
import { TextField } from "../ui/Field";
import { Menu, RightClick, type MenuEntry } from "../ui/Menu";
import { Alert, Badge } from "../ui/Feedback";
import { Tip } from "../ui/Tip";
import { dirtyLayoutPaths } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { pick, session, stillHere } from "../app/store";
import {
  appSettings,
  librarySettings,
  newLibrary,
  overlayMode,
  prayerSettings,
  renamingFile,
  sidebars,
} from "../app/ui";
import { openLibrary } from "../app/commands";
import { askAgain, undecided } from "../recovery";
import { guardLibrary, newPrayer, openImport, selectEntry } from "../import/store";
import { sidebarMode } from "../import/ui";
import { ChatPane } from "../import/ChatPane";
import { Icon } from "../ui/Icon";
import { shortcut } from "../platform/shortcut";

/** While unsaved work of an app that stopped waits. */
const recoveryItems = (): MenuEntry[] =>
  undecided().length > 0 ? [{ label: "Restore unsaved changes…", icon: "arrow-back-up", onSelect: askAgain }] : [];

function libraryItems(): MenuEntry[] {
  const busy = session().busy;
  return [
    {
      label: "New prayer",
      icon: "plus",
      shortcut: shortcut("Mod+N"),
      disabled: busy,
      onSelect: newPrayer,
    },
    { label: "Import…", icon: "clipboard-text", disabled: busy, onSelect: () => openImport() },
    { divider: true },
    { label: "Refresh", icon: "refresh", disabled: busy, onSelect: () => session().requestReloadLibrary() },
    { label: "Library settings", icon: "settings", onSelect: () => librarySettings.set(true) },
    ...recoveryItems(),
  ];
}

function openRecent(path: string): void {
  guardLibrary(
    () =>
      void session()
        .openRecentLibrary(path)
        .then((cleared) => {
          if (cleared) librarySettings.set(false);
        }),
  );
}

async function openSelected(entry: LibraryEntry): Promise<void> {
  flushPendingEdits();
  const opened = session().openEntry(entry);
  if (overlayMode()) sidebars.update((s) => ({ ...s, libraryCollapsed: true }));
  await opened;
}

const select = (entry: LibraryEntry): void => selectEntry(entry, (chosen) => void openSelected(chosen));

/** Open the file with its name ready to be changed. */
const rename = (entry: LibraryEntry): void =>
  selectEntry(entry, (chosen) => {
    const still = stillHere("library");
    void openSelected(chosen).then(() => {
      // The same path in another Library is another file.
      if (still() || session().selectedPath !== chosen.path || !session().draft) return;
      renamingFile.set(true);
      prayerSettings.set(true);
    });
  });

/** A file as the lists name it: where it lies, without the ending every Prayer has. */
const fileStem = (path: string): string => path.replace(/\.json$/i, "");

/** The title; a file that cannot be read goes by its name. */
const rowTitle = (entry: LibraryEntry): string => entry.title?.trim() || fileStem(entry.path.replace(/^.*[\\/]/, ""));

export function Sidebar() {
  const libraryRoot = pick((s) => s.library?.root ?? null);
  // The filter's text belongs to the Library it was typed in.
  const typed = signal({ root: "", text: "" });
  const query = () => (typed().root === libraryRoot() ? typed().text : "");
  const filterBy = (text: string) => typed.set({ root: libraryRoot() ?? "", text });
  const folderLabel = pick((s) => s.folderLabel);
  const description = pick((s) => s.library?.manifest?.description ?? "");
  const entries = pick((s) => s.sidebarEntries);
  /** Files sharing a name (ids are unique ignoring case). */
  const collisionRows = pick((s) => JSON.stringify(s.library?.collisions ?? []));
  const collisions = computed(() => JSON.parse(collisionRows()) as { id: string; paths: string[] }[]);
  const selectedPath = pick((s) => s.selectedPath);
  const unsaved = pick((s) => [...Object.keys(s.unsaved), ...dirtyLayoutPaths(s.library?.root ?? null)].join("\n"));
  const unsavedSet = computed(() => new Set(unsaved().split("\n")));
  const recent = pick((s) => s.recentLibraries);
  const busy = pick((s) => s.busy);

  const filtered = computed(() => {
    const q = query().trim().toLowerCase();
    const all = entries();
    if (!q) return all;
    return all.filter((e) =>
      `${e.id ?? ""} ${e.title ?? ""} ${e.description ?? ""} ${e.path}`.toLowerCase().includes(q),
    );
  });

  const recentEntries = (): MenuEntry[] => {
    const list = recent().slice(0, 8);
    if (list.length === 0) return [];
    return [
      { divider: true },
      { heading: "Recent" },
      ...list.map((entry): MenuEntry => {
        const current = entry.path === libraryRoot();
        const label = recentLibraryLabel(entry.path);
        return {
          label: current ? `${label} (current)` : label,
          detail: entry.path,
          disabled: busy() || current,
          onSelect: () => openRecent(entry.path),
          remove: {
            label: `Remove ${label} from recent`,
            onPress: () => session().removeRecentLibrary(entry.path),
          },
        };
      }),
    ];
  };

  const headerMenu = (): MenuEntry[] => [
    { label: "Open library…", icon: "folder-open", shortcut: shortcut("Mod+O"), onSelect: openLibrary },
    { label: "New library…", icon: "folder-plus", onSelect: () => guardLibrary(() => newLibrary.set(true)) },
    ...recentEntries(),
    { divider: true },
    { label: "App settings", icon: "adjustments", shortcut: shortcut("Mod+,"), onSelect: () => appSettings.set(true) },
    ...(libraryRoot()
      ? ([
          { label: "Library settings", icon: "settings", onSelect: () => librarySettings.set(true) },
          { label: "Import…", icon: "clipboard-text", disabled: busy(), onSelect: () => openImport() },
          { label: "Refresh", icon: "refresh", disabled: busy(), onSelect: () => session().requestReloadLibrary() },
          ...recoveryItems(),
        ] satisfies MenuEntry[])
      : []),
  ];

  const rowEntries = (entry: LibraryEntry): MenuEntry[] => [
    ...(selectedPath() === entry.path ? [] : [{ label: "Open", icon: "file-text" as const, onSelect: () => select(entry) }]),
    { label: "Save a copy…", icon: "file-export", onSelect: () => void session().exportPrayerFile(entry) },
    { label: "Delete…", icon: "trash", accent: true, onSelect: () => session().setPendingDelete(entry) },
  ];

  const glide = createGlide();
  /** A title two Prayers share: their rows name the file too. */
  const sharedTitles = computed(() => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const e of entries()) {
      const title = rowTitle(e);
      (seen.has(title) ? twice : seen).add(title);
    }
    return twice;
  });

  function PrayerRow(props: { entry: () => LibraryEntry }) {
    const entry = props.entry;
    const active = () => selectedPath() === entry().path;
    const dirty = () => unsavedSet().has(entry().path);
    const menuOpen = signal(false);
    const second = () => (sharedTitles().has(rowTitle(entry())) ? fileStem(entry().path) : (entry().description ?? ""));
    return (
      <RightClick
        // The seam under the row is its own: the pointer holds on to it there.
        class="pb-0.5"
        entries={() => rowEntries(entry())}
        onOpenChange={(open) => menuOpen.set(open)}
        trigger={
          <View>
            <Pressable
              testID={`prayer:${entry().id ?? entry().path}`}
              accessibilityLabel={`${rowTitle(entry())}${sharedTitles().has(rowTitle(entry())) ? `, ${fileStem(entry().path)}` : ""}${dirty() ? ", unsaved changes" : ""}`}
              accessibilityState={{ selected: active() }}
              onPress={() => select(entry())}
              // A long title is cut in the row.
              tooltip={<Tip>{rowTitle(entry())}</Tip>}
              class={`flex-row items-center gap-1 rounded-lg border-transparent py-0.5 pl-0.5 dark:border ${active() ? "pr-9" : "pr-3"} ${ROW_PRESS} ${active() ? "bg-row-hover dark:border-border" : menuOpen() ? "bg-row-hover" : ""}`}
              style={PRESS}
              hitSlop={{ bottom: 2 }}
              {...glide.row(() => entry().path, () => active() || menuOpen())}
            >
              <GlideFill glide={glide} id={entry().path} off={active() || menuOpen()} class="rounded-lg bg-row-hover" />
              <View class="min-w-0 flex-1 px-2.5 py-2">
                <View class="flex-row items-center gap-1.5">
                  <If when={dirty()}>
                    <View testID="dirty-dot" class="size-[7px] rounded-full bg-brand" />
                  </If>
                  <Text class="line-clamp-1 min-w-0 flex-1 text-[13px] font-[550] leading-[20px] tracking-[-0.13px] text-foreground">
                    {rowTitle(entry())}
                  </Text>
                </View>
                <If when={second()}>
                  <Text class="mt-px line-clamp-1 text-[11px] leading-[17px] text-muted-foreground">{second()}</Text>
                </If>
              </View>
              <If when={!entry().valid}>
                <View
                  tooltip={
                    <Tip>
                      {entry()
                        .errors.slice(0, 5)
                        .map((err) => plainProblem(err))
                        .join("\n")}
                    </Tip>
                  }
                >
                  <Badge variant="filled">!</Badge>
                </View>
              </If>
            </Pressable>
            {/* The row's menu for whoever does not right-click. */}
            <If when={active()}>
              <View class="absolute bottom-0 right-1.5 top-0 justify-center">
                <Menu entries={rowEntries(entry())} trigger={<IconButton icon="dots" size={24} label={`Actions for ${rowTitle(entry())}`} testID="row-menu" />} />
              </View>
            </If>
          </View>
        }
      />
    );
  }

  return (
    <View class="min-h-0 flex-1 gap-3">
      <View class="shrink-0 gap-1">
        <View class="flex-row items-center gap-2 px-1 py-0.5">
          <Menu
            width={330}
            entries={headerMenu()}
            trigger={<IconButton icon="dots" iconSize={18} label="Library menu" />}
          />
          <Text
            class={`line-clamp-1 min-w-0 flex-1 pb-0.5 text-[13px] ${libraryRoot() ? "font-semibold text-foreground" : "font-medium text-muted-foreground"}`}
          >
            {libraryRoot() ? (folderLabel() ?? "Library") : "No library"}
          </Text>
        </View>
        <If when={description() && libraryRoot()}>
          <Text class="px-1 pb-0.5 text-xs leading-4 text-muted-foreground">{description()}</Text>
        </If>
      </View>

      {/* The Assistant works on a Library's Prayers. */}
      <If when={libraryRoot()}>
        <ModeSwitch />
      </If>

      <If when={libraryRoot() && sidebarMode() === "assistant"}>
        <ChatPane />
      </If>

      <If when={libraryRoot() && sidebarMode() === "library" && entries().length > 0}>
        <View class="shrink-0 flex-row items-center gap-1.5">
          <TextField
            size="xs"
            icon="search"
            class="min-w-0 flex-1"
            testID="filter"
            name="Filter prayers"
            placeholder="Filter prayers…"
            value={query()}
            onChange={filterBy}
          />
          <IconButton
            icon="plus"
            iconSize={18}
            label="New prayer"
            tip
            onPress={newPrayer}
          />
        </View>
      </If>

      <If when={sidebarMode() === "library"}>
        <Each of={collisions()} key={(c) => c.id}>
          {(collision) => (
            <Alert title={`${collision().paths.length} files are stored as “${collision().id}”`}>
              <Each of={collision().paths} key={(path) => path}>
                {(path) => {
                  const entry = () => entries().find((e) => e.path === path());
                  return (
                    <View class="flex-row items-center gap-2">
                      <Pressable accessibilityLabel={`Open ${fileStem(path())}`} onPress={() => entry() && select(entry()!)} class="min-w-0 flex-1 items-start rounded-md">
                        <Text class="line-clamp-1 text-xs text-foreground underline">{fileStem(path())}</Text>
                      </Pressable>
                      {/* A file that cannot be opened is renamed where it lies. */}
                      <If when={entry()?.valid} else={<ShowFile path={path()} />}>
                        <Button size="compact" label={`Rename ${fileStem(path())}`} onPress={() => entry() && rename(entry()!)}>
                          Rename
                        </Button>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </Alert>
          )}
        </Each>
      </If>

      <If when={sidebarMode() === "library" && libraryRoot()}>
        <RightClick
          class="min-h-0 flex-1"
          entries={libraryItems}
          trigger={
            <View class="min-h-0 flex-1">
              <If
                when={entries().length > 0}
                else={
                  <View testID="no-prayers" class="gap-3 px-1.5 py-3">
                    <Text class="text-sm text-muted-foreground">No prayers yet</Text>
                    <View class="flex-row gap-2">
                      <Button size="xs" variant="filled" testID="first-prayer" disabled={busy()} onPress={newPrayer}>
                        New prayer
                      </Button>
                      <Button size="xs" testID="first-import" disabled={busy()} onPress={() => openImport()}>
                        Import…
                      </Button>
                    </View>
                  </View>
                }
              >
                <List
                  testID="prayer-list"
                  each={filtered()}
                  keyExtractor={(e) => e.path}
                  estimatedItemSize={60}
                  class="flex-1"
                  footer={() => (
                    <If when={filtered().length === 0}>
                      <View class="gap-2 px-3 py-4">
                        <Text class="text-sm text-muted-foreground">No matching prayers</Text>
                        <View class="flex-row">
                          <Button size="xs" testID="clear-filter" onPress={() => filterBy("")}>
                            Clear filter
                          </Button>
                        </View>
                      </View>
                    </If>
                  )}
                >
                  {(entry) => <PrayerRow entry={entry} />}
                </List>
              </If>
            </View>
          }
        />
      </If>
    </View>
  );
}

/** Library | Assistant, above the list. */
function ModeSwitch() {
  const item = (value: "library" | "assistant", label: string, icon: "list" | "message") => (
    <Pressable
      testID={`mode:${value}`}
      accessibilityLabel={label}
      accessibilityState={{ selected: sidebarMode() === value }}
      onPress={() => sidebarMode.set(value)}
      class={`h-6 flex-1 flex-row items-center justify-center gap-1.5 rounded-md active:scale-[0.98] ${sidebarMode() === value ? "bg-popover shadow-sm" : "hover:bg-hover"}`}
      style={PRESS}
    >
      <Icon name={icon} size={13} class={sidebarMode() === value ? "tint-foreground" : "tint-muted-foreground"} />
      <Text class={`text-xs font-medium leading-4 ${sidebarMode() === value ? "text-foreground" : "text-muted-foreground"}`}>{label}</Text>
    </Pressable>
  );
  return (
    <View accessibilityLabel="Sidebar" class="mt-2 shrink-0 flex-row rounded-lg bg-hover-strong p-0.5">
      {item("library", "Library", "list")}
      {item("assistant", "Assistant", "message")}
    </View>
  );
}
