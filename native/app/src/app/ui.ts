/** Which dialogs are open, the sidebars and the appearance. */
import { readAssistantOn, writeAssistantOn } from "@orthodox-prayer-toolkit/editor/assistantPrefs";
import { signal, windowSize, setColorScheme } from "nsh";
import { loadSidebarPrefs, saveSidebarPrefs } from "@orthodox-prayer-toolkit/editor/sidebarPrefs";
import {
  loadAppearancePrefs,
  saveAppearancePrefs,
  type AppearancePrefs,
} from "@orthodox-prayer-toolkit/editor/appearancePrefs";
import { persisted } from "./store";
import type { EditorHandle } from "../editor/types";

export type PrayerPane = "prayer" | "languages" | "speakers" | "kinds";
export type LibraryPane = "library" | "styles" | "templates" | "memory";

/** Save met a conflict: the banner's first button takes the focus. */
export const conflictAsked = signal(0);
export const prayerSettings = signal(false);
export const prayerPane = signal<PrayerPane>("prayer");
/** Prayer settings were opened to give the file another name. */
export const renamingFile = signal(false);
export const librarySettings = signal(false);
export const libraryPane = signal<LibraryPane>("library");
export const appSettings = signal(false);
export const newLibrary = signal(false);
export const exportOpen = signal(false);
export const newTranslationOpen = signal(false);

/** The dialogs about the Prayer on screen: they end with its draft. */
export function closePrayerDialogs(): void {
  for (const open of [prayerSettings, renamingFile, exportOpen, newTranslationOpen]) open.set(false);
  editKind.set(null);
}

export function closeDialogs(): void {
  for (const open of [prayerSettings, librarySettings, appSettings, newLibrary, exportOpen, newTranslationOpen]) open.set(false);
  editKind.set(null);
}

/** The App setting; while off there is no Assistant and no Built-in model. */
export const assistantOn = persisted(readAssistantOn, writeAssistantOn);
export const sidebars = persisted(loadSidebarPrefs, saveSidebarPrefs);
export const appearance = persisted<AppearancePrefs>(loadAppearancePrefs, (prefs) => {
  saveAppearancePrefs(prefs);
  setColorScheme(prefs.colorScheme);
});

export const SIDEBAR_WIDTH = 280;
export const overlayMode = () => windowSize().width < 1100;

/** Narrow and without a Prayer on screen, the Library cannot be closed. */
export const overlayPinned = (hasLibrary: boolean, view: string) =>
  overlayMode() && hasLibrary && view !== "invalid" && view !== "prayer" && view !== "import";

export function toggleLibrary(pinned: boolean): void {
  sidebars.update((s) => {
    if (pinned) return { ...s, libraryCollapsed: false };
    const libraryCollapsed = !s.libraryCollapsed;
    return {
      libraryCollapsed,
      contentCollapsed: overlayMode() && !libraryCollapsed ? true : s.contentCollapsed,
    };
  });
}

export function toggleContent(): void {
  sidebars.update((s) => {
    const contentCollapsed = !s.contentCollapsed;
    return {
      contentCollapsed,
      libraryCollapsed: overlayMode() && !contentCollapsed ? true : s.libraryCollapsed,
    };
  });
}

export function closeOverlays(): void {
  if (overlayMode()) sidebars.set({ libraryCollapsed: true, contentCollapsed: true });
}

/** What the text surface on screen reports. */
export const focusedBlock = signal<string | null>(null);
export const scrollAnchor = signal<string | null>(null);
export const uncommitted = signal(false);
export const editorApi = signal<EditorHandle | null>(null);

/** The custom Kind being edited from a Kind picker. */
export const editKind = signal<string | null>(null);
