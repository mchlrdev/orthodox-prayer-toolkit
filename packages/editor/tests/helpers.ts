import { inflateRawSync } from "node:zlib";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "../src/host";
import { patchCatalogPrayer, type LibraryCatalog } from "../src/catalog";

/** A one-variant (de/standard) Prayer with one verse Block. */
export function samplePrayer(id = "morning", title = "Morgen"): Prayer {
  return {
    id,
    type: "prayer",
    tone: null,
    variants: [
      { lang: "de", variant: "standard", title, license: "unknown", source: "test" },
    ],
    structure: [
      {
        id: "b1",
        kind: "verse",
        translations: [{ lang: "de", variant: "standard", text: "Herr, erbarme dich." }],
      },
    ],
    meta: {},
  };
}

export const withText = (prayer: Prayer, text: string): Prayer => {
  const next = structuredClone(prayer);
  next.structure[0]!.translations![0]!.text = text;
  return next;
};

/**
 * Toolkit API whose calls do nothing (reads return "", exists is false).
 * Pass the calls a test cares about; createText goes through exists/writeText.
 */
export function stubApi(overrides: Partial<PrayerToolkitApi> = {}): PrayerToolkitApi {
  const noop = async () => undefined;
  const off = () => () => undefined;
  const api = {
    getStartupLibrary: async () => null,
    openLibraryFolder: async () => null,
    createLibraryFolder: async () => null,
    openLibraryPath: async (root: string) => root,
    listJsonFiles: async () => [],
    readText: async () => "",
    readTexts: async (root: string, paths: string[]) =>
      Promise.all(paths.map(async (path) => ({ path, text: await api.readText(root, path) }))),
    writeText: noop,
    createText: async (root: string, path: string, content: string) => {
      if (await api.exists(root, path)) return false;
      await api.writeText(root, path, content);
      return true;
    },
    // Writes without comparing: the compare is tested on `memoryToolkit`.
    replaceText: async (root: string, path: string, _expected: string | null, content: string) => {
      await api.writeText(root, path, content);
      return true;
    },
    deleteFile: noop,
    // Deletes without comparing, like `replaceText` above.
    deleteText: async (root: string, path: string, _expected: string) => {
      await api.deleteFile(root, path);
      return true;
    },
    renameFile: noop,
    exists: async () => false,
    readLibraryStyles: async () => null,
    readLibraryTemplates: async () => null,
    readLibraryMemory: async () => null,
    saveExport: async () => null,
    pickPrayerJson: async () => null,
    showItem: noop,
    basename: async (p: string) => p.split("/").pop() ?? p,
    onCloseRequested: off,
    confirmClose: () => undefined,
    setDirty: () => undefined,
    getAppInfo: async () => ({ version: "0.0.0-test", packaged: false }),
    checkForUpdates: async () => ({ status: "dev", version: "0.0.0-test" }),
    installUpdate: async () => ({ ok: false }),
    onUpdateStatus: off,
    watchLibrary: noop,
    onLibraryChanged: off,
    onCommand: off,
    runEdit: noop,
    onInstallRequested: off,
    confirmInstall: () => undefined,
    ...overrides,
  } as unknown as PrayerToolkitApi;
  return api;
}

export function emptyCatalog(scanComplete = true): LibraryCatalog {
  return {
    root: "/lib",
    entries: [],
    collisions: [],
    variants: [],
    manifest: null,
    libraryStyles: {},
    styleErrors: [],
    libraryStylesRaw: undefined,
    templates: [],
    templateErrors: [],
    templatesRaw: undefined,
    scanComplete,
  };
}

/** Catalog with scanned entries for `files`, then unscanned stubs for `stubs`. */
export function catalogOf(
  files: Record<string, Prayer>,
  stubs: string[] = [],
): LibraryCatalog {
  let catalog = emptyCatalog();
  for (const [path, prayer] of Object.entries(files)) {
    catalog = patchCatalogPrayer(catalog, path, prayer);
  }
  if (stubs.length === 0) return catalog;
  return {
    ...catalog,
    scanComplete: false,
    entries: [...catalog.entries, ...stubs.map(stubEntry)],
  };
}

export function stubEntry(path: string): LibraryCatalog["entries"][number] {
  return {
    path,
    id: path.replace(/\.json$/, ""),
    title: null,
    description: null,
    valid: true,
    errors: [],
    filenameMismatch: false,
    kinds: [],
    readable: true,
    needsMigration: false,
    variants: [],
    scanned: false,
  };
}

/** Text files of a zip (DOCX), by name. */
export function unzipTexts(buf: Uint8Array): Record<string, string> {
  const files: Record<string, string> = {};
  const view = Buffer.from(buf);
  let offset = 0;
  while (offset + 30 <= view.length && view.readUInt32LE(offset) === 0x04034b50) {
    const method = view.readUInt16LE(offset + 8);
    const compSize = view.readUInt32LE(offset + 18);
    const nameLen = view.readUInt16LE(offset + 26);
    const extraLen = view.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = view.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const data = view.subarray(dataStart, dataStart + compSize);
    files[name] = (method === 0 ? data : inflateRawSync(data)).toString("utf8");
    offset = dataStart + compSize;
  }
  return files;
}
