import { contextBridge, ipcRenderer } from "electron";
import type { AppUpdateCheckResult } from "@orthodox-prayer-toolkit/editor/host";
import type { ImportHostApi } from "@orthodox-prayer-toolkit/import/host";
import type { RecognizedLine } from "./ocrService";
import type {
  ModelDeviceInfo,
  ModelJobMessage,
  ModelStatus,
  OcrLanguageStatus,
} from "@orthodox-prayer-toolkit/import/host";

export type {
  GenerateRequest,
  ModelDeviceInfo,
  ModelJobMessage,
  ModelStatus,
  OcrLanguageStatus,
} from "@orthodox-prayer-toolkit/import/host";
export type { RecognizedLine } from "./ocrService";

export type { TypesetCompileResult } from "../typesetService";
import type { TypesetCompileResult, TypesetSlot } from "../typesetService";

/** The editor's host and what only Electron offers. */
export type ElectronApi = ImportHostApi & {
  /** Turn Agent access on or off; resolves to its port (null = off). */
  setAgentAccess: (enabled: boolean) => Promise<number | null>;
  /** Port of the running Agent access, or null. */
  getAgentAccess: () => Promise<number | null>;
  /** Requests from Agents for the Tool directory; answer with `respondAgentRequest`. */
  onAgentRequest: (
    cb: (id: number, request: { method: string; path: string; body: string }) => void,
  ) => () => void;
  respondAgentRequest: (id: number, answer: { status: number; body: unknown }) => void;
  /** Recognise the text of an image (PNG/JPEG bytes); null when cancelled. */
  recognizeImage: (job: number, image: Uint8Array, languages: string[]) => Promise<RecognizedLine[] | null>;
  cancelRecognize: (job: number) => Promise<void>;
  onOcrProgress: (cb: (job: number, progress: number) => void) => () => void;
  /**
   * Print view: compile Typst source with the embedded engine, in `slot`
   * (the book, default, or the separate cover sheet).
   */
  typesetCompile: (source: string, slot?: TypesetSlot) => Promise<TypesetCompileResult>;
  /**
   * SVG of one page of the slot's last good compile (bleed included). With
   * `hash`, rejects with "stale page" when the engine has since set it differently.
   */
  typesetPageSvg: (index: number, hash?: string, slot?: TypesetSlot) => Promise<string>;
  /** Font families the print engine can set (bundled and installed). */
  typesetFamilies: () => Promise<string[]>;
  /** Lets the engine use the fonts in the Library's `fonts/` folder; how many were new. */
  typesetLibraryFonts: (libraryRoot: string) => Promise<number>;
  /** Images the book reads, by engine path (`img/<hash>.<ext>`); replaces the earlier ones. */
  typesetSetFiles: (files: Record<string, Uint8Array>) => Promise<void>;
  /** Print is about to open: start the engine (font scan) ahead of it. */
  typesetWarm: () => Promise<void>;
  /** Print view closed: the engine and its memory go away. */
  typesetClose: () => Promise<void>;
  /** The chosen printer output profile (PDF/X-4), or null. */
  typesetOutputProfile: () => Promise<{ name: string } | null>;
  /** Ask for the printer's CMYK .icc; the profile then in use (null: none). */
  typesetPickOutputProfile: () => Promise<{ name: string } | null>;
  /**
   * Set `source` and save its PDF; the chosen path, or null when cancelled.
   * Rejects when the source has errors. `pdfx`: PDF/X-4 with the chosen
   * output profile. `slug`: room for crop marks outside the bleed, pt.
   */
  typesetSavePdf: (source: string, suggestedName: string, pdfx: boolean, slug?: number, slot?: TypesetSlot) => Promise<string | null>;
};

const api: ElectronApi = {
  getStartupLibrary: () => ipcRenderer.invoke("app:getStartupLibrary"),
  openLibraryFolder: () => ipcRenderer.invoke("dialog:openLibrary"),
  createLibraryFolder: (opts) =>
    ipcRenderer.invoke("dialog:createLibrary", opts),
  openLibraryPath: (libraryRoot) =>
    ipcRenderer.invoke("library:openPath", libraryRoot),
  libraryThere: (libraryRoot) =>
    ipcRenderer.invoke("library:there", libraryRoot),
  listJsonFiles: (libraryRoot) =>
    ipcRenderer.invoke("library:listJson", libraryRoot),
  readText: (libraryRoot, relativePath) =>
    ipcRenderer.invoke("fs:readText", libraryRoot, relativePath),
  readTexts: (libraryRoot, relativePaths) =>
    ipcRenderer.invoke("fs:readTexts", libraryRoot, relativePaths),
  writeText: (libraryRoot, relativePath, content) =>
    ipcRenderer.invoke("fs:writeText", libraryRoot, relativePath, content),
  replaceText: (libraryRoot, relativePath, expected, content) =>
    ipcRenderer.invoke("fs:replaceText", libraryRoot, relativePath, expected, content),
  createText: (libraryRoot, relativePath, content) =>
    ipcRenderer.invoke("fs:createText", libraryRoot, relativePath, content),
  deleteFile: (libraryRoot, relativePath) =>
    ipcRenderer.invoke("fs:delete", libraryRoot, relativePath),
  deleteText: (libraryRoot, relativePath, expected) =>
    ipcRenderer.invoke("fs:deleteText", libraryRoot, relativePath, expected),
  renameFile: (libraryRoot, fromRelative, toRelative) =>
    ipcRenderer.invoke("fs:rename", libraryRoot, fromRelative, toRelative),
  exists: (libraryRoot, relativePath) =>
    ipcRenderer.invoke("fs:exists", libraryRoot, relativePath),
  readLibraryStyles: (libraryRoot) =>
    ipcRenderer.invoke("styles:readLibrary", libraryRoot),
  readLibraryTemplates: (libraryRoot) =>
    ipcRenderer.invoke("templates:readLibrary", libraryRoot),
  readLibraryMemory: (libraryRoot) => ipcRenderer.invoke("memory:readLibrary", libraryRoot),
  saveExport: (defaultName, content) =>
    ipcRenderer.invoke("dialog:saveExport", defaultName, content),
  pickPrayerJson: () => ipcRenderer.invoke("dialog:pickPrayerJson"),
  typesetCompile: (source, slot) => ipcRenderer.invoke("typeset:compile", source, slot),
  typesetPageSvg: (index, hash, slot) => ipcRenderer.invoke("typeset:pageSvg", index, hash, slot),
  typesetFamilies: () => ipcRenderer.invoke("typeset:families"),
  typesetLibraryFonts: (libraryRoot) => ipcRenderer.invoke("typeset:libraryFonts", libraryRoot),
  typesetSetFiles: (files) => ipcRenderer.invoke("typeset:setFiles", files),
  typesetWarm: () => ipcRenderer.invoke("typeset:warm"),
  typesetClose: () => ipcRenderer.invoke("typeset:close"),
  typesetOutputProfile: () => ipcRenderer.invoke("typeset:outputProfile"),
  typesetPickOutputProfile: () => ipcRenderer.invoke("typeset:pickOutputProfile"),
  typesetSavePdf: (source, suggestedName, pdfx, slug, slot) =>
    ipcRenderer.invoke("typeset:savePdf", source, suggestedName, pdfx, slug, slot),
  fetchSource: (url: string) => ipcRenderer.invoke("import:fetchSource", url),
  setAgentAccess: (enabled) => ipcRenderer.invoke("agent:setEnabled", enabled),
  getAgentAccess: () => ipcRenderer.invoke("agent:status"),
  onAgentRequest: (cb) => {
    const handler = (
      _event: unknown,
      id: number,
      request: { method: string; path: string; body: string },
    ) => cb(id, request);
    ipcRenderer.on("agent:request", handler);
    return () => {
      ipcRenderer.removeListener("agent:request", handler);
    };
  },
  respondAgentRequest: (id, answer) => {
    ipcRenderer.send("agent:respond", id, answer);
  },
  getModelStatus: () => ipcRenderer.invoke("model:status"),
  downloadModel: () => ipcRenderer.invoke("model:download"),
  cancelModelDownload: () => ipcRenderer.invoke("model:cancel"),
  removeModel: () => ipcRenderer.invoke("model:remove"),
  onModelStatus: (cb) => {
    const handler = (_event: unknown, status: ModelStatus) => cb(status);
    ipcRenderer.on("model:status", handler);
    return () => {
      ipcRenderer.removeListener("model:status", handler);
    };
  },
  getModelDevice: () => ipcRenderer.invoke("model:device"),
  onModelDevice: (cb) => {
    const handler = (_event: unknown, device: ModelDeviceInfo) => cb(device);
    ipcRenderer.on("model:device", handler);
    return () => {
      ipcRenderer.removeListener("model:device", handler);
    };
  },
  startDecision: (job, prompt) => ipcRenderer.invoke("model:decide", job, prompt),
  startGenerate: (job, request) => ipcRenderer.invoke("model:generate", job, request),
  cancelDecision: (job) => ipcRenderer.invoke("model:cancelDecide", job),
  onDecision: (cb) => {
    const handler = (_event: unknown, message: ModelJobMessage) => cb(message);
    ipcRenderer.on("model:decision", handler);
    return () => {
      ipcRenderer.removeListener("model:decision", handler);
    };
  },
  getOcrLanguages: () => ipcRenderer.invoke("ocr:languages"),
  downloadOcrLanguage: (code) => ipcRenderer.invoke("ocr:download", code),
  cancelOcrDownload: (code) => ipcRenderer.invoke("ocr:cancelDownload", code),
  removeOcrLanguage: (code) => ipcRenderer.invoke("ocr:remove", code),
  onOcrLanguages: (cb) => {
    const handler = (_event: unknown, languages: OcrLanguageStatus[]) => cb(languages);
    ipcRenderer.on("ocr:languages", handler);
    return () => {
      ipcRenderer.removeListener("ocr:languages", handler);
    };
  },
  recognizeImage: (job, image, languages) => ipcRenderer.invoke("ocr:recognize", job, image, languages),
  cancelRecognize: (job) => ipcRenderer.invoke("ocr:cancel", job),
  onOcrProgress: (cb) => {
    const handler = (_event: unknown, job: number, progress: number) => cb(job, progress);
    ipcRenderer.on("ocr:progress", handler);
    return () => {
      ipcRenderer.removeListener("ocr:progress", handler);
    };
  },
  showItem: (fullPath) => ipcRenderer.invoke("shell:showItem", fullPath),
  basename: (path) => ipcRenderer.invoke("path:basename", path),
  onCloseRequested: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("app:close-requested", handler);
    return () => {
      ipcRenderer.removeListener("app:close-requested", handler);
    };
  },
  onFindRequested: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("app:find", handler);
    return () => {
      ipcRenderer.removeListener("app:find", handler);
    };
  },
  onFindNextRequested: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("app:find-next", handler);
    return () => {
      ipcRenderer.removeListener("app:find-next", handler);
    };
  },
  confirmClose: () => {
    ipcRenderer.send("app:confirm-close");
  },
  setDirty: (dirty) => {
    ipcRenderer.send("app:set-dirty", dirty);
  },
  watchLibrary: (libraryRoot) =>
    ipcRenderer.invoke("library:watch", libraryRoot),
  onLibraryChanged: (cb) => {
    const handler = (
      _event: unknown,
      change: { root: string; paths: string[] },
    ) => cb(change);
    ipcRenderer.on("library:changed", handler);
    return () => {
      ipcRenderer.removeListener("library:changed", handler);
    };
  },
  onCommand: (cb) => {
    const handler = (_event: unknown, command: string) => cb(command);
    ipcRenderer.on("app:command", handler);
    return () => {
      ipcRenderer.removeListener("app:command", handler);
    };
  },
  runEdit: (action) => ipcRenderer.invoke("edit:run", action),
  onInstallRequested: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("app:install-requested", handler);
    return () => {
      ipcRenderer.removeListener("app:install-requested", handler);
    };
  },
  confirmInstall: () => {
    ipcRenderer.send("app:confirm-install");
  },
  getAppInfo: () => ipcRenderer.invoke("app:get-info"),
  checkForUpdates: () => ipcRenderer.invoke("app:check-for-updates"),
  installUpdate: () => ipcRenderer.invoke("app:install-update"),
  onUpdateStatus: (cb) => {
    const handler = (
      _event: unknown,
      result: AppUpdateCheckResult,
    ) => {
      cb(result);
    };
    ipcRenderer.on("app:update-status", handler);
    return () => {
      ipcRenderer.removeListener("app:update-status", handler);
    };
  },
};

contextBridge.exposeInMainWorld("prayerToolkit", api);
