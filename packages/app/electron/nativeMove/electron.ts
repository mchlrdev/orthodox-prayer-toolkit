/** The move to the native app with this app's Electron around it (move.ts). */
import { app, BrowserWindow, dialog, net, shell } from "electron";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildSettingsExport, OLD_TRUSTED_FILE, SETTINGS_EXPORT_FILE } from "@orthodox-prayer-toolkit/editor/settingsTakeover";
import nativeApp from "../../../../native/app/nsh.json";
import { writeFileAtomic } from "../../nodeFs";
import { resolveMacAppBundle } from "../macUpdateInstall";
import { createNativeMove, type MoveDeps } from "./move";

const RELEASES = `https://github.com/${nativeApp.updater.github}/releases/latest`;

/** The new app reads this on its first start. */
async function exportSettings(): Promise<void> {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;
  try {
    const settings = (await win.webContents.executeJavaScript("Object.assign({}, localStorage)")) as Record<string, string>;
    const data = app.getPath("userData");
    const trusted = join(data, OLD_TRUSTED_FILE);
    const roots = existsSync(trusted) ? (JSON.parse(readFileSync(trusted, "utf8")) as string[]) : [];
    writeFileAtomic(join(data, SETTINGS_EXPORT_FILE), buildSettingsExport(settings, roots, app.getVersion()));
  } catch (error) {
    console.error("[nativeMove] could not write the settings for the new app:", error);
  }
}

function progressWindow(): ReturnType<MoveDeps["progress"]> {
  const abort = new AbortController();
  const parent = BrowserWindow.getAllWindows()[0];
  const win = new BrowserWindow({
    width: 360,
    height: 110,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: "Downloading the new app",
    ...(parent ? { parent } : {}),
  });
  win.setMenu(null);
  const page = '<body style="font:13px system-ui;margin:20px">Downloading the new app…<progress style="width:100%" max="1"></progress>';
  void win.loadURL(`data:text/html,${encodeURIComponent(page)}`);
  let done = false;
  let shown = 0;
  // Closing the window is Cancel.
  win.on("closed", () => {
    if (!done) abort.abort();
  });
  return {
    signal: abort.signal,
    update: (part) => {
      if (win.isDestroyed() || part - shown < 0.01) return;
      shown = part;
      void win.webContents.executeJavaScript(`document.querySelector("progress").value=${part}`).catch(() => {});
    },
    close: () => {
      done = true;
      if (!win.isDestroyed()) win.close();
    },
  };
}

const run = (file: string, args: string[]): Promise<number | null> =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: "ignore" });
    child.once("error", reject);
    child.once("close", resolve);
  });

async function must(file: string, args: string[], what: string): Promise<void> {
  if ((await run(file, args)) !== 0) throw new Error(what);
}

export function setupNativeMove(hooks: { whenSaved: (run: () => void) => void; allowClose: () => void }) {
  const translated = process.platform === "darwin" && app.runningUnderARM64Translation;
  const move = createNativeMove({
    platform: process.platform,
    arch: translated ? "arm64" : process.arch,
    systemVersion: process.getSystemVersion(),
    source: { url: `${RELEASES}/download/latest.json`, publicKey: nativeApp.updater.publicKey, id: nativeApp.id },
    page: RELEASES,
    dataDir: join(app.getPath("userData"), "native-move"),
    appBundle: resolveMacAppBundle(process.execPath),
    home: homedir(),
    localAppData: process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
    pid: process.pid,
    fetch: (input, init) => net.fetch(input as string, init),
    ask: async ({ message, detail, buttons }) => {
      const options = { type: "info" as const, message, detail, buttons, defaultId: 0, cancelId: buttons.length > 1 ? 1 : 0 };
      const parent = BrowserWindow.getAllWindows()[0];
      return (await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options))).response;
    },
    progress: progressWindow,
    openPage: (url) => shell.openExternal(url),
    exportSettings,
    whenSaved: hooks.whenSaved,
    quit: () => {
      hooks.allowClose();
      app.quit();
    },
    start: (file, args) => spawn(file, args, { detached: true, stdio: "ignore" }).unref(),
    run,
    unpack: async (archive, into) => {
      mkdirSync(into, { recursive: true });
      await must("tar", ["-xzf", archive, "-C", into], "The download could not be unpacked.");
    },
    verifyBundle: (bundle) =>
      must("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], "The new app's signature is broken."),
    missingLibraries: (program) =>
      (spawnSync("ldd", [program], { encoding: "utf8" }).stdout ?? "")
        .split("\n")
        .filter((line) => line.includes("not found"))
        .map((line) => line.trim().split(" ")[0]!),
  });

  return {
    fromMenu: () => void move.fromMenu(),
    /** Once the window's settings can be read. */
    start: (win: BrowserWindow) =>
      win.webContents.once("did-finish-load", () => void exportSettings().then(move.start)),
  };
}
