/** One handler for menu items and shortcuts (App.tsx's `commandRef`). */
import { keymap, untracked } from "nsh";
import { isAppCommand, type AppCommand, flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { onCommand, sendCommand } from "../platform/commands";
import { modalCount } from "../ui/Modal";
import { editorHandle, findFrom } from "../editor/handle";
import { find, session, type Session } from "./store";
import { printActive, togglePrintView } from "../print/state";
import { guardLibrary, draftFinder, importDialogOpen, importing, imports, newPrayer, openImport, saveOpen } from "../import/store";
import { appSettings, newLibrary, librarySettings, prayerSettings, exportOpen, newTranslationOpen, conflictAsked, editorApi } from "./ui";

/** A modal is open: most shortcuts pause (as `[aria-modal]` in the DOM). */
export function dialogOpen(s: Session = session()): boolean {
  return (
    modalCount() > 0 ||
    prayerSettings() ||
    librarySettings() ||
    appSettings() ||
    newLibrary() ||
    exportOpen() ||
    newTranslationOpen() ||
    importDialogOpen() ||
    s.createDraft !== null ||
    s.pendingDelete !== null ||
    s.pendingLeave !== null
  );
}

export function openRecent(path: string): void {
  guardLibrary(
    () =>
      void session()
        .openRecentLibrary(path)
        .then((cleared) => {
          if (cleared) librarySettings.set(false);
        }),
  );
}

export function openLibrary(): void {
  guardLibrary(
    () =>
      void session()
        .openFolder()
        .then((cleared) => {
          if (cleared) librarySettings.set(false);
        }),
  );
}

/** ⌘S: the open Prayer, or "Save to library" for an Import draft. */
export function save(): void {
  flushPendingEdits();
  if (importing()) {
    if (!dialogOpen()) saveOpen.set(true);
    return;
  }
  // A conflict is settled by its own buttons: a habitual Save writes nothing.
  if (!dialogOpen() && (session().diskConflict || session().layoutConflict)) {
    conflictAsked.set(untracked(conflictAsked) + 1);
    return;
  }
  void session().saveDraft();
}

function run(command: AppCommand): void {
  switch (command) {
    case "save":
      save();
      return;
    case "save-all":
      flushPendingEdits();
      void session().saveAll();
      return;
    case "open-library":
      if (!dialogOpen()) openLibrary();
      return;
    case "new-prayer":
      if (dialogOpen() || !session().library) return;
      newPrayer();
      return;
    case "settings":
      if (!dialogOpen()) appSettings.set(true);
      return;
    case "assign-speaker":
      if (!dialogOpen()) editorHandle()?.openSpeakerMenu();
      return;
    case "undo":
    case "redo":
      // A field with typing of its own undoes it itself.
      if (dialogOpen()) return;
      flushPendingEdits();
      // The Blocks' texts: another object when a step changed one.
      const texts = () => (importing() ? imports().draft.draft?.blocks : session().draft?.structure);
      const before = texts();
      const draft = importing() ? imports().draft : session();
      untracked(editorApi)?.follow();
      // One list, on the pages too: it holds their layout edits while they show.
      if (command === "undo") draft.undo();
      else draft.redo();
      // None there, or a layout's alone: the cell must not take a later change for it.
      if (texts() === before) untracked(editorApi)?.unfollow();
  }
}

/** Keys as the Electron app has them (`commandForKey`), Cmd on macOS. */
const KEYS: Record<string, string> = {
  "mod+s": "save",
  "mod+shift+s": "save-all",
  "mod+o": "open-library",
  "mod+n": "new-prayer",
  "mod+,": "settings",
  "mod+z": "undo",
  "mod+shift+z": "redo",
  "mod+shift+p": "assign-speaker",
  "mod+f": "toggle-find",
  "mod+alt+f": "find-replace",
  "mod+g": "find-step",
  "mod+shift+g": "find-previous",
  f3: "find-step",
  "shift+f3": "find-previous",
  "mod+shift+m": "toggle-note",
};

/**
 * Call once inside the shell. A menu item and its key may both report the same
 * press; the second within 400 ms is dropped (App.tsx does the same).
 */
export function bindCommands(mac: boolean): void {
  let last: { command: string; at: number; key: boolean } | null = null;
  const take = (command: string, key: boolean) => {
    if (last && last.command === command && last.key !== key && Date.now() - last.at < 400) return false;
    last = { command, at: Date.now(), key };
    return true;
  };

  for (const [keystroke, command] of Object.entries(KEYS)) {
    // While a field has focus, undo stays the field's own.
    const undoing = command === "undo" || command === "redo";
    keymap.bind(
      keystroke,
      () => {
        if (take(command, true)) sendCommand(command);
      },
      { when: undoing ? "notEditing" : "always" },
    );
  }
  if (!mac) keymap.bind("mod+y", () => sendCommand("redo"), { when: "notEditing" });
  keymap.bind("escape", () => sendCommand("close-find"), { when: "always", passThrough: true });
  keymapMenuEcho = (command) => take(command, false);
}

let keymapMenuEcho: (command: string) => boolean = () => true;

/** A menu item was chosen. */
export function menuCommand(command: string): void {
  if (keymapMenuEcho(command)) sendCommand(command);
}

export function listenCommands(): () => void {
  return onCommand((command) => {
    if (isAppCommand(command)) {
      run(command);
      return;
    }
    const s = session();
    const draft = importing();
    // Menu bar only.
    if (command === "import") {
      if (s.library && !dialogOpen()) openImport();
      return;
    }
    if (command === "save-copy") {
      const entry = s.sidebarEntries.find((e) => e.path === s.selectedPath);
      if (draft || !entry || dialogOpen()) return;
      flushPendingEdits();
      void session().exportPrayerFile(entry);
      return;
    }
    if (command === "export" || command === "pages") {
      if (draft || !s.draft || dialogOpen()) return;
      flushPendingEdits();
      if (command === "pages") togglePrintView();
      else exportOpen.set(true);
      return;
    }
    if (draft && command === "toggle-note" && !dialogOpen()) editorHandle()?.toggleNote();
    if ((!draft && !s.draft) || dialogOpen()) return;
    // The open Import draft is searched, not the Prayer behind it.
    const f = draft ? draftFinder.now() : find();
    const from = findFrom();
    if (command === "toggle-find") f.findShortcut({ from });
    else if (command === "find-replace") {
      f.openFind({ expandReplace: true, from });
      // As in the original, only this way in moves to the replace field.
      setTimeout(() => f.replaceInputRef.current?.focus(), 0);
    }
    else if (command === "find-step") {
      if (f.state.open) f.goNext();
    } else if (command === "find-previous") {
      if (f.state.open) f.goPrev();
    } else if (command === "close-find") {
      if (f.state.open) f.closeFind();
    } else if (command === "toggle-note" && !draft) editorHandle()?.toggleNote();
  });
}
