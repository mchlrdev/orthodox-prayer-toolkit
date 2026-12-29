import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  shell,
} from "electron";
import electronUpdater from "electron-updater";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createFileExclusive,
  deleteFileHolding,
  renameNoReplace,
  replaceFile,
  isUnderRoot,
  resolveUnderRoot,
  walkJsonFiles,
  writeFileAtomic,
} from "../nodeFs";
import { createLibraryWatcher } from "./libraryWatch";
import { startAgentServer, type AgentServer } from "./agentServer";
import { LIBRARY_GONE_MESSAGE, type DecisionPrompt } from "@orthodox-prayer-toolkit/core";
import { BUILT_IN_MODEL } from "@orthodox-prayer-toolkit/import/builtInModel/modelCatalog";
import { createModelStore, type ModelStore } from "./modelStore";
import { createModelProcess } from "./modelProcess";
import { otherGpus, type ModelDevice, type ModelDeviceInfo } from "./modelDevice";
import { systemGpus } from "./systemGpus";
import { createOcrService, OcrCancelled } from "./ocrService";
import { fetchSource } from "@orthodox-prayer-toolkit/import/importDraft/sourceFetch";
import {
  checkTypesetFiles,
  checkTypesetSlot,
  checkTypesetSlug,
  checkTypesetSource,
  LIBRARY_FONT_DIR,
  MAX_OUTPUT_PROFILE,
  type TypesetPdfOptions,
} from "../typesetService";
import { createTypesetProcess } from "./typesetProcess";
import { nativeEditContextMenu } from "./nativeContextMenu";
import { createTrustedRoots, type TrustedRoots } from "./trustedRoots";
import { startMacUpdateInstall } from "./macUpdateInstall";
import { setupNativeMove } from "./nativeMove/electron";
import {
  resolveUpdateCheck,
} from "./updateCheck";
import type { AppUpdateCheckResult } from "@orthodox-prayer-toolkit/editor/host";
import {
  applyMenuBarPinned,
  applyZoomAction,
  shouldAutoHideMenuBar,
  zoomActionFromInput,
} from "./windowChrome";

const { autoUpdater } = electronUpdater;
const __dirname = dirname(fileURLToPath(import.meta.url));

process.env.APP_ROOT = join(__dirname, "..");
const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const RENDERER_DIST = join(process.env.APP_ROOT, "dist");
const IS_DEV = Boolean(VITE_DEV_SERVER_URL);

const APP_NAME = "Orthodox Prayer Toolkit";
// Menu bar / About / app.getName(); Dock name needs Info.plist (see scripts/fix-electron-name.mjs).
app.setName(APP_NAME);

/** App icon for window (Win/Linux) and dock (macOS via setIcon). */
function resolveAppIconPath(): string | undefined {
  const resources = join(process.env.APP_ROOT!, "resources");
  const candidates =
    process.platform === "darwin"
      ? // Prefer PNG for dock.setIcon in dev; .icns is for packaged apps.
        [join(resources, "icon.png"), join(resources, "icon.icns")]
      : process.platform === "win32"
        ? [join(resources, "icon.ico"), join(resources, "icon.png")]
        : [join(resources, "icon.png")];
  return candidates.find((p) => existsSync(p));
}

/** Library folders opened this session (dialog or startup). */
const allowedLibraryRoots = new Set<string>();
/** Folders the user ever picked in a dialog; reopening by path needs one. */
let trustedRoots: TrustedRoots | null = null;
function getTrustedRoots(): TrustedRoots {
  trustedRoots ??= createTrustedRoots(
    join(app.getPath("userData"), "trusted-libraries.json"),
  );
  return trustedRoots;
}
/** Absolute paths written via the export save dialog (reveal-in-folder). */
const allowedRevealPaths = new Set<string>();

function rememberLibraryRoot(root: string): string {
  const normalized = resolve(root);
  allowedLibraryRoots.add(normalized);
  return normalized;
}

/** A folder the user chose in a native dialog: open now and trust later. */
function rememberChosenLibraryRoot(root: string): string {
  const normalized = rememberLibraryRoot(root);
  getTrustedRoots().add(normalized);
  return normalized;
}

function assertAllowedLibraryRoot(libraryRoot: string): string {
  const normalized = resolve(libraryRoot);
  if (!allowedLibraryRoots.has(normalized)) {
    throw new Error("Library root is not open in this session");
  }
  return normalized;
}

function assertAllowedReveal(fullPath: string): string {
  const normalized = resolve(fullPath);
  if (allowedRevealPaths.has(normalized)) {
    return normalized;
  }
  for (const root of allowedLibraryRoots) {
    if (isUnderRoot(root, normalized)) {
      return normalized;
    }
  }
  throw new Error("Path is not allowed to reveal");
}

/** Dev-only: toolkit examples/ next to packages/ */
function examplesLibraryPath(): string | null {
  if (!IS_DEV) return null;
  const candidate = join(process.env.APP_ROOT!, "..", "..", "examples");
  return existsSync(candidate) ? candidate : null;
}

const libraryWatcher = createLibraryWatcher((root, paths) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send("library:changed", { root, paths });
    }
  }
});

/** Commands shared by menu items and renderer shortcuts (see src/appCommands.ts). */
type AppCommand =
  | "new-prayer"
  | "open-library"
  | "save"
  | "save-all"
  | "settings"
  | "undo"
  | "redo"
  | "assign-speaker";

// --- Agent access ---------------------------------------------------------

let agentServer: AgentServer | null = null;
let agentNextId = 1;
const agentPending = new Map<number, (answer: { status: number; body: unknown }) => void>();
/** A confirmation in the app may take a while; an Agent should not wait forever. */
const AGENT_TIMEOUT_MS = 5 * 60 * 1000;

/** Discovery file: Agents (and the copied prompt) find the port here. */
function agentDiscoveryPath(): string {
  return join(app.getPath("userData"), "agent-access.json");
}

async function startAgentAccess(): Promise<void> {
  if (agentServer) return;
  agentServer = await startAgentServer(
    (request) =>
      new Promise((resolve) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win) {
          resolve({ status: 503, body: { ok: false, error: "The app has no open window" } });
          return;
        }
        const id = agentNextId++;
        const timer = setTimeout(() => {
          agentPending.delete(id);
          resolve({ status: 504, body: { ok: false, error: "The app did not answer in time" } });
        }, AGENT_TIMEOUT_MS);
        agentPending.set(id, (answer) => {
          clearTimeout(timer);
          resolve(answer);
        });
        win.webContents.send("agent:request", id, request);
      }),
  );
  const url = `http://127.0.0.1:${agentServer.port}/`;
  writeFileSync(
    agentDiscoveryPath(),
    `${JSON.stringify({ url, port: agentServer.port, pid: process.pid }, null, 2)}\n`,
  );
}

async function stopAgentAccess(): Promise<void> {
  const server = agentServer;
  agentServer = null;
  rmSync(agentDiscoveryPath(), { force: true });
  for (const [id, pending] of agentPending) {
    agentPending.delete(id);
    pending({ status: 503, body: { ok: false, error: "Agent access was turned off" } });
  }
  await server?.close();
}

// --- Text recognition (scans) ---------------------------------------------

let ocrService: ReturnType<typeof createOcrService> | null = null;

function ocr() {
  ocrService ??= createOcrService({
    root: join(app.getPath("userData"), "ocr"),
    fetch: (input, init) => net.fetch(String(input), init),
    onStatus: (languages) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send("ocr:languages", languages);
    },
  });
  return ocrService;
}

// --- Built-in model -------------------------------------------------------

let modelStore: ModelStore | null = null;

function builtInModel(): ModelStore {
  modelStore ??= createModelStore({
    root: join(app.getPath("userData"), "models"),
    entry: BUILT_IN_MODEL,
    fetch: (input, init) => net.fetch(String(input), init),
    onChange: (status) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send("model:status", status);
    },
  });
  return modelStore;
}

const modelDeviceInfo = async (device: ModelDevice): Promise<ModelDeviceInfo> => ({
  ...device,
  others: otherGpus(device.gpus, [...device.listed, ...(await systemGpus())]),
});

const modelProcess = createModelProcess(join(__dirname, "modelWorker.js"), (device) => {
  void modelDeviceInfo(device).then((info) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("model:device", info);
  });
});

const typesetProcess = createTypesetProcess(join(__dirname, "typesetWorker.js"));

/**
 * The printer's output profile for PDF/X-4, chosen once (this computer). A
 * copy lives in userData, so moving or deleting the original does not matter.
 */
type OutputProfile = { name: string };
const outputProfileFile = () => join(app.getPath("userData"), "print-output-profile.json");
const outputProfileData = () => join(app.getPath("userData"), "print-output-profile.icc");

function readOutputProfile(): OutputProfile | null {
  try {
    const stored = JSON.parse(readFileSync(outputProfileFile(), "utf8")) as Partial<OutputProfile>;
    if (typeof stored.name !== "string" || !existsSync(outputProfileData())) return null;
    return { name: stored.name };
  } catch {
    return null;
  }
}

function sendCommand(command: AppCommand): void {
  const win =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  win?.webContents.send("app:command", command);
}

const allowCloseWindows = new WeakSet<BrowserWindow>();
const dirtyWindows = new WeakSet<BrowserWindow>();

function createWindow(): BrowserWindow {
  const icon = resolveAppIconPath();
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    // Minimum window width; find bar + chrome need ~400px.
    minWidth: 400,
    minHeight: 400,
    title: APP_NAME,
    show: false,
    autoHideMenuBar: shouldAutoHideMenuBar(process.platform),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.once("ready-to-show", () => {
    // Ensure OS hit-testing is enabled (some Electron/macOS paths leave the
    // window visually fine but not receiving mouse input after DevTools races).
    win.setIgnoreMouseEvents(false);
    win.show();
    win.focus();
  });

  win.on("close", (event) => {
    if (allowCloseWindows.has(win) || !dirtyWindows.has(win)) return;
    event.preventDefault();
    win.webContents.send("app:close-requested");
  });

  if (VITE_DEV_SERVER_URL) {
    void win.loadURL(VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(join(RENDERER_DIST, "index.html"));
  }

  // Native edit menu for <input>/<textarea>. Block cells have their own menu.
  win.webContents.on("context-menu", (_event, params) => {
    const kind = nativeEditContextMenu(params);
    if (!kind) return;
    const items: Electron.MenuItemConstructorOptions[] =
      kind === "edit"
        ? [
            { role: "cut", enabled: params.editFlags.canCut },
            { role: "copy", enabled: params.editFlags.canCopy },
            { role: "paste", enabled: params.editFlags.canPaste },
            { type: "separator" },
            { role: "selectAll" },
          ]
        : [{ role: "copy" }];
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.webContents.on("preload-error", (_event, preloadPath, error) => {
    console.error("Preload failed:", preloadPath, error);
  });

  // Menu roles register CommandOrControl+Plus, which Windows/Linux often miss
  // for the unshifted "=" key and the numpad. Handle zoom keys directly.
  win.webContents.on("before-input-event", (event, input) => {
    const action = zoomActionFromInput(input, process.platform === "darwin");
    if (!action) return;
    event.preventDefault();
    applyZoomAction(win.webContents, action);
  });

  return win;
}

const LIBRARY_STYLES_FILE = ".orthodox-prayer-toolkit/styles.json";
const LIBRARY_TEMPLATES_FILE = ".orthodox-prayer-toolkit/templates.json";
const LIBRARY_MEMORY_FILE = ".orthodox-prayer-toolkit/memory.json";

function readLibraryConfig(libraryRoot: string, relativePath: string): string | null {
  const root = assertAllowedLibraryRoot(libraryRoot);
  const path = resolveUnderRoot(root, relativePath);
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8");
}

function registerIpc(): void {
  ipcMain.handle("app:getStartupLibrary", () => {
    const path = examplesLibraryPath();
    if (path) rememberLibraryRoot(path);
    return path;
  });

  ipcMain.handle("dialog:openLibrary", async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "Open prayer library folder",
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const chosen = result.filePaths[0];
    if (!chosen) return null;
    return rememberChosenLibraryRoot(chosen);
  });

  ipcMain.handle(
    "dialog:createLibrary",
    async (
      _evt,
      opts: { name: string; manifestJson: string },
    ): Promise<string | null> => {
      const rawName = typeof opts?.name === "string" ? opts.name.trim() : "";
      if (!rawName) throw new Error("Library name is required");
      if (/[/\\]/.test(rawName) || rawName === "." || rawName === "..") {
        throw new Error("Library name cannot contain path separators");
      }
      if (typeof opts?.manifestJson !== "string" || !opts.manifestJson.trim()) {
        throw new Error("manifestJson is required");
      }

      const result = await dialog.showOpenDialog({
        properties: ["openDirectory", "createDirectory"],
        title: "Choose location for the new library",
        buttonLabel: "Create here",
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      const parent = result.filePaths[0];
      if (!parent) return null;

      const root = join(parent, rawName);
      if (existsSync(root)) {
        throw new Error(`Folder already exists: ${rawName}`);
      }
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, "manifest.json"), opts.manifestJson, "utf8");
      return rememberChosenLibraryRoot(root);
    },
  );

  ipcMain.handle("library:openPath", async (event, libraryRoot: string) => {
    if (typeof libraryRoot !== "string" || !libraryRoot.trim()) {
      throw new Error("Invalid library path");
    }
    const normalized = resolve(libraryRoot);
    if (!existsSync(normalized) || !statSync(normalized).isDirectory()) {
      throw new Error(LIBRARY_GONE_MESSAGE);
    }
    if (allowedLibraryRoots.has(normalized) || getTrustedRoots().has(normalized)) {
      return rememberLibraryRoot(normalized);
    }
    // Not picked in a dialog yet (e.g. a recent folder from an older app
    // version): the user confirms natively, so the renderer cannot grant
    // itself access to arbitrary folders.
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.MessageBoxOptions = {
      type: "question",
      buttons: ["Open", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      message: "Open this library folder?",
      detail: normalized,
    };
    const { response } = win
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
    if (response !== 0) throw new Error("Opening the folder was cancelled");
    return rememberChosenLibraryRoot(normalized);
  });

  ipcMain.handle("library:watch", (_evt, libraryRoot: string | null) => {
    if (!libraryRoot) {
      libraryWatcher.stop();
      return;
    }
    if (!libraryWatcher.start(assertAllowedLibraryRoot(libraryRoot))) {
      throw new Error("The Library folder cannot be watched");
    }
  });

  ipcMain.handle(
    "edit:run",
    (event, action: "cut" | "copy" | "paste" | "selectAll") => {
      const wc = event.sender;
      if (action === "cut") wc.cut();
      else if (action === "copy") wc.copy();
      else if (action === "paste") wc.paste();
      else if (action === "selectAll") wc.selectAll();
    },
  );

  ipcMain.handle("library:there", (_evt, libraryRoot: string) => {
    const root = assertAllowedLibraryRoot(libraryRoot);
    return existsSync(root) && statSync(root).isDirectory();
  });

  ipcMain.handle("library:listJson", (_evt, libraryRoot: string) => {
    // Listing a folder that is not there is no empty Library.
    const root = resolveUnderRoot(assertAllowedLibraryRoot(libraryRoot), ".");
    const files: string[] = [];
    walkJsonFiles(root, root, files);
    return files.sort();
  });

  ipcMain.handle(
    "fs:readText",
    (_evt, libraryRoot: string, relativePath: string) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const full = resolveUnderRoot(root, relativePath);
      return readFileSync(full, "utf8");
    },
  );

  const MAX_READ_TEXTS = 100;

  ipcMain.handle(
    "fs:readTexts",
    (_evt, libraryRoot: string, relativePaths: unknown) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      if (
        !Array.isArray(relativePaths) ||
        !relativePaths.every((p): p is string => typeof p === "string")
      ) {
        throw new Error("relativePaths must be a string array");
      }
      if (relativePaths.length > MAX_READ_TEXTS) {
        throw new Error(`Too many paths (max ${MAX_READ_TEXTS})`);
      }
      // A file that cannot be read is left out: the scan marks it and goes on.
      return relativePaths.flatMap((relativePath) => {
        const full = resolveUnderRoot(root, relativePath);
        try {
          return [{ path: relativePath, text: readFileSync(full, "utf8") }];
        } catch {
          return [];
        }
      });
    },
  );

  ipcMain.handle(
    "fs:writeText",
    (_evt, libraryRoot: string, relativePath: string, content: string) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const full = resolveUnderRoot(root, relativePath);
      libraryWatcher.noteWrite(root, relativePath, content);
      writeFileAtomic(full, content);
    },
  );

  ipcMain.handle(
    "fs:replaceText",
    (_evt, libraryRoot: string, relativePath: string, expected: string | null, content: string) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const full = resolveUnderRoot(root, relativePath);
      if (!replaceFile(full, expected, content)) return false;
      libraryWatcher.noteWrite(root, relativePath, content);
      return true;
    },
  );

  ipcMain.handle(
    "fs:createText",
    (_evt, libraryRoot: string, relativePath: string, content: string) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const full = resolveUnderRoot(root, relativePath);
      if (!createFileExclusive(full, content)) return false;
      // Watcher events arrive asynchronously, after this synchronous note.
      libraryWatcher.noteWrite(root, relativePath, content);
      return true;
    },
  );

  ipcMain.handle(
    "fs:delete",
    (_evt, libraryRoot: string, relativePath: string) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const full = resolveUnderRoot(root, relativePath);
      libraryWatcher.noteWrite(root, relativePath, null);
      rmSync(full, { force: true });
    },
  );

  ipcMain.handle(
    "fs:deleteText",
    (_evt, libraryRoot: string, relativePath: string, expected: string) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const full = resolveUnderRoot(root, relativePath);
      if (!deleteFileHolding(full, expected)) return false;
      libraryWatcher.noteWrite(root, relativePath, null);
      return true;
    },
  );

  ipcMain.handle(
    "fs:rename",
    (
      _evt,
      libraryRoot: string,
      fromRelative: string,
      toRelative: string,
    ) => {
      const root = assertAllowedLibraryRoot(libraryRoot);
      const from = resolveUnderRoot(root, fromRelative);
      const to = resolveUnderRoot(root, toRelative);
      const content = readFileSync(from, "utf8");
      renameNoReplace(from, to);
      // Watcher events arrive asynchronously, after these synchronous notes.
      libraryWatcher.noteWrite(root, fromRelative, null);
      libraryWatcher.noteWrite(root, toRelative, content);
    },
  );

  ipcMain.handle("fs:exists", (_evt, libraryRoot: string, relativePath: string) => {
    const root = assertAllowedLibraryRoot(libraryRoot);
    return existsSync(resolveUnderRoot(root, relativePath));
  });

  ipcMain.handle("styles:readLibrary", (_evt, libraryRoot: string) =>
    readLibraryConfig(libraryRoot, LIBRARY_STYLES_FILE),
  );

  ipcMain.handle("templates:readLibrary", (_evt, libraryRoot: string) =>
    readLibraryConfig(libraryRoot, LIBRARY_TEMPLATES_FILE),
  );

  ipcMain.handle("memory:readLibrary", (_evt, libraryRoot: string) =>
    readLibraryConfig(libraryRoot, LIBRARY_MEMORY_FILE),
  );

  ipcMain.handle(
    "dialog:saveExport",
    async (_evt, defaultName: string, content: string | Uint8Array) => {
      const lower = defaultName.toLowerCase();
      const isHtml = lower.endsWith(".html");
      const isRtf = lower.endsWith(".rtf");
      const isDocx = lower.endsWith(".docx");
      const title = isHtml
        ? "Export HTML"
        : isRtf
          ? "Export Layout RTF"
          : isDocx
            ? "Export Word Document"
            : lower.endsWith(".flat.json")
              ? "Export flat variant JSON"
              : "Export prayer JSON";
      const filters = isHtml
        ? [
            { name: "HTML", extensions: ["html"] },
            { name: "All Files", extensions: ["*"] },
          ]
        : isRtf
          ? [
              { name: "RTF", extensions: ["rtf"] },
              { name: "All Files", extensions: ["*"] },
            ]
          : isDocx
            ? [
                { name: "Word Document", extensions: ["docx"] },
                { name: "All Files", extensions: ["*"] },
              ]
            : [
                { name: "JSON", extensions: ["json"] },
                { name: "All Files", extensions: ["*"] },
              ];
      const result = await dialog.showSaveDialog({
        title,
        defaultPath: defaultName,
        filters,
      });
      if (result.canceled || !result.filePath) return null;
      const saved = resolve(result.filePath);
      if (typeof content === "string") {
        writeFileSync(saved, content, "utf8");
      } else {
        writeFileSync(saved, Buffer.from(content));
      }
      allowedRevealPaths.add(saved);
      return saved;
    },
  );

  ipcMain.handle("typeset:compile", (_evt, source: unknown, slot: unknown) =>
    typesetProcess.compile(checkTypesetSource(source), checkTypesetSlot(slot)),
  );
  ipcMain.handle("typeset:pageSvg", (_evt, index: unknown, hash: unknown, slot: unknown) => {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
      throw new Error("Invalid page index");
    }
    if (hash !== undefined && (typeof hash !== "string" || !/^[0-9a-f]{32}$/.test(hash))) {
      throw new Error("Invalid page hash");
    }
    return typesetProcess.pageSvg(index, hash, checkTypesetSlot(slot));
  });
  // Print view closed: stop the engine so its memory is freed.
  ipcMain.handle("typeset:families", () => typesetProcess.families());
  ipcMain.handle("typeset:setFiles", (_evt, files: unknown) => typesetProcess.setFiles(checkTypesetFiles(files)));
  ipcMain.handle("typeset:warm", () => {
    typesetProcess.warm();
  });
  ipcMain.handle("typeset:close", () => {
    typesetProcess.close();
  });
  // PDF/X-4 stays a development feature until its output passed an external
  // preflight (docs/print-view.md); the menu is hidden in release builds.
  const requirePdfx = () => {
    if (app.isPackaged) throw new Error("PDF/X-4 output is not available in this version.");
  };
  ipcMain.handle("typeset:outputProfile", () => {
    const profile = readOutputProfile();
    return profile ? { name: profile.name } : null;
  });
  ipcMain.handle("typeset:pickOutputProfile", async (event) => {
    requirePdfx();
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "Choose the printer's output profile",
      message: "The CMYK ICC profile your printer asks for (for example FOGRA39 or FOGRA51).",
      properties: ["openFile" as const],
      filters: [{ name: "ICC profile", extensions: ["icc", "icm"] }],
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const path = picked.filePaths[0];
    if (picked.canceled || !path) return readOutputProfile();
    if (statSync(path).size > MAX_OUTPUT_PROFILE) throw new Error("This file is not an ICC colour profile.");
    const bytes = new Uint8Array(readFileSync(path));
    // The engine checks it is a CMYK printer profile and reads its name.
    const { description } = await typesetProcess.inspectProfile(bytes);
    const profile: OutputProfile = { name: description || basename(path).replace(/\.(icc|icm)$/i, "") };
    writeFileSync(outputProfileData(), bytes);
    writeFileSync(outputProfileFile(), JSON.stringify(profile));
    return profile;
  });
  // The fonts in a Library's `fonts/` folder print too (they move with it).
  ipcMain.handle("typeset:libraryFonts", (_evt, libraryRoot: unknown) => {
    if (typeof libraryRoot !== "string") throw new Error("Invalid library");
    return typesetProcess.addFontDir(join(assertAllowedLibraryRoot(libraryRoot), LIBRARY_FONT_DIR));
  });
  ipcMain.handle("typeset:savePdf", async (event, source: unknown, suggestedName: unknown, pdfx: unknown, slug: unknown, slot: unknown) => {
    const text = checkTypesetSource(source);
    const into = checkTypesetSlot(slot);
    const win = BrowserWindow.fromWebContents(event.sender);
    const name = typeof suggestedName === "string" && suggestedName ? suggestedName : "book";
    let pdfOptions: TypesetPdfOptions = {};
    if (pdfx === true) {
      requirePdfx();
      if (!readOutputProfile()) throw new Error("Choose the printer's output profile first.");
      // The engine checks the profile again before it writes PDF/X.
      pdfOptions = { outputProfile: new Uint8Array(readFileSync(outputProfileData())) };
    }
    const options = {
      title: pdfx === true ? "Save PDF/X-4" : "Save print PDF",
      defaultPath: `${name.replace(/[\\/:*?"<>|]/g, "-")}${pdfx === true ? " (PDF-X4)" : ""}.pdf`,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    };
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return null;
    // Exactly this source: the engine sets it and refuses when it has errors.
    writeFileSync(picked.filePath, await typesetProcess.pdf(text, { ...pdfOptions, slug: checkTypesetSlug(slug) }, into));
    return picked.filePath;
  });
  ipcMain.handle("import:fetchSource", async (_evt, url: unknown) => {
    if (typeof url !== "string") throw new Error("Invalid address");
    return fetchSource(url, (input, init) => net.fetch(String(input), init));
  });

  ipcMain.handle("agent:setEnabled", async (_evt, enabled: unknown) => {
    if (enabled === true) await startAgentAccess();
    else await stopAgentAccess();
    return agentServer?.port ?? null;
  });
  ipcMain.handle("agent:status", () => agentServer?.port ?? null);
  ipcMain.on("agent:respond", (_evt, id: unknown, answer: unknown) => {
    if (typeof id !== "number") return;
    const pending = agentPending.get(id);
    if (!pending) return;
    agentPending.delete(id);
    pending(answer as { status: number; body: unknown });
  });

  ipcMain.handle("ocr:languages", () => ocr().languages());
  ipcMain.handle("ocr:download", (_evt, code: unknown) => {
    if (typeof code !== "string") throw new Error("Invalid language");
    return ocr().download(code);
  });
  ipcMain.handle("ocr:cancelDownload", (_evt, code: unknown) => {
    if (typeof code === "string") ocr().cancelDownload(code);
  });
  ipcMain.handle("ocr:remove", (_evt, code: unknown) => {
    if (typeof code === "string") ocr().remove(code);
  });
  ipcMain.handle("ocr:recognize", async (event, job: unknown, image: unknown, codes: unknown) => {
    if (
      typeof job !== "number" ||
      !(image instanceof Uint8Array) ||
      !Array.isArray(codes) ||
      !codes.every((c) => typeof c === "string")
    ) {
      throw new Error("Invalid recognition request");
    }
    const sender = event.sender;
    try {
      return await ocr().recognize(job, image, codes, (progress) => {
        if (!sender.isDestroyed()) sender.send("ocr:progress", job, progress);
      });
    } catch (error) {
      if (error instanceof OcrCancelled) return null;
      throw error;
    }
  });
  ipcMain.handle("ocr:cancel", (_evt, job: unknown) => {
    if (typeof job === "number") return ocr().cancel(job);
  });

  ipcMain.handle("model:status", () => builtInModel().status());
  ipcMain.handle("model:download", () => {
    void builtInModel().download();
  });
  ipcMain.handle("model:cancel", () => builtInModel().cancel());
  ipcMain.handle("model:remove", () => {
    modelProcess.stop();
    builtInModel().remove();
  });
  ipcMain.handle("model:device", async () => {
    const files = builtInModel().installedFiles();
    const device = files ? await modelProcess.device(files[0]!) : null;
    return device ? modelDeviceInfo(device) : null;
  });
  ipcMain.handle("model:decide", (event, job: unknown, prompt: unknown) => {
    if (typeof job !== "number" || typeof prompt !== "object" || prompt === null) {
      throw new Error("Invalid Decision request");
    }
    const files = builtInModel().installedFiles();
    if (!files) throw new Error("The Built-in model is not installed");
    const sender = event.sender;
    modelProcess.decide(job, files[0]!, prompt as DecisionPrompt, (message) => {
      if (!sender.isDestroyed()) sender.send("model:decision", message);
    });
  });
  ipcMain.handle("model:generate", (event, job: unknown, request: unknown) => {
    const r = request as { system?: unknown; user?: unknown; maxTokens?: unknown } | null;
    if (typeof job !== "number" || typeof r?.system !== "string" || typeof r.user !== "string") {
      throw new Error("Invalid generate request");
    }
    const files = builtInModel().installedFiles();
    if (!files) throw new Error("The Built-in model is not installed");
    const sender = event.sender;
    modelProcess.generate(
      job,
      files[0]!,
      { system: r.system, user: r.user, maxTokens: typeof r.maxTokens === "number" ? r.maxTokens : undefined },
      (message) => {
        if (!sender.isDestroyed()) sender.send("model:decision", message);
      },
    );
  });
  ipcMain.handle("model:cancelDecide", (_evt, job: unknown) => {
    if (typeof job === "number") modelProcess.cancel(job);
  });

  ipcMain.handle("dialog:pickPrayerJson", async () => {
    const result = await dialog.showOpenDialog({
      title: "Import prayer JSON",
      properties: ["openFile"],
      filters: [
        { name: "JSON", extensions: ["json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const chosen = result.filePaths[0];
    if (!chosen) return null;
    const full = resolve(chosen);
    if (!existsSync(full) || !statSync(full).isFile()) {
      throw new Error("File not found");
    }
    return {
      name: basename(full),
      content: readFileSync(full, "utf8"),
    };
  });

  ipcMain.handle("shell:showItem", (_evt, fullPath: string) => {
    const allowed = assertAllowedReveal(fullPath);
    if (existsSync(allowed) && statSync(allowed).isDirectory()) {
      void shell.openPath(allowed);
    } else {
      shell.showItemInFolder(allowed);
    }
  });

  ipcMain.handle("path:basename", (_evt, p: string) => basename(p));

  ipcMain.on("app:set-dirty", (event, dirty: boolean) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (dirty) dirtyWindows.add(win);
    else dirtyWindows.delete(win);
  });

  ipcMain.on("app:confirm-close", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    dirtyWindows.delete(win);
    allowCloseWindows.add(win);
    win.close();
  });

  ipcMain.handle("app:get-info", () => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
  }));

  ipcMain.handle("app:check-for-updates", async () => {
    const result = await queryUpdateStatus();
    broadcastUpdateStatus(result);
    return result;
  });

  ipcMain.on("app:confirm-install", () => {
    const run = whenSavedRun;
    whenSavedRun = null;
    run?.();
  });

  ipcMain.handle("app:install-update", () => {
    if (!pendingUpdateVersion) return { ok: false as const };
    promptInstallUpdate(pendingUpdateVersion, true);
    return { ok: true as const };
  });
}

type UpdateCheckSource = "startup" | "menu";

let updatePromptDismissedThisSession = false;
let pendingUpdateVersion: string | null = null;
let downloadedUpdateFile: string | null = null;
let manualCheckInFlight = false;
let installPromptOpen = false;

function broadcastUpdateStatus(result: AppUpdateCheckResult): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send("app:update-status", result);
    }
  }
}

function readFeedResult(result: unknown): {
  latestVersion: string | null;
  isUpdateAvailable: boolean | null;
} {
  if (!result || typeof result !== "object") {
    return { latestVersion: null, isUpdateAvailable: null };
  }
  const isUpdateAvailable =
    "isUpdateAvailable" in result && typeof result.isUpdateAvailable === "boolean"
      ? result.isUpdateAvailable
      : null;
  let latestVersion: string | null = null;
  if (
    "updateInfo" in result &&
    result.updateInfo &&
    typeof result.updateInfo === "object" &&
    "version" in result.updateInfo &&
    typeof result.updateInfo.version === "string"
  ) {
    latestVersion = result.updateInfo.version;
  }
  return { latestVersion, isUpdateAvailable };
}

async function queryUpdateStatus(): Promise<AppUpdateCheckResult> {
  const currentVersion = app.getVersion();
  if (!app.isPackaged) {
    return resolveUpdateCheck({
      packaged: false,
      currentVersion,
      pendingVersion: null,
      latestVersion: null,
      isUpdateAvailable: null,
      errorMessage: null,
    });
  }
  if (pendingUpdateVersion) {
    return resolveUpdateCheck({
      packaged: true,
      currentVersion,
      pendingVersion: pendingUpdateVersion,
      latestVersion: pendingUpdateVersion,
      isUpdateAvailable: true,
      errorMessage: null,
    });
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    const feed = readFeedResult(result);
    return resolveUpdateCheck({
      packaged: true,
      currentVersion,
      pendingVersion: pendingUpdateVersion,
      latestVersion: feed.latestVersion,
      isUpdateAvailable: feed.isUpdateAvailable,
      errorMessage: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[autoUpdater] Check failed:", message);
    return resolveUpdateCheck({
      packaged: true,
      currentVersion,
      pendingVersion: pendingUpdateVersion,
      latestVersion: null,
      isUpdateAvailable: null,
      errorMessage: message,
    });
  }
}

function updaterParentWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

function showUpdaterDialog(
  options: Electron.MessageBoxOptions,
): Promise<Electron.MessageBoxReturnValue> {
  const win = updaterParentWindow();
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

function promptInstallUpdate(version: string, force: boolean): void {
  if (installPromptOpen) return;
  if (!force && updatePromptDismissedThisSession) return;
  if (force) {
    updatePromptDismissedThisSession = false;
  }
  installPromptOpen = true;

  void showUpdaterDialog({
    type: "info",
    title: "Update ready",
    message: `Version ${version} has been downloaded.`,
    detail:
      "Install and restart now, or continue working. If you choose Later, you will be asked again the next time you open the app.",
    buttons: ["Install and Restart", "Later"],
    defaultId: 0,
    cancelId: 1,
  }).then((result) => {
    installPromptOpen = false;
    if (result.response === 0) {
      // Sheet must finish dismissing before we quit the parent window.
      setImmediate(() => requestInstallAndRestart());
      return;
    }
    updatePromptDismissedThisSession = true;
    autoUpdater.autoInstallOnAppQuit = false;
  });
}

function allowWindowsToClose(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    allowCloseWindows.add(win);
    win.removeAllListeners("close");
  }
}

/** What runs once the renderer has dealt with unsaved prayers. */
let whenSavedRun: (() => void) | null = null;

/** Unsaved prayers first: the renderer asks Save all / Discard / Cancel. */
function whenSaved(run: () => void): void {
  const dirty = BrowserWindow.getAllWindows().find(
    (win) => !win.isDestroyed() && dirtyWindows.has(win),
  );
  if (dirty) {
    whenSavedRun = run;
    dirty.webContents.send("app:install-requested");
    return;
  }
  run();
}

function requestInstallAndRestart(): void {
  whenSaved(installAndRestart);
}

/** Packaged builds only: a development run is not replaced by a release. */
let nativeMove: ReturnType<typeof setupNativeMove> | null = null;

/** Close guards are removed only once the install really starts. */
function installAndRestart(): void {
  if (process.platform === "darwin") {
    if (!downloadedUpdateFile) {
      void showUpdaterDialog({
        type: "error",
        title: "Update install failed",
        message: "Could not install the update.",
        detail:
          "The downloaded file is missing. Quit the app and install the latest DMG from GitHub Releases.",
      });
      return;
    }
    try {
      startMacUpdateInstall({
        execPath: process.execPath,
        pid: process.pid,
        zipPath: downloadedUpdateFile,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error("[autoUpdater] macOS install helper failed:", detail);
      void showUpdaterDialog({
        type: "error",
        title: "Update install failed",
        message: "Could not install the update.",
        detail,
      });
      return;
    }
    allowWindowsToClose();
    app.quit();
    return;
  }
  allowWindowsToClose();
  autoUpdater.quitAndInstall(false, true);
}

function showManualCheckError(error: unknown): void {
  if (!manualCheckInFlight) return;
  manualCheckInFlight = false;
  const detail = error instanceof Error ? error.message : String(error);
  void showUpdaterDialog({
    type: "error",
    title: "Update check failed",
    message: "Could not check for updates.",
    detail,
  });
}

async function runUpdateCheck(source: UpdateCheckSource): Promise<void> {
  if (!app.isPackaged) {
    if (source === "menu") {
      await showUpdaterDialog({
        type: "info",
        title: "Updates",
        message: "Update checks run only in packaged builds.",
      });
    }
    return;
  }

  if (source === "menu" && pendingUpdateVersion) {
    promptInstallUpdate(pendingUpdateVersion, true);
    return;
  }

  if (source === "menu") {
    manualCheckInFlight = true;
  }

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    console.error(`[autoUpdater] ${source} check failed:`, error);
    if (source === "menu") {
      showManualCheckError(error);
    }
  }
}

function onCheckForUpdatesMenu(): void {
  void runUpdateCheck("menu");
}

function setupAutoUpdater(): void {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  // Squirrel.Mac (used by electron-updater on Darwin) needs a Developer ID.
  // Ad-hoc / unsigned builds no-op on quitAndInstall; we swap the .app ourselves.
  autoUpdater.autoInstallOnAppQuit = process.platform !== "darwin";

  autoUpdater.on("checking-for-update", () => {
    console.log("[autoUpdater] Checking for update…");
  });
  autoUpdater.on("update-available", (info) => {
    console.log(`[autoUpdater] Update available: ${info.version}`);
    broadcastUpdateStatus(
      resolveUpdateCheck({
        packaged: true,
        currentVersion: app.getVersion(),
        pendingVersion: pendingUpdateVersion,
        latestVersion: info.version,
        isUpdateAvailable: true,
        errorMessage: null,
      }),
    );
    if (manualCheckInFlight) {
      void showUpdaterDialog({
        type: "info",
        title: "Update available",
        message: `Version ${info.version} is available and is downloading.`,
        detail: "You'll be asked to install it when the download finishes.",
      });
    }
  });
  autoUpdater.on("update-not-available", (info) => {
    console.log("[autoUpdater] Already up to date.");
    broadcastUpdateStatus(
      resolveUpdateCheck({
        packaged: true,
        currentVersion: app.getVersion(),
        pendingVersion: pendingUpdateVersion,
        latestVersion: info.version,
        isUpdateAvailable: false,
        errorMessage: null,
      }),
    );
    if (manualCheckInFlight) {
      manualCheckInFlight = false;
      void showUpdaterDialog({
        type: "info",
        title: "Updates",
        message: "You're up to date.",
        detail: `Version ${app.getVersion()} is the latest release.`,
      });
    }
  });
  autoUpdater.on("error", (error) => {
    console.error("[autoUpdater]", error);
    showManualCheckError(error);
  });
  autoUpdater.on("update-downloaded", (info) => {
    pendingUpdateVersion = info.version;
    downloadedUpdateFile =
      "downloadedFile" in info && typeof info.downloadedFile === "string"
        ? info.downloadedFile
        : null;
    console.log(`[autoUpdater] Downloaded ${info.version}.`);
    broadcastUpdateStatus(
      resolveUpdateCheck({
        packaged: true,
        currentVersion: app.getVersion(),
        pendingVersion: pendingUpdateVersion,
        latestVersion: info.version,
        isUpdateAvailable: true,
        errorMessage: null,
      }),
    );
    const force = manualCheckInFlight;
    if (manualCheckInFlight) {
      manualCheckInFlight = false;
    }
    promptInstallUpdate(info.version, force);
  });

  // Delay so the window can appear before network I/O.
  setTimeout(() => {
    void runUpdateCheck("startup");
  }, 5_000);
}

function sendToFocusedWindow(channel: string): void {
  const win =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  win?.webContents.send(channel);
}

function buildAppMenu(): void {
  // Keep the menu (and its accelerators) on every platform. Windows/Linux hide
  // the in-window bar by default; Alt shows it, View → Show Menu Bar pins it.
  const isMac = process.platform === "darwin";
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              {
                label: "Settings…",
                accelerator: "CmdOrCtrl+,",
                click: () => sendCommand("settings"),
              },
              {
                label: "Check for Updates…",
                click: () => onCheckForUpdatesMenu(),
              },
              {
                label: "Get the New App…",
                click: () => nativeMove?.fromMenu(),
              },
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Prayer",
          accelerator: "CmdOrCtrl+N",
          click: () => sendCommand("new-prayer"),
        },
        {
          label: "Open Library…",
          accelerator: "CmdOrCtrl+O",
          click: () => sendCommand("open-library"),
        },
        { type: "separator" },
        {
          label: "Save",
          accelerator: "CmdOrCtrl+S",
          click: () => sendCommand("save"),
        },
        {
          label: "Save All",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => sendCommand("save-all"),
        },
        ...(!isMac
          ? [
              { type: "separator" as const },
              {
                label: "Settings…",
                accelerator: "CmdOrCtrl+,",
                click: () => sendCommand("settings"),
              },
            ]
          : []),
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        // App undo across blocks; falls back to native undo while typing.
        {
          label: "Undo",
          accelerator: "CmdOrCtrl+Z",
          click: () => sendCommand("undo"),
        },
        {
          label: "Redo",
          accelerator: "Shift+CmdOrCtrl+Z",
          click: () => sendCommand("redo"),
        },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        {
          label: "Find…",
          accelerator: "CmdOrCtrl+F",
          click: () => sendToFocusedWindow("app:find"),
        },
        {
          label: "Find Next",
          accelerator: "CmdOrCtrl+G",
          click: () => sendToFocusedWindow("app:find-next"),
        },
        { type: "separator" },
        {
          label: "Speaker…",
          accelerator: "CmdOrCtrl+Shift+P",
          click: () => sendCommand("assign-speaker"),
        },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        {
          role: "zoomIn",
          accelerator: "CommandOrControl+=",
          visible: false,
        },
        {
          role: "zoomIn",
          accelerator: "CommandOrControl+numadd",
          visible: false,
        },
        { role: "zoomOut" },
        {
          role: "zoomOut",
          accelerator: "CommandOrControl+numsub",
          visible: false,
        },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(!isMac
          ? [
              { type: "separator" as const },
              {
                label: "Show Menu Bar",
                type: "checkbox" as const,
                checked: false,
                click: (
                  item: Electron.MenuItem,
                  win?: Electron.BaseWindow,
                ) => {
                  if (!win) return;
                  applyMenuBarPinned(win, item.checked);
                },
              },
            ]
          : []),
      ],
    },
    {
      label: "Help",
      submenu: [
        ...(!isMac
          ? [
              {
                label: "Check for Updates…",
                click: () => onCheckForUpdatesMenu(),
              },
              {
                label: "Get the New App…",
                click: () => nativeMove?.fromMenu(),
              },
              { type: "separator" as const },
            ]
          : []),
        {
          label: "GitHub Releases",
          click: () => {
            void shell.openExternal(
              "https://github.com/mchlrdev/orthodox-prayer-toolkit/releases",
            );
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  const icon = resolveAppIconPath();
  if (icon && process.platform === "darwin" && app.dock) {
    app.dock.setIcon(icon);
  }

  registerIpc();
  buildAppMenu();
  const win = createWindow();
  if (app.isPackaged) {
    nativeMove = setupNativeMove({ whenSaved, allowClose: allowWindowsToClose });
    nativeMove.start(win);
  }
  setupAutoUpdater();

  // Don't auto-open DevTools on launch — on macOS that can race with window
  // hit-testing and leave the UI unable to receive clicks. Toggle manually.
  if (IS_DEV) {
    globalShortcut.register("CommandOrControl+Shift+I", () => {
      const win = BrowserWindow.getFocusedWindow();
      if (!win) return;
      if (win.webContents.isDevToolsOpened()) win.webContents.closeDevTools();
      else win.webContents.openDevTools({ mode: "detach" });
    });
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  typesetProcess.stop();
  globalShortcut.unregisterAll();
  void stopAgentAccess();
  modelStore?.cancel();
  modelProcess.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
