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

/** Ask prayer cells to commit pending typing (before save, leave, export, find). */
export const FLUSH_EDITS_EVENT = "opt:flush-edits";

export function flushPendingEdits(): void {
  window.dispatchEvent(new Event(FLUSH_EDITS_EVENT));
}

/**
 * Fired when a cell's uncommitted flag appears or clears. Chrome can enable
 * Save without committing on every keystroke.
 */
export const UNCOMMITTED_CHANGE_EVENT = "opt:uncommitted-change";

export function notifyUncommittedChange(): void {
  window.dispatchEvent(new Event(UNCOMMITTED_CHANGE_EVENT));
}

export function hasUncommittedEdits(
  root: Pick<ParentNode, "querySelector"> = document,
): boolean {
  return root.querySelector("[data-uncommitted]") !== null;
}
