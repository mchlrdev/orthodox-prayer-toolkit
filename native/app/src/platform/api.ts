/**
 * The editor's host (`PrayerToolkitApi`) on nsh, with the guards Electron's
 * main.ts has.
 */
import { LIBRARY_GONE_MESSAGE } from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "@orthodox-prayer-toolkit/editor/host";
import { appInfo } from "nsh";
import { AlertDialog } from "nsh/base";
import { FileDialog, Menu, openPath, revealPath } from "nsh/desktop";
import { mkdir, readFile, stat, unlink } from "fs/promises";
import { basename, join, resolve } from "path";
import { Files, LibraryWatch } from "toolkit-native";
import { onCommand } from "./commands";
import { installBridge } from "../updates/bridge";
import { isUnderRoot, resolveUnderRoot } from "./libraryFs";
import { TRASH } from "./shortcut";

const STYLES_FILE = ".orthodox-prayer-toolkit/styles.json";
const TEMPLATES_FILE = ".orthodox-prayer-toolkit/templates.json";
const MEMORY_FILE = ".orthodox-prayer-toolkit/memory.json";
const TRUSTED_KEY = "orthodox-prayer-toolkit.trusted-libraries";
const MAX_TRUSTED = 50;

/** Library folders opened this session: the only ones file calls reach. */
const allowedRoots = new Set<string>();
/** Files written through the export dialog (reveal in folder). */
const revealPaths = new Set<string>();

function trusted(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(TRUSTED_KEY) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

function allow(root: string): string {
  const normalized = resolve(root);
  allowedRoots.add(normalized);
  return normalized;
}

/** A folder the user chose in a system dialog: open now and trust later. */
function allowChosen(root: string): string {
  const normalized = allow(root);
  const next = [normalized, ...trusted().filter((p) => p !== normalized)].slice(0, MAX_TRUSTED);
  localStorage.setItem(TRUSTED_KEY, JSON.stringify(next));
  return normalized;
}

function assertAllowed(libraryRoot: string): string {
  const normalized = resolve(libraryRoot);
  if (!allowedRoots.has(normalized)) throw new Error("Library root is not open in this session");
  return normalized;
}

function inLibrary(libraryRoot: string, relativePath: string): string {
  return resolveUnderRoot(assertAllowed(libraryRoot), relativePath);
}

async function readIfThere(path: string): Promise<string | null> {
  return Files.realPath(path) === null ? null : readFile(path, "utf8");
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

// --- Watching ---------------------------------------------------------------

type Change = { root: string; paths: string[] };
const changeListeners = new Set<(change: Change) => void>();
let watch: { root: string; native: LibraryWatch } | null = null;
/**
 * Mark of the text this app wrote (null: deleted), so its echo is not an
 * outside change. Noted after the write succeeded; dropped when the echo came.
 */
const ownWrites = new Map<string, string | null>();

const mark = (content: string | null): string | null => (content === null ? null : Files.hash(content));

function noteWrite(root: string, relativePath: string, content: string | null): void {
  if (watch?.root === root) ownWrites.set(relativePath, mark(content));
}

/** Before a write: the folders it is going to make are this app's own change too. */
function noteFolders(root: string, relativePath: string): void {
  if (watch?.root !== root) return;
  const parts = relativePath.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const folder = parts.slice(0, i).join("/");
    if (Files.realPath(join(root, folder)) === null) ownWrites.set(`${folder}/`, null);
  }
}

async function listen(root: string, native: LibraryWatch): Promise<void> {
  for (;;) {
    const paths = await native.next();
    if (paths.length === 0 || watch?.native !== native) return;
    const changed: string[] = [];
    for (const path of paths) {
      if (ownWrites.has(path)) {
        let current: string | null = null;
        try {
          current = await readIfThere(resolveUnderRoot(root, path));
        } catch {
          current = null;
        }
        const own = ownWrites.get(path) === mark(current);
        ownWrites.delete(path);
        if (own) continue;
      }
      changed.push(path);
    }
    if (changed.length > 0) for (const cb of [...changeListeners]) cb({ root, paths: changed });
  }
}

function watchLibrary(libraryRoot: string | null): void {
  const root = libraryRoot === null ? null : assertAllowed(libraryRoot);
  if (watch?.root === root) return;
  watch?.native.stop();
  watch = null;
  ownWrites.clear();
  if (root === null) return;
  const native = new LibraryWatch(root);
  if (!native.watching()) throw new Error("The Library folder cannot be watched");
  watch = { root, native };
  void listen(root, native);
}

// --- Closing ----------------------------------------------------------------

const closeListeners = new Set<() => void>();
export const closing = {
  /** The window's close button or ⌘Q: the session decides. */
  request(): void {
    for (const listener of [...closeListeners]) listener();
  },
  /** Set by the shell: really close. */
  close: (): void => {},
  /** Set by the shell: the menu's Close asks as the close button does. */
  pressClose: (): void => {},
  dirty: false,
};

// --- Export dialog ----------------------------------------------------------

/** No "All Files" entry as in Electron: nsh refuses a filter of `*`, and the whole dialog with it. */
function exportDialog(name: string): { title: string; filters: { name: string; extensions: string[] }[] } {
  const lower = name.toLowerCase();
  const only = (title: string, type: string, extension: string) => ({ title, filters: [{ name: type, extensions: [extension] }] });
  if (lower.endsWith(".html")) return only("Export HTML", "HTML", "html");
  if (lower.endsWith(".rtf")) return only("Export Layout RTF", "RTF", "rtf");
  if (lower.endsWith(".docx")) return only("Export Word Document", "Word Document", "docx");
  if (lower.endsWith(".pdf")) return only("Export PDF", "PDF", "pdf");
  return only(lower.endsWith(".flat.json") ? "Export flat variant JSON" : "Save a copy", "JSON", "json");
}

/** A file of the toolkit's own folder, or null. */
const readConfig = (file: string) => async (root: string) => readIfThere(inLibrary(root, file));

const subscribe = <T>(set: Set<T>, listener: T): (() => void) => {
  set.add(listener);
  return () => set.delete(listener);
};

export const api: PrayerToolkitApi = {
  /** Dev runs can start on a Library: `PRAYER_TOOLKIT_LIBRARY=/path nsh run`. */
  getStartupLibrary: async (): Promise<string | null> => {
    const path = appInfo().development ? process.env.PRAYER_TOOLKIT_LIBRARY : undefined;
    return path && (await isDirectory(path)) ? allow(path) : null;
  },
  openLibraryFolder: async (): Promise<string | null> => {
    const chosen = await FileDialog.openFolder({ title: "Open prayer library folder" });
    return chosen ? allowChosen(chosen) : null;
  },
  createLibraryFolder: async (opts: { name: string; manifestJson: string }): Promise<string | null> => {
    const name = opts.name.trim();
    if (!name) throw new Error("Library name is required");
    if (/[/\\]/.test(name) || name === "." || name === "..") {
      throw new Error("Library name cannot contain path separators");
    }
    if (!opts.manifestJson.trim()) throw new Error("manifestJson is required");
    const parent = await FileDialog.openFolder({
      title: "Choose location for the new library",
      buttonLabel: "Create here",
    });
    if (!parent) return null;
    const root = join(parent, name);
    if (Files.realPath(root) !== null) throw new Error(`Folder already exists: ${name}`);
    await mkdir(root, { recursive: true });
    Files.writeText(join(root, "manifest.json"), opts.manifestJson);
    return allowChosen(root);
  },
  openLibraryPath: async (libraryRoot: string): Promise<string> => {
    if (!libraryRoot.trim()) throw new Error("Invalid library path");
    const normalized = resolve(libraryRoot);
    if (!(await isDirectory(normalized))) throw new Error(LIBRARY_GONE_MESSAGE);
    if (allowedRoots.has(normalized) || trusted().includes(normalized)) return allow(normalized);
    const { action } = await AlertDialog.show({
      title: "Open this library folder?",
      description: normalized,
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "open", label: "Open" },
      ],
    });
    if (action !== "open") throw new Error("Opening the folder was cancelled");
    return allowChosen(normalized);
  },
  libraryThere: async (libraryRoot: string) => isDirectory(assertAllowed(libraryRoot)),
  // Listing a folder that is not there is no empty Library.
  listJsonFiles: async (libraryRoot: string) => Files.listJson(inLibrary(libraryRoot, ".")).sort(),
  readText: async (libraryRoot: string, relativePath: string) =>
    readFile(inLibrary(libraryRoot, relativePath), "utf8"),
  readTexts: async (libraryRoot: string, relativePaths: string[]) => {
    if (relativePaths.length > 100) throw new Error("Too many files in one read");
    // A file that cannot be read is left out: the scan marks it and goes on.
    const read = await Promise.all(
      relativePaths.map((path) =>
        readFile(inLibrary(libraryRoot, path), "utf8").then(
          (text) => ({ path, text }),
          () => null,
        ),
      ),
    );
    return read.filter((row) => row !== null);
  },
  writeText: async (libraryRoot: string, relativePath: string, content: string) => {
    const full = inLibrary(libraryRoot, relativePath);
    noteFolders(resolve(libraryRoot), relativePath);
    Files.writeText(full, content);
    noteWrite(resolve(libraryRoot), relativePath, content);
  },
  replaceText: async (libraryRoot: string, relativePath: string, expected: string | null, content: string) => {
    const replaced = Files.replaceText(inLibrary(libraryRoot, relativePath), expected, content);
    if (replaced) noteWrite(resolve(libraryRoot), relativePath, content);
    return replaced;
  },
  createText: async (libraryRoot: string, relativePath: string, content: string) => {
    const full = inLibrary(libraryRoot, relativePath);
    noteFolders(resolve(libraryRoot), relativePath);
    const created = Files.createText(full, content);
    if (created) noteWrite(resolve(libraryRoot), relativePath, content);
    return created;
  },
  deleteFile: async (libraryRoot: string, relativePath: string) => {
    const full = inLibrary(libraryRoot, relativePath);
    // Already gone is fine, as with `rmSync(force)`; nsh has no `rm`.
    await unlink(full).catch((error: unknown) => {
      if (Files.realPath(full) !== null) throw error;
    });
    noteWrite(resolve(libraryRoot), relativePath, null);
  },
  deleteText: async (libraryRoot: string, relativePath: string, expected: string) => {
    const deleted = Files.removeText(inLibrary(libraryRoot, relativePath), expected);
    if (deleted) noteWrite(resolve(libraryRoot), relativePath, null);
    return deleted;
  },
  trashName: TRASH,
  trashText: async (libraryRoot: string, relativePath: string, expected: string) => {
    const outcome = Files.trashText(inLibrary(libraryRoot, relativePath), expected) as "trashed" | "changed" | "no-trash";
    if (outcome === "trashed") noteWrite(resolve(libraryRoot), relativePath, null);
    return outcome;
  },
  renameFile: async (libraryRoot: string, fromRelative: string, toRelative: string) => {
    const from = inLibrary(libraryRoot, fromRelative);
    const to = inLibrary(libraryRoot, toRelative);
    if (Files.realPath(to) !== null) throw new Error(`Target already exists: ${toRelative}`);
    const content = await readFile(from, "utf8");
    noteFolders(resolve(libraryRoot), toRelative);
    // Never replaces: a file that appears at `to` now is an error.
    Files.rename(from, to);
    // Both names are this app's doing: neither is an outside change.
    noteWrite(resolve(libraryRoot), fromRelative, null);
    noteWrite(resolve(libraryRoot), toRelative, content);
  },
  exists: async (libraryRoot: string, relativePath: string) =>
    Files.realPath(inLibrary(libraryRoot, relativePath)) !== null,
  // Written as the Prayers are, over what was read (`replaceText`).
  readLibraryStyles: readConfig(STYLES_FILE),
  readLibraryTemplates: readConfig(TEMPLATES_FILE),
  readLibraryMemory: readConfig(MEMORY_FILE),
  saveExport: async (defaultName: string, content: string | Uint8Array): Promise<string | null> => {
    const chosen = await FileDialog.saveFile({ fileName: defaultName, ...exportDialog(defaultName) });
    if (!chosen) return null;
    const saved = resolve(chosen);
    if (typeof content === "string") Files.writeText(saved, content);
    else Files.writeBytes(saved, content);
    revealPaths.add(saved);
    return saved;
  },
  pickPrayerJson: async (): Promise<{ name: string; content: string } | null> => {
    const chosen = await FileDialog.openFile({
      title: "Import prayer JSON",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!chosen) return null;
    return { name: basename(chosen), content: await readFile(chosen, "utf8") };
  },
  showItem: async (fullPath: string) => {
    const path = resolve(fullPath);
    if (!revealPaths.has(path) && ![...allowedRoots].some((root) => isUnderRoot(root, path))) {
      throw new Error("Path is not allowed to reveal");
    }
    if (await isDirectory(path)) await openPath(path);
    else await revealPath(path);
  },
  basename: async (path: string) => basename(path),
  onFindRequested: (cb: () => void) => onCommand((command) => command === "find" && cb()),
  onFindNextRequested: (cb: () => void) => onCommand((command) => command === "find-next" && cb()),
  onCloseRequested: (cb: () => void) => subscribe(closeListeners, cb),
  confirmClose: () => closing.close(),
  setDirty: (dirty: boolean) => {
    closing.dirty = dirty;
  },
  watchLibrary: async (libraryRoot: string | null) => watchLibrary(libraryRoot),
  onLibraryChanged: (cb: (change: Change) => void) => subscribe(changeListeners, cb),
  onCommand: (cb: (command: string) => void) => onCommand(cb),
  runEdit: async (action: "cut" | "copy" | "paste" | "selectAll") => Menu.perform(action),
  // updates: "Restart now" with unsaved changes (src/updates).
  onInstallRequested: (cb: () => void) => installBridge.onRequested(cb),
  confirmInstall: () => installBridge.confirm(),
  getAppInfo: async () => ({ version: appInfo().version ?? "0.0.0", packaged: !appInfo().development }),
  checkForUpdates: async () => ({ status: "dev" as const, version: appInfo().version ?? "0.0.0" }),
  installUpdate: async () => ({ ok: false }),
  onUpdateStatus: () => () => {},
};
