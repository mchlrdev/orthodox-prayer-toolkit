/**
 * The last Electron version's offer to move to the native app: what is asked,
 * and in which order things happen. Electron comes in through `MoveDeps`
 * (electron/nativeMove/electron.ts).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { versionLabel } from "@orthodox-prayer-toolkit/editor/versionLabel";
import { installLinux, installWindows, macInstallProblem, macInstallScript } from "./install";
import { downloadAsset, fetchNativeAsset, platformKey, type NativeAsset, type ReleaseSource } from "./release";

export type MoveDeps = {
  platform: string;
  arch: string;
  systemVersion: string;
  source: ReleaseSource;
  /** Where the new app can be downloaded by hand. */
  page: string;
  /** This app's own folder for the download, the log and the notes of a move. */
  dataDir: string;
  appBundle: string;
  home: string;
  localAppData: string;
  pid: number;
  fetch: typeof fetch;
  /** A message box; the index of the pressed button. */
  ask: (box: { message: string; detail: string; buttons: string[] }) => Promise<number>;
  progress: () => { update: (part: number) => void; close: () => void; signal: AbortSignal };
  openPage: (url: string) => Promise<void>;
  /** Writes the settings for the new app. */
  exportSettings: () => Promise<void>;
  /** Asks about unsaved changes; `run` only when the app may quit. */
  whenSaved: (run: () => void) => void;
  quit: () => void;
  /** A program that outlives this one. */
  start: (file: string, args: string[]) => void;
  /** A program waited for; its exit code. */
  run: (file: string, args: string[]) => Promise<number | null>;
  unpack: (archive: string, into: string) => Promise<void>;
  /** Throws when the macOS bundle's signature is broken. */
  verifyBundle: (bundle: string) => Promise<void>;
  missingLibraries: (program: string) => string[];
};

const NEW_APP = "A completely new app";
const NOT_INSTALLED = "The new app was not installed";
const PAGE = "Download page";

export function createNativeMove(deps: MoveDeps) {
  const mac = deps.platform === "darwin";
  const note = (name: string) => join(deps.dataDir, name);
  const readNote = (name: string) => (existsSync(note(name)) ? readFileSync(note(name), "utf8").trim() : null);
  const writeNote = (name: string, text: string) => {
    mkdirSync(deps.dataDir, { recursive: true });
    writeFileSync(note(name), text);
  };
  let busy = false;

  async function choose(message: string, detail: string, buttons: string[]): Promise<string> {
    return buttons[await deps.ask({ message, detail, buttons })] ?? "";
  }

  async function failed(reason: string): Promise<void> {
    const pressed = await choose(NOT_INSTALLED, `${reason}\n\nThis app is unchanged.`, [PAGE, "OK"]);
    if (pressed === PAGE) await deps.openPage(deps.page);
  }

  /** Quits for the app at `program`, installed beside this one. */
  async function leaveFor(program: string): Promise<void> {
    await deps.exportSettings();
    deps.whenSaved(() => {
      deps.start(program, []);
      deps.quit();
    });
  }

  async function install(asset: NativeAsset): Promise<void> {
    const problem = mac ? macInstallProblem(deps.appBundle) : null;
    if (problem) return failed(problem);
    rmSync(note("download"), { recursive: true, force: true });
    mkdirSync(note("download"), { recursive: true });
    const archive = note(join("download", new URL(asset.url).pathname.split("/").pop() || "app"));
    const progress = deps.progress();
    try {
      await downloadAsset(deps.fetch, asset, archive, progress.update, progress.signal);
    } finally {
      progress.close();
    }

    if (deps.platform === "win32") {
      const program = await installWindows(archive, join(deps.localAppData, "Programs", "Orthodox Prayer Toolkit Native"), deps.run);
      writeNote("installed.txt", program);
      rmSync(note("download"), { recursive: true, force: true });
      return leaveFor(program);
    }
    if (deps.platform === "linux") {
      const staging = note(join("download", "unpacked"));
      await deps.unpack(archive, staging);
      const program = installLinux({
        staging,
        target: join(deps.home, ".local/opt/orthodox-prayer-toolkit"),
        applications: join(deps.home, ".local/share/applications"),
        id: deps.source.id,
        missingLibraries: deps.missingLibraries,
      });
      writeNote("installed.txt", program);
      rmSync(note("download"), { recursive: true, force: true });
      return leaveFor(program);
    }

    const unpacked = note(join("download", "unpacked"));
    await deps.unpack(archive, unpacked);
    rmSync(archive, { force: true });
    const name = readdirSync(unpacked).find((entry) => entry.endsWith(".app"));
    const fresh = join(unpacked, name ?? "");
    if (!name || !readFileSync(join(fresh, "Contents/Info.plist"), "utf8").includes(`<string>${deps.source.id}</string>`)) {
      throw new Error("The download is not the new app.");
    }
    await deps.verifyBundle(fresh);
    await deps.exportSettings();
    deps.whenSaved(() => {
      const script = note("install.sh");
      writeFileSync(script, macInstallScript(), { mode: 0o755 });
      deps.start("/bin/bash", [script, String(deps.pid), fresh, deps.appBundle, note("install.log"), note("failed.txt"), "/usr/bin/open"]);
      deps.quit();
    });
  }

  async function offer(asset: NativeAsset): Promise<void> {
    const where = mac ? "takes this app's place" : "is installed beside this one, which you can remove afterwards";
    const pressed = await choose(
      NEW_APP,
      `Orthodox Prayer Toolkit ${versionLabel(asset.version)} is a new app; this one gets no new features. It ${where}.\n\n` +
        "Your Libraries stay where they are. Settings and recent Libraries come along. Agent access must be set up again.",
      ["Install now", "Later", PAGE],
    );
    if (pressed === PAGE) await deps.openPage(deps.page);
    if (pressed === "Install now") await install(asset);
  }

  /** `said`: the user asked, so say why there is nothing to offer. */
  async function check(said: boolean): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const reason = readNote("failed.txt");
      if (reason !== null) {
        rmSync(note("failed.txt"), { force: true });
        await failed(reason);
      }
      if (mac && Number.parseInt(deps.systemVersion, 10) < 14) {
        if (said || readNote("told-old-system") === null) {
          writeNote("told-old-system", "");
          await choose("The new app needs macOS 14 or later", "This app stays as it is and keeps working.", ["OK"]);
        }
        return;
      }
      const installed = mac ? null : readNote("installed.txt");
      if (installed && existsSync(installed)) {
        const pressed = await choose("The new app is installed", "You can remove this old app.", ["Open new app", "Not now"]);
        if (pressed === "Open new app") await leaveFor(installed);
        return;
      }
      const key = platformKey(deps.platform, deps.arch);
      let asset: NativeAsset | null = null;
      try {
        asset = key ? await fetchNativeAsset(deps.fetch, deps.source, key) : null;
      } catch (error) {
        console.error("[nativeMove] check failed:", error);
        if (said) await failed(error instanceof Error ? error.message : String(error));
        return;
      }
      if (!asset) {
        if (said) await choose("Not available for this computer yet", "This app keeps updating as before.", ["OK"]);
        return;
      }
      try {
        await offer(asset);
      } catch (error) {
        // A download the user closed is not a failure.
        if (error instanceof Error && error.name === "AbortError") return;
        console.error("[nativeMove] install failed:", error);
        await failed(error instanceof Error ? error.message : String(error));
      }
    } finally {
      busy = false;
    }
  }

  return { start: () => check(false), fromMenu: () => check(true) };
}
