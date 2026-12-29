// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNativeMove, type MoveDeps } from "../electron/nativeMove/move";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pub = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64");
const archive = Buffer.from("the new app");
const asset = { url: "https://h/app.bin", sha256: createHash("sha256").update(archive).digest("hex"), size: archive.length };

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "native-flow-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Scene = { asked: string[]; did: string[] };

function scene(more: Partial<MoveDeps> = {}, choose: (message: string, buttons: string[]) => string = (_m, b) => (b.includes("OK") ? "OK" : b[0]!), body: Buffer = archive) {
  const seen: Scene = { asked: [], did: [] };
  const manifest = Buffer.from(
    JSON.stringify({
      id: "app.id",
      version: "0.5.0",
      platforms: { "windows-x86_64-setup": asset, "macos-aarch64": asset },
    }),
  );
  const signature = sign(null, Buffer.concat([Buffer.from("nsh-updater-manifest\0"), manifest]), privateKey).toString("base64");
  const bundle = join(dir, "Applications/Orthodox Prayer Toolkit.app");
  mkdirSync(bundle, { recursive: true });
  const deps: MoveDeps = {
    platform: "win32",
    arch: "x64",
    systemVersion: "10.0",
    source: { url: "https://feed/latest.json", publicKey: pub, id: "app.id" },
    page: "https://page",
    dataDir: join(dir, "move"),
    appBundle: bundle,
    home: dir,
    localAppData: join(dir, "local"),
    pid: 42,
    fetch: (async (url: string) => {
      if (url.endsWith("latest.json")) return new Response(manifest);
      if (url.endsWith(".sig")) return new Response(signature);
      seen.did.push("download");
      return new Response(body);
    }) as typeof fetch,
    ask: async ({ message, buttons }) => {
      seen.asked.push(message);
      return buttons.indexOf(choose(message, buttons));
    },
    progress: () => ({ update: () => {}, close: () => {}, signal: new AbortController().signal }),
    openPage: async () => void seen.did.push("page"),
    exportSettings: async () => void seen.did.push("export"),
    whenSaved: (run) => {
      seen.did.push("unsaved?");
      run();
    },
    quit: () => void seen.did.push("quit"),
    start: (file, args) => void seen.did.push(`start ${[file, ...args].join(" ")}`),
    run: async (_file, args) => {
      seen.did.push("installer");
      const into = args.find((a) => a.startsWith("/DIR="))!.slice(5);
      mkdirSync(into, { recursive: true });
      writeFileSync(join(into, "Orthodox Prayer Toolkit.exe"), "");
      return 0;
    },
    unpack: async (_archive, into) => {
      const app = join(into, "Orthodox Prayer Toolkit.app/Contents");
      mkdirSync(app, { recursive: true });
      writeFileSync(join(app, "Info.plist"), "<string>app.id</string>");
    },
    verifyBundle: async () => {},
    missingLibraries: () => [],
    ...more,
  };
  return { move: createNativeMove(deps), seen, deps };
}
const mac = { platform: "darwin", arch: "arm64", systemVersion: "14.5" };

describe("the old app offering the new one", () => {
  it("installs on Windows beside the old app, asking about unsaved work before it quits", async () => {
    const { move, seen } = scene();
    await move.start();
    expect(seen.asked).toEqual(["A completely new app"]);
    expect(seen.did.join(" | ")).toMatch(
      /^download \| installer \| export \| unsaved\? \| start .*Orthodox Prayer Toolkit Native[/\\]Orthodox Prayer Toolkit\.exe \| quit$/,
    );
  });

  it("does nothing for Later, and opens the page when asked", async () => {
    const later = scene({}, () => "Later");
    await later.move.start();
    expect(later.seen.did).toEqual([]);
    const page = scene({}, () => "Download page");
    await page.move.start();
    expect(page.seen.did).toEqual(["page"]);
  });

  it("stays quiet where there is no new app for this computer, or no network", async () => {
    for (const more of [
      { platform: "linux" },
      { fetch: (async () => { throw new Error("offline"); }) as typeof fetch },
    ]) {
      const { move, seen } = scene(more);
      await move.start();
      expect(seen).toEqual({ asked: [], did: [] });
      await move.fromMenu();
      expect(seen.asked).toHaveLength(1);
    }
  });

  it("says once that an older macOS stays on this app", async () => {
    const { move, seen } = scene({ ...mac, systemVersion: "13.6" });
    await move.start();
    await move.start();
    expect(seen.asked).toEqual(["The new app needs macOS 14 or later"]);
    expect(seen.did).toEqual([]);
  });

  it("changes nothing when the download is damaged", async () => {
    const { move, seen } = scene({}, undefined, Buffer.from("the bad app"));
    await move.start();
    expect(seen.asked.at(-1)).toBe("The new app was not installed");
    expect(seen.did).toEqual(["download"]);
  });

  it("swaps the app on macOS only after the unsaved question", async () => {
    const { move, seen, deps } = scene(mac);
    await move.start();
    expect(seen.did.slice(0, 3)).toEqual(["download", "export", "unsaved?"]);
    expect(seen.did[3]).toMatch(new RegExp(`^start /bin/bash .* 42 .*unpacked/Orthodox Prayer Toolkit.app ${deps.appBundle} `));
    expect(seen.did[4]).toBe("quit");

    const cancelled = scene({ ...mac, whenSaved: () => {} });
    await cancelled.move.start();
    expect(cancelled.seen.did).toEqual(["download", "export"]);
  });

  it("does not download when the app cannot be replaced, or the archive is another app", async () => {
    const translocated = scene({ ...mac, appBundle: "/private/var/AppTranslocation/x/A.app" });
    await translocated.move.start();
    expect(translocated.seen.did).toEqual([]);
    expect(translocated.seen.asked.at(-1)).toBe("The new app was not installed");

    const other = scene({
      ...mac,
      unpack: async (_a, into) => {
        mkdirSync(join(into, "X.app/Contents"), { recursive: true });
        writeFileSync(join(into, "X.app/Contents/Info.plist"), "<string>other</string>");
      },
    });
    await other.move.start();
    expect(other.seen.did).toEqual(["download"]);
  });

  it("tells about a swap that was undone, and offers again", async () => {
    const { move, seen, deps } = scene(mac, (_m, b) => (b.includes("Later") ? "Later" : b[0]!));
    mkdirSync(deps.dataDir, { recursive: true });
    writeFileSync(join(deps.dataDir, "failed.txt"), "The new app did not start.\n");
    await move.start();
    expect(seen.asked).toEqual(["The new app was not installed", "A completely new app"]);
    expect(existsSync(join(deps.dataDir, "failed.txt"))).toBe(false);
  });

  it("opens an app already installed beside this one", async () => {
    const { move, seen } = scene();
    await move.start();
    seen.did.length = 0;
    await move.start();
    expect(seen.asked.at(-1)).toBe("The new app is installed");
    expect(seen.did.join(" ")).toMatch(/^export unsaved\? start .*\.exe quit$/);
  });
});
