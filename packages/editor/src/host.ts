/**
 * What the editor logic needs from the app around it: files of the open
 * Library, dialogs, the window's life. Each app implements it and either sets
 * `window.prayerToolkit` (Electron's preload, the native app) or registers a
 * preview host (Electron's browser preview).
 */

/** `changed`: the file is not what was expected. */
export type TrashOutcome = "trashed" | "changed" | "no-trash";

/** Outside changes to a Library's files. */
export type LibraryChange = { root: string; paths: string[] };

export type CreateLibraryOptions = {
  name: string;
  /** Pretty-printed JSON body for manifest.json (including trailing newline). */
  manifestJson: string;
};

export type AppInfo = {
  version: string;
  packaged: boolean;
};

export type AppUpdateCheckResult =
  | { status: "dev"; version: string }
  | { status: "up-to-date"; version: string; latestVersion: string }
  | { status: "available"; version: string; latestVersion: string }
  | { status: "ready"; version: string; latestVersion: string }
  | { status: "error"; version: string; message: string };

export type PrayerToolkitApi = {
  getStartupLibrary: () => Promise<string | null>;
  openLibraryFolder: () => Promise<string | null>;
  /** Create a new library folder with manifest.json; returns absolute root or null if cancelled. */
  createLibraryFolder: (opts: CreateLibraryOptions) => Promise<string | null>;
  /** Allow and open an existing absolute library path (e.g. from recents). */
  openLibraryPath: (libraryRoot: string) => Promise<string>;
  /**
   * False while the Library's folder is not there (a stick out, a drive lost,
   * renamed); every other call on it rejects then, and no write makes it.
   */
  libraryThere?: (libraryRoot: string) => Promise<boolean>;
  listJsonFiles: (libraryRoot: string) => Promise<string[]>;
  readText: (libraryRoot: string, relativePath: string) => Promise<string>;
  readTexts: (libraryRoot: string, relativePaths: string[]) => Promise<{ path: string; text: string }[]>;
  writeText: (libraryRoot: string, relativePath: string, content: string) => Promise<void>;
  /**
   * Replace a file only while it still holds `expected` (null: only while it
   * does not exist); false (nothing written) when it changed. One call, so
   * nothing comes between the compare and the atomic write.
   */
  replaceText: (libraryRoot: string, relativePath: string, expected: string | null, content: string) => Promise<boolean>;
  /** Create a new file; false (nothing written) when the path already exists. */
  createText: (libraryRoot: string, relativePath: string, content: string) => Promise<boolean>;
  deleteFile: (libraryRoot: string, relativePath: string) => Promise<void>;
  /** Delete only while the file holds `expected`; false (kept) when it changed or is gone. One call. */
  deleteText: (libraryRoot: string, relativePath: string, expected: string) => Promise<boolean>;
  /**
   * Move a file to the system's Trash only while it holds `expected`: "changed"
   * (kept) when it holds something else, "no-trash" (kept) on a disk without
   * one. A host without this removes files with `deleteText`.
   */
  trashText?: (libraryRoot: string, relativePath: string, expected: string) => Promise<TrashOutcome>;
  /** What the system calls its Trash, where that is another word ("Recycle Bin"). */
  trashName?: string;
  /** Never replaces: fails when `toRelative` exists. */
  renameFile: (libraryRoot: string, fromRelative: string, toRelative: string) => Promise<void>;
  exists: (libraryRoot: string, relativePath: string) => Promise<boolean>;
  readLibraryStyles: (libraryRoot: string) => Promise<string | null>;
  /** `.orthodox-prayer-toolkit/templates.json` text, or null when missing. */
  readLibraryTemplates: (libraryRoot: string) => Promise<string | null>;
  /** `.orthodox-prayer-toolkit/memory.json` text (Library memory), or null when missing. */
  readLibraryMemory: (libraryRoot: string) => Promise<string | null>;
  saveExport: (defaultName: string, content: string | Uint8Array) => Promise<string | null>;
  /** Open-file dialog; returns basename + file text, or null if cancelled. */
  pickPrayerJson: () => Promise<{ name: string; content: string } | null>;
  showItem: (fullPath: string) => Promise<void>;
  basename: (path: string) => Promise<string>;
  /** Subscribe to Edit → Find. Returns unsubscribe. */
  onFindRequested: (cb: () => void) => () => void;
  /** Subscribe to Edit → Find Next. Returns unsubscribe. */
  onFindNextRequested: (cb: () => void) => () => void;
  /** Subscribe to window close requests. Returns unsubscribe. */
  onCloseRequested: (cb: () => void) => () => void;
  /** Allow the window to close after unsaved-changes handling. */
  confirmClose: () => void;
  /** Tell the app whether unsaved changes exist. */
  setDirty: (dirty: boolean) => void;
  /** Watch the open library folder (null stops watching); rejects when it cannot. */
  watchLibrary: (libraryRoot: string | null) => Promise<void>;
  /** `.json` files changed on disk outside the app. */
  onLibraryChanged: (cb: (change: LibraryChange) => void) => () => void;
  /** App menu command (shortcuts on macOS go through the menu). */
  onCommand: (cb: (command: string) => void) => () => void;
  /** Clipboard edit actions for context menus. */
  runEdit: (action: "cut" | "copy" | "paste" | "selectAll") => Promise<void>;
  /** The update's restart chosen while prayers are unsaved. */
  onInstallRequested: (cb: () => void) => () => void;
  /** Unsaved changes handled; quit and install the update. */
  confirmInstall: () => void;
  getAppInfo: () => Promise<AppInfo>;
  checkForUpdates: () => Promise<AppUpdateCheckResult>;
  installUpdate: () => Promise<{ ok: boolean }>;
  onUpdateStatus: (cb: (result: AppUpdateCheckResult) => void) => () => void;
};

const bridge = (): PrayerToolkitApi | undefined =>
  (globalThis as { window?: { prayerToolkit?: PrayerToolkitApi } }).window?.prayerToolkit;

let createPreview: (() => PrayerToolkitApi) | null = null;
let preview: PrayerToolkitApi | null = null;

/** The host used when there is no bridge. */
export function setPreviewHost(create: () => PrayerToolkitApi): void {
  createPreview = create;
}

export function getToolkitApi(): PrayerToolkitApi {
  const given = bridge();
  if (given) return given;
  if (!createPreview) throw new Error("No toolkit host is set up");
  return (preview ??= createPreview());
}

/** No bridge: the browser preview, without folders, watching or a window. */
export function isBrowserDev(): boolean {
  return !bridge();
}
