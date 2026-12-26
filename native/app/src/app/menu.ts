/** The macOS menu bar (main.ts `buildAppMenu`); elsewhere the window has none. */
import { computed, effect, openUrl, untracked } from "nsh";
import { Menu } from "nsh/desktop";
import { dirtyLayoutPaths } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { dialogOpen, menuCommand } from "./commands";
import { liveFind, liveSession } from "./store";
import { uncommitted } from "./ui";
import { draftFinder, hasDraft, liveImports } from "../import/store";
import { closing } from "../platform/api";
import { bringForward, windowOpen } from "./lifecycle";
import { checkForUpdates } from "../updates/app";

const RELEASES = "https://github.com/mchlrdev/orthodox-prayer-toolkit/releases";

/** What a command needs to act; its entry is dimmed without it. */
function abilities() {
  const s = liveSession();
  // With no window the menu reaches nothing.
  const free = windowOpen() && !dialogOpen(s);
  const draft = hasDraft();
  const prayer = free && !draft && Boolean(s.draft);
  const text = free && (draft || Boolean(s.draft));
  const layouts = dirtyLayoutPaths(s.library?.root ?? null);
  const unsaved = !draft && s.selectedPath !== null && (s.selectedPath in s.unsaved || layouts.includes(s.selectedPath));
  // Dimmed as the toolbar's Save; ⌘S still goes to the choice.
  const conflict = Boolean(s.diskConflict) || s.layoutConflict;
  return {
    any: free,
    library: free && Boolean(s.library),
    content: free && (draft || Boolean(s.library)),
    prayer,
    text,
    find: text && (draft ? draftFinder.live() : liveFind()).state.open,
    save: windowOpen() && (draft ? free && (liveImports().draft.prayer?.structure.length ?? 0) > 0 : !conflict && (unsaved || uncommitted())),
    saveAll: windowOpen() && !draft && (s.unsavedCount > 0 || layouts.length > 0 || uncommitted()),
  };
}

export function installMenu(): void {
  // Set again only when what can be done changes.
  const now = computed(() => JSON.stringify(abilities()));
  effect(() => {
    const can = JSON.parse(now()) as ReturnType<typeof abilities>;
    untracked(() => setMenu(can));
  });
}

function setMenu(can: ReturnType<typeof abilities>): void {
  const send = (command: string) => () => {
    if (windowOpen()) menuCommand(command);
  };
  const item = (label: string, command: string, able: boolean, shortcut?: string) => ({
    label,
    shortcut,
    disabled: !able,
    onSelect: send(command),
  });
  Menu.setApplicationMenu([
    {
      label: "Orthodox Prayer Toolkit",
      submenu: [
        { role: "about" },
        { type: "separator" },
        item("Settings…", "settings", can.any, "mod+,"),
        // updates: a result is shown even with no window, so it opens one.
        { label: "Check for Updates…", onSelect: () => void bringForward().then(() => checkForUpdates("menu")) },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "showAll" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        item("New Prayer", "new-prayer", can.library, "mod+n"),
        item("Open Library…", "open-library", can.any, "mod+o"),
        { type: "separator" },
        item("Import…", "import", can.library),
        item("Export…", "export", can.prayer),
        { type: "separator" },
        item("Save", "save", can.save, "mod+s"),
        item("Save All", "save-all", can.saveAll, "mod+shift+s"),
        item("Save a Copy…", "save-copy", can.prayer),
        { type: "separator" },
        // Not `role: "close"`: nsh makes the first menu with one the Window menu.
        { label: "Close", shortcut: "mod+w", onSelect: () => windowOpen() && closing.pressClose() },
      ],
    },
    {
      label: "Edit",
      submenu: [
        // Roles: the Prayer text and the app's undo across Blocks bind the key
        // (commands.ts, editor/editKeys.ts); a text field keeps its own.
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        item("Find…", "toggle-find", can.text, "mod+f"),
        item("Find Next", "find-step", can.find, "mod+g"),
        { type: "separator" },
        item("Speaker…", "assign-speaker", can.text, "mod+shift+p"),
      ],
    },
    {
      label: "View",
      submenu: [
        item("Pages", "pages", can.prayer),
        item("Library Sidebar", "toggle-library", can.any),
        item("Content Sidebar", "toggle-content", can.content),
        { type: "separator" },
        { role: "toggleFullScreen" },
      ],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    { label: "Help", submenu: [{ label: "GitHub Releases", onSelect: () => void openUrl(RELEASES) }] },
  ]);
}
