import { describe, expect, open, test } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { APP, copyLibrary } from "./helpers";

describe("first start beside the old app", () => {
  test("its Libraries are the recent ones and open without a folder dialog", async () => {
    const dir = await copyLibrary();
    const old = `${APP}/target/takeover-old`;
    await mkdir(old, { recursive: true });
    await writeFile(`${old}/trusted-libraries.json`, JSON.stringify([dir]));
    const app = await open("./takeover-entry.tsx", { platform: "macos", width: 1280, height: 840 });
    await app.waitFor("text:Libraries taken over");
    await app.press("role:button[Got it]");
    await app.press("text:examples");
    await app.waitFor("text:Select a prayer.");
    // Only read, never changed.
    expect(await readFile(`${old}/trusted-libraries.json`, "utf8")).toBe(JSON.stringify([dir]));
  });
});
