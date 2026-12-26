import type { PrayerToolkitApi } from "../src/host";

export const STYLES_PATH = ".orthodox-prayer-toolkit/styles.json";
export const TEMPLATES_PATH = ".orthodox-prayer-toolkit/templates.json";
export const MEMORY_PATH = ".orthodox-prayer-toolkit/memory.json";

/**
 * In-memory library for session tests: prayer files plus `styles.json` /
 * `templates.json` under their real relative paths. `log` records every
 * write in order; `failWrites` makes writes to those paths throw.
 */
export function memoryToolkit(initial: Record<string, string>) {
  const files: Record<string, string> = { ...initial };
  const log: string[] = [];
  const failWrites = new Set<string>();
  /** What was moved to the Trash; `broken`: how moving there fails. */
  const trash: { path: string; text: string }[] = [];
  const bin: { broken: null | "no-trash" | "throws" } = { broken: null };

  const write = async (path: string, content: string) => {
    if (failWrites.has(path)) throw new Error(`disk full: ${path}`);
    log.push(path);
    files[path] = content;
  };
  const read = (path: string): string => {
    const text = files[path];
    if (text === undefined) throw new Error(`Missing file: ${path}`);
    return text;
  };

  const api: PrayerToolkitApi = {
    getStartupLibrary: async () => null,
    openLibraryFolder: async () => null,
    createLibraryFolder: async () => null,
    openLibraryPath: async (root) => root,
    listJsonFiles: async () => Object.keys(files),
    readText: async (_root, path) => read(path),
    readTexts: async (_root, paths) =>
      paths.map((path) => ({ path, text: read(path) })),
    writeText: async (_root, path, content) => write(path, content),
    replaceText: async (_root, path, expected, content) => {
      if ((files[path] ?? null) !== expected) return false;
      await write(path, content);
      return true;
    },
    createText: async (_root, path, content) => {
      if (path in files) return false;
      write(path, content);
      return true;
    },
    deleteFile: async (_root, path) => {
      delete files[path];
    },
    deleteText: async (_root, path, expected) => {
      if (files[path] !== expected) return false;
      delete files[path];
      return true;
    },
    trashText: async (_root, path, expected) => {
      if (files[path] !== expected) return "changed";
      if (bin.broken === "no-trash") return "no-trash";
      if (bin.broken === "throws") throw new Error("It is in use.");
      log.push(`trash ${path}`);
      trash.push({ path, text: expected });
      delete files[path];
      return "trashed";
    },
    renameFile: async (_root, from, to) => {
      if (!(from in files)) return;
      files[to] = files[from]!;
      delete files[from];
    },
    exists: async (_root, path) => path in files,
    readLibraryStyles: async () => files[STYLES_PATH] ?? null,
    readLibraryTemplates: async () => files[TEMPLATES_PATH] ?? null,
    readLibraryMemory: async () => files[MEMORY_PATH] ?? null,
    saveExport: async () => null,
    pickPrayerJson: async () => null,
    fetchSource: async () => {
      throw new Error("No network in tests");
    },
    showItem: async () => undefined,
    basename: async (p) => p.split("/").pop() ?? p,
    onFindRequested: () => () => undefined,
    onFindNextRequested: () => () => undefined,
    onCloseRequested: () => () => undefined,
    confirmClose: () => undefined,
    setDirty: () => undefined,
    watchLibrary: async () => undefined,
    onLibraryChanged: () => () => undefined,
    onCommand: () => () => undefined,
    runEdit: async () => undefined,
    onInstallRequested: () => () => undefined,
    confirmInstall: () => undefined,
    getAppInfo: async () => ({ version: "0.0.0-test", packaged: false }),
    checkForUpdates: async () => ({ status: "dev", version: "0.0.0-test" }),
    installUpdate: async () => ({ ok: false }),
    onUpdateStatus: () => () => undefined,
  };

  const json = (path: string): unknown => JSON.parse(read(path));
  return { api, files, log, failWrites, json, trash, bin };
}
