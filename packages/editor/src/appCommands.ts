/** App-wide commands: keyboard shortcuts and (macOS) menu items share these. */
export type AppCommand =
  | "new-prayer"
  | "open-library"
  | "save"
  | "save-all"
  | "settings"
  | "undo"
  | "redo"
  | "assign-speaker";

/** Shortcut of the Speaker dropdown on the block holding the caret. */
export const SPEAKER_SHORTCUT = "Mod+Shift+P";

export const APP_COMMANDS: readonly AppCommand[] = [
  "new-prayer",
  "open-library",
  "save",
  "save-all",
  "settings",
  "undo",
  "redo",
  "assign-speaker",
];

export function isAppCommand(value: unknown): value is AppCommand {
  return APP_COMMANDS.includes(value as AppCommand);
}

export function isMacPlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

/** Shortcut label for tooltips and menus, e.g. "⌘S" or "Ctrl+S". */
export function shortcutLabel(keys: string, mac = isMacPlatform()): string {
  if (mac) {
    return keys
      .replace(/Mod\+Alt\+/g, "⌥⌘")
      .replace(/Alt\+/g, "⌥")
      .replace(/Shift\+/g, "⇧")
      .replace(/Mod\+/g, "⌘");
  }
  return keys.replace(/Mod\+/g, "Ctrl+");
}

function listeners() {
  const set = new Set<() => void>();
  return {
    add(listener: () => void): () => void {
      set.add(listener);
      return () => void set.delete(listener);
    },
    /** Every one at once, in the order they came. */
    call(): void {
      for (const listener of [...set]) listener();
    },
  };
}

const flushes = listeners();
const focuses = listeners();

/** For what holds typing back: `listener` hands it on when asked. */
export const addFlushListener = flushes.add;

/** Ask prayer cells to commit pending typing (before save, leave, export, find). */
export const flushPendingEdits = flushes.call;

export const addWindowFocusListener = focuses.add;

/** The app says its window came to the front. */
export const windowFocused = focuses.call;

let readSelection = (): string => "";

/** The app says how the text selected in the editor is read. */
export function setSelectionSource(read: () => string): void {
  readSelection = read;
}

/** The text selected in the editor, "" when none: what Find starts with. */
export const selectedText = (): string => readSelection();
