import { describe, expect, open, test } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { APP, copyLibrary } from "./helpers";

describe("first start beside the old app", () => {
  test("its recent and trusted Libraries are here, and what to set up again is said", async () => {
    const dir = await copyLibrary();
    const old = `${APP}/target/takeover-old`;
    await mkdir(old, { recursive: true });
    const settings = {
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.agent-access": "on",
    };
    await writeFile(`${old}/settings-export.json`, JSON.stringify({ format: 1, settings, trustedLibraries: [dir] }));
    const app = await open("./takeover-entry.tsx", { platform: "macos", width: 1280, height: 840 });
    await app.waitFor("text:Settings taken over");
    await app.waitFor("text:Your recent Libraries came over from the old app. Turn agent access on again in App settings.");
    await app.press("role:button[Got it]");
    // Trusted: it opens without a folder dialog.
    await app.press("text:examples");
    await app.waitFor("text:Select a prayer.");
    expect(await readFile(`${old}/settings-export.json`, "utf8")).toContain("trustedLibraries");
  });
});
