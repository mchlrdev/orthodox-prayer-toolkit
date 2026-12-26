import { describe, expect, open, test } from "nsh/test";
import { readFile, unlink } from "fs/promises";
import { canLeave, type LeaveState } from "../src/updates/leave";
import { installBridge } from "../src/updates/bridge";
import {
  CHECK_EVERY_MS,
  createUpdater,
  FIRST_CHECK_MS,
  plainUpdateError,
  scheduleChecks,
  type CheckSource,
  type UpdaterPorts,
} from "../src/updates/machine";
import { noticeFor, noticeProgress, progressOf, statusText } from "../src/updates/texts";
import { APP, copyLibrary, openPrayer, prayerOnDisk } from "./helpers";

type Fake = UpdaterPorts & { log: string[]; marker: string | null };

function fake(over: Partial<UpdaterPorts> = {}): Fake {
  const ports: Fake = {
    log: [],
    marker: null,
    version: "0.4.9",
    packaged: true,
    check: async () => (ports.log.push("check"), { version: "0.4.10", canInstall: true }),
    download: async (progress) => {
      ports.log.push("download");
      progress(1, 4);
      progress(4, 4);
    },
    stage: async () => void ports.log.push("stage"),
    restart: async () => void ports.log.push("restart"),
    canLeave: async () => true,
    expected: () => ports.marker,
    expect: (version) => void (ports.marker = version),
    ...over,
  };
  return ports;
}

const throwing = (message: string) => async (): Promise<never> => {
  throw new Error(message);
};

describe("state machine", () => {
  test("a development run never checks; the menu says so", async () => {
    const ports = fake({ packaged: false });
    const u = createUpdater(ports);
    await u.check("quiet");
    expect(u.snapshot().prompt).toBe(null);
    await u.check("menu");
    expect(ports.log).toEqual([]);
    expect(noticeFor(u.snapshot(), "0.4.9")!.message).toBe("Update checks run only in packaged builds.");
    expect(statusText(u.snapshot().state, "0.4.9")).toBe("Update checks run only in the installed app.");
  });

  test("up to date: a quiet check says nothing, the menu does", async () => {
    const u = createUpdater(fake({ check: async () => null }));
    await u.check("quiet");
    expect(u.snapshot().prompt).toBe(null);
    await u.check("menu");
    expect(noticeFor(u.snapshot(), "0.4.9")!.message).toBe("You're up to date.");
    expect(statusText(u.snapshot().state, "0.4.9")).toBe("You're up to date.");
  });

  test("offline at a quiet check is no error; a check asked for shows it", async () => {
    const u = createUpdater(fake({ check: throwing("error sending request for url") }));
    await u.check("quiet");
    expect(u.snapshot()).toMatchObject({ state: { status: "idle" }, prompt: null });
    await u.check("settings");
    expect(u.snapshot().prompt).toBe(null);
    expect(statusText(u.snapshot().state, "0.4.9")).toBe(
      "Could not reach the update server. Check your internet connection.",
    );
    await u.check("menu");
    expect(noticeFor(u.snapshot(), "0.4.9")!.title).toBe("Update check failed");
  });

  test("found: downloads with progress, stages, then offers a restart", async () => {
    const seen: string[] = [];
    const u = createUpdater(fake(), ({ state }) => {
      seen.push(state.status === "downloading" ? `downloading ${progressOf(state)!.label}` : state.status);
    });
    await u.check("quiet");
    expect(seen).toContain("downloading 25 % of 0.0 MB");
    expect(seen.at(-1)).toBe("ready");
    const notice = noticeFor(u.snapshot(), "0.4.9")!;
    expect(notice.message).toBe("Version 0.4.10 has been downloaded.");
    expect(notice.buttons.map((b) => b.label)).toEqual(["Later", "Restart now"]);
  });

  test("Later keeps the notice away until the menu asks again", async () => {
    const ports = fake();
    const u = createUpdater(ports);
    await u.check("quiet");
    u.dismiss();
    await u.check("quiet");
    await u.check("settings");
    expect(u.snapshot().prompt).toBe(null);
    await u.check("menu");
    expect(u.snapshot().prompt).toBe("ready");
    // Staged once: no second check or download.
    expect(ports.log).toEqual(["check", "download", "stage"]);
  });

  test("a check asked for while the quiet one runs joins it", async () => {
    let answer: (value: null) => void = () => {};
    let checks = 0;
    const u = createUpdater(fake({ check: () => (checks++, new Promise<null>((resolve) => (answer = resolve))) }));
    const quiet = u.check("quiet");
    const menu = u.check("menu");
    answer(null);
    await Promise.all([quiet, menu]);
    expect(checks).toBe(1);
    expect(u.snapshot().prompt).toBe("result");
  });

  test("an app that cannot be replaced offers the download page, once by itself", async () => {
    const u = createUpdater(fake({ check: async () => ({ version: "0.4.10", canInstall: false }) }));
    await u.check("quiet");
    const notice = noticeFor(u.snapshot(), "0.4.9")!;
    expect(notice.buttons.map((b) => b.action)).toEqual(["later", "download-page"]);
    u.dismiss();
    await u.check("quiet");
    expect(u.snapshot().prompt).toBe(null);
    await u.check("menu");
    expect(u.snapshot().prompt).toBe("result");
  });

  test("a damaged download is reported, and a retry goes through", async () => {
    let broken = true;
    const u = createUpdater(
      fake({
        stage: async () => {
          if (broken) throw new Error("the archive's SHA-256 does not match");
        },
      }),
    );
    await u.check("quiet");
    expect(u.snapshot()).toMatchObject({ state: { status: "error", during: "download" }, prompt: null });
    expect(statusText(u.snapshot().state, "0.4.9")).toBe("The downloaded file is damaged. Try again later.");
    broken = false;
    await u.check("menu");
    expect(u.snapshot().state.status).toBe("ready");
  });

  test("restart waits for the leave question and remembers the version", async () => {
    let answer = false;
    const ports = fake({ canLeave: async () => answer });
    const u = createUpdater(ports);
    await u.check("quiet");
    await u.restart();
    expect(ports.log).not.toContain("restart");
    expect(ports.marker).toBe(null);
    answer = true;
    await u.restart();
    expect(ports.log.at(-1)).toBe("restart");
    expect(ports.marker).toBe("0.4.10");
  });

  test("a restart that did not bring the version is reported at the next start", () => {
    const stuck = fake({ version: "0.4.9" });
    stuck.marker = "0.4.10";
    const u = createUpdater(stuck);
    u.started();
    expect(noticeFor(u.snapshot(), "0.4.9")!.title).toBe("Update install failed");
    expect(stuck.marker).toBe(null);
    const done = fake({ version: "0.4.10" });
    done.marker = "0.4.10";
    const fine = createUpdater(done);
    fine.started();
    expect(fine.snapshot().failed).toBe(null);
  });

  test("a failed install shows no bar of the download that runs behind it", () => {
    const downloading = { status: "downloading", latest: "0.4.10", received: 1, total: 4 } as const;
    expect(noticeProgress({ state: downloading, prompt: null, asked: false, failed: "0.4.10" })).toBe(null);
    expect(noticeProgress({ state: downloading, prompt: "result", asked: true, failed: null })!.fraction).toBe(0.25);
  });

  test("checks quietly a few seconds after the start, then every few hours", () => {
    const sources: CheckSource[] = [];
    const delays: number[] = [];
    const run = (f: () => void, ms: number) => (delays.push(ms), f());
    scheduleChecks({ check: async (source) => void sources.push(source) }, { setTimeout: run, setInterval: run });
    expect(delays).toEqual([FIRST_CHECK_MS, CHECK_EVERY_MS]);
    expect(sources).toEqual(["quiet", "quiet"]);
  });

  test("plain messages", () => {
    expect(plainUpdateError(new Error("the manifest's signature does not verify"))).toContain("not signed");
    expect(plainUpdateError(new Error("HTTP status 404"))).toContain("missing");
    // nsh's own words for a file that is not the one the manifest describes.
    for (const message of ["7000000 bytes, the manifest says 14499844", "SHA-256 ab, the manifest says cd", "more than the 5 bytes the manifest says"]) {
      expect(plainUpdateError(new Error(`update download: ${message}`))).toContain("damaged");
    }
  });
});

describe("leave guard", () => {
  const session = (over: Partial<LeaveState>): LeaveState => ({
    busy: () => false,
    asking: () => true,
    unsaved: () => false,
    ...over,
  });

  test("waits for a running save before it asks", async () => {
    let saving = true;
    let asked = false;
    const off = installBridge.onRequested(() => {
      asked = true;
      installBridge.confirm();
    });
    const done = canLeave(session({ busy: () => saving }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(asked).toBe(false);
    saving = false;
    expect(await done).toBe(true);
    off();
  });

  test("a cancelled question keeps the app open", async () => {
    let open_ = true;
    const off = installBridge.onRequested(() => setTimeout(() => (open_ = false), 150));
    expect(await canLeave(session({ asking: () => open_ }))).toBe(false);
    off();
  });

  test("edits made while asking are asked about again", async () => {
    let asked = 0;
    let dirty = true;
    const off = installBridge.onRequested(() => {
      asked++;
      // The first answer leaves something unsaved behind (an agent wrote).
      if (asked === 2) dirty = false;
      installBridge.confirm();
    });
    expect(await canLeave(session({ unsaved: () => dirty }))).toBe(true);
    expect(asked).toBe(2);
    off();
  });
});

describe("in the app", () => {
  const marker = `${APP}/target/update-restarted`;
  const restarted = () => readFile(marker, "utf8").catch(() => null);

  test("unsaved changes are asked about before the restart", async () => {
    await unlink(marker).catch(() => {});
    const dir = await copyLibrary();
    const app = await open("./updates-entry.tsx", {
      platform: "macos",
      width: 1280,
      height: 840,
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => dir } },
    });
    await app.press("role:button[Open library…]");
    await app.waitFor("text:Select a prayer.");
    await openPrayer(app, "tropar-prokopios");
    const count = (await prayerOnDisk(dir, "tropar-prokopios")).structure.length;
    await app.press("id:add-block");

    await app.keyboard.press("mod+,");
    await app.press("role:button[About]");
    await app.waitFor("text:Version 9.9.9 is ready to install.");
    // Nothing is left to check for.
    expect(app.shows("role:button[Check for updates]")).toBe(false);
    // Not over the settings dialog: the notice waits until it is closed.
    await app.wait(300);
    expect(app.shows("id:update-notice")).toBe(false);
    await app.press("role:button[Close]");
    await app.waitFor("id:update-notice");
    expect(app.shows("text:Version 9.9.9 has been downloaded.")).toBe(true);
    await app.press("id:update-restart");
    await app.waitFor("text:The update installs and restarts the app afterwards.");
    await app.press("role:button[Cancel]");
    await app.wait(300);
    expect(await restarted()).toBe(null);
    // The question took the place of App settings.
    await app.keyboard.press("mod+,");
    await app.press("role:button[About]");
    expect(app.shows("text:Version 9.9.9 is ready to install.")).toBe(true);

    // One name for it, on the notice and here.
    expect(app.texts("id:about-restart")).toEqual(["Restart now"]);
    await app.press("id:about-restart");
    await app.press("id:save-all");
    for (let i = 0; i < 50 && (await restarted()) === null; i++) await app.wait(100);
    expect(await restarted()).toBe("restarted");
    expect((await prayerOnDisk(dir, "tropar-prokopios")).structure).toHaveLength(count + 1);
    await unlink(marker);
  });
});
