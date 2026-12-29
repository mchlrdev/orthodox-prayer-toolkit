import { readStored, writeStored } from "./stored";

const STORAGE_KEY = "orthodox-prayer-toolkit.sidebar-prefs";

export type SidebarPrefs = {
  libraryCollapsed: boolean;
  contentCollapsed: boolean;
};

const DEFAULTS: SidebarPrefs = {
  libraryCollapsed: false,
  contentCollapsed: true,
};

export function loadSidebarPrefs(): SidebarPrefs {
  const parsed = readStored(STORAGE_KEY);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ...DEFAULTS };
  }
  const obj = parsed as Record<string, unknown>;
  return {
    libraryCollapsed:
      typeof obj.libraryCollapsed === "boolean"
        ? obj.libraryCollapsed
        : DEFAULTS.libraryCollapsed,
    contentCollapsed:
      typeof obj.contentCollapsed === "boolean"
        ? obj.contentCollapsed
        : DEFAULTS.contentCollapsed,
  };
}

export function saveSidebarPrefs(prefs: SidebarPrefs): void {
  writeStored(STORAGE_KEY, prefs);
}
