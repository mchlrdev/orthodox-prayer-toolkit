// @vitest-environment node
// The macOS swap script on copies in a scratch folder, with real processes.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installLinux, installWindows, macInstallScript } from "../electron/nativeMove/install";

const work = realpathSync(mkdtempSync(join(tmpdir(), "native-move-")));
const apps: string[] = [];

/** Ends what the fake apps left running: only processes started from our folder. */
function killApps() {
  for (const line of execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8" }).split("\n")) {
    const [, pid, comm] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
    if (pid && comm?.startsWith(work)) process.kill(Number(pid), "SIGKILL");
  }
}

describe.skipIf(process.platform !== "darwin")("moving to the native app on macOS", () => {
  beforeAll(() => {
    writeFileSync(join(work, "stays.c"), "#include <unistd.h>\nint main(void){sleep(60);return 0;}\n");
    writeFileSync(join(work, "dies.c"), "int main(void){return 1;}\n");
    for (const name of ["stays", "dies"]) execFileSync("cc", ["-o", join(work, name), join(work, `${name}.c`)]);
    writeFileSync(join(work, "open.sh"), '#!/bin/sh\n"$1/Contents/MacOS/app" >/dev/null 2>&1 &\n', { mode: 0o755 });
    writeFileSync(join(work, "install.sh"), macInstallScript(), { mode: 0o755 });
  });
  afterAll(() => {
    killApps();
    rmSync(work, { recursive: true, force: true });
  });

  function fakeApp(at: string, version: string, program = "stays") {
    mkdirSync(join(at, "Contents/MacOS"), { recursive: true });
    cpSync(join(work, program), join(at, "Contents/MacOS/app"));
    chmodSync(join(at, "Contents/MacOS/app"), 0o755);
    writeFileSync(join(at, "Contents/version"), version);
  }

  function scene(name: string, program = "stays") {
    const dir = join(work, name);
    const installed = join(dir, "Applications/Orthodox Prayer Toolkit.app");
    const fresh = join(dir, "download/Orthodox Prayer Toolkit.app");
    fakeApp(installed, "old");
    fakeApp(fresh, "new", program);
    mkdirSync(join(dir, "home/.Trash"), { recursive: true });
    apps.push(installed);
    return { dir, installed, fresh, failed: join(dir, "failed.txt") };
  }
  type Scene = ReturnType<typeof scene>;

  function run(s: Scene, more: { pid?: number; open?: string; path?: string } = {}) {
    return spawnSync(
      "/bin/bash",
      [join(work, "install.sh"), String(more.pid ?? 999_999), s.fresh, s.installed, join(s.dir, "log"), s.failed, more.open ?? join(work, "open.sh")],
      { env: { PATH: `${more.path ? `${more.path}:` : ""}/usr/bin:/bin`, HOME: join(s.dir, "home"), MOVE_WAIT: "2", MOVE_SETTLE: "1" }, timeout: 30_000 },
    );
  }
  const version = (app: string) => readFileSync(join(app, "Contents/version"), "utf8");
  const beside = (s: Scene) => readdirSync(join(s.dir, "Applications"));
  const running = (app: string) =>
    execFileSync("/bin/ps", ["-axo", "comm="], { encoding: "utf8" }).includes(`${app}/Contents/MacOS/app`);

  it("puts the new app in place, starts it and moves the old one to the Trash", () => {
    const s = scene("ok");
    expect(run(s).status).toBe(0);
    expect(version(s.installed)).toBe("new");
    expect(beside(s)).toEqual(["Orthodox Prayer Toolkit.app"]);
    expect(readdirSync(join(s.dir, "home/.Trash"))).toHaveLength(1);
    expect(existsSync(s.failed)).toBe(false);
    expect(existsSync(s.fresh)).toBe(false);
    expect(running(s.installed)).toBe(true);
    killApps();
  });

  async function expectOldBack(s: Scene) {
    expect(version(s.installed)).toBe("old");
    expect(beside(s)).toEqual(["Orthodox Prayer Toolkit.app"]);
    expect(readFileSync(s.failed, "utf8")).not.toBe("");
    // `open` returns before the app is in the process list (the stand-in starts it in the background).
    await vi.waitFor(() => expect(running(s.installed)).toBe(true), { timeout: 4000, interval: 50 });
    killApps();
  }

  it("keeps the old app when the new one cannot be copied", async () => {
    const s = scene("no-copy");
    rmSync(s.fresh, { recursive: true });
    expect(run(s).status).not.toBe(0);
    await expectOldBack(s);
  });

  it("restores the old app when the new one cannot be moved into place", async () => {
    const s = scene("no-move");
    const shim = join(s.dir, "shim");
    mkdirSync(shim);
    // The second move is the new app's; the first set the old one aside.
    writeFileSync(join(shim, "mv"), `#!/bin/sh\necho x >> "${shim}/count"\n[ "$(wc -l < "${shim}/count")" -eq 2 ] && exit 1\nexec /bin/mv "$@"\n`, { mode: 0o755 });
    expect(run(s, { path: shim }).status).not.toBe(0);
    await expectOldBack(s);
  });

  it("restores the old app when the new one quits at once", async () => {
    const s = scene("quits", "dies");
    expect(run(s).status).not.toBe(0);
    await expectOldBack(s);
  });

  it("restores the old app when the new one cannot be opened", async () => {
    const s = scene("no-open");
    const open = join(s.dir, "open.sh");
    // Fails for the new app only.
    writeFileSync(open, `#!/bin/sh\n[ "$(cat "$1/Contents/version")" = new ] && exit 1\nexec "${join(work, "open.sh")}" "$1"\n`, { mode: 0o755 });
    expect(run(s, { open }).status).not.toBe(0);
    await expectOldBack(s);
  });

  it("changes nothing while the old app is still running", () => {
    const s = scene("running");
    expect(run(s, { pid: process.pid }).status).not.toBe(0);
    expect(version(s.installed)).toBe("old");
    expect(beside(s)).toEqual(["Orthodox Prayer Toolkit.app"]);
  });
});

describe("moving to the native app on Windows and Linux", () => {
  const dir = mkdtempSync(join(tmpdir(), "native-move-other-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("runs the installer silently into a folder of its own", async () => {
    const into = join(dir, "Native");
    const calls: string[][] = [];
    const run = async (file: string, args: string[]) => {
      calls.push([file, ...args]);
      mkdirSync(into, { recursive: true });
      writeFileSync(join(into, "Orthodox Prayer Toolkit.exe"), "");
      return 0;
    };
    await expect(installWindows("setup.exe", into, run)).resolves.toBe(join(into, "Orthodox Prayer Toolkit.exe"));
    expect(calls).toEqual([["setup.exe", "/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/DIR=${into}`]]);
    await expect(installWindows("setup.exe", into, async () => 1)).rejects.toThrow(/installer stopped/);
    await expect(installWindows("setup.exe", join(dir, "empty"), async () => 0)).rejects.toThrow(/did not install/);
  });

  function linuxScene(name: string) {
    const root = join(dir, name);
    const app = join(root, "staging/Orthodox Prayer Toolkit");
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, "prayer"), "new");
    writeFileSync(join(app, "app.id.desktop"), "[Desktop Entry]\nExec=prayer %F\nIcon=app.id\n");
    return { staging: join(root, "staging"), target: join(root, "opt/app"), applications: join(root, "applications"), id: "app.id" };
  }

  it("unpacks to a folder of its own and adds the menu entry", () => {
    const s = linuxScene("ok");
    const program = installLinux({ ...s, missingLibraries: () => [] });
    expect(readFileSync(program, "utf8")).toBe("new");
    const entry = readFileSync(join(s.applications, "app.id.desktop"), "utf8");
    expect(entry).toContain(`Exec="${program}" %F`);
    expect(entry).toContain(`Icon=${join(s.target, "app.id.png")}`);
  });

  it("changes nothing when this system cannot run it", () => {
    const s = linuxScene("missing");
    expect(() => installLinux({ ...s, missingLibraries: () => ["libgtk-4.so.1"] })).toThrow(/libgtk-4/);
    expect(existsSync(s.target)).toBe(false);
    expect(existsSync(s.applications)).toBe(false);
  });
});
