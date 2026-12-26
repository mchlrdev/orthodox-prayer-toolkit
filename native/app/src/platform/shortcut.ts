/** "Mod+N" as this desktop writes it (appCommands.ts `shortcutLabel`). */
import { platform } from "nsh";
import { shortcutLabel } from "@orthodox-prayer-toolkit/editor/appCommands";

export const isMac = platform.os === "macos";

/** What the system calls where deleted files wait. */
export const TRASH = platform.os === "windows" ? "Recycle Bin" : "Trash";

export const shortcut = (spec: string): string => shortcutLabel(spec, isMac);
