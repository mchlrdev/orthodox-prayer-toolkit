/**
 * Type into the text surface and save. Needs the platform's own input:
 *   PRAYER_TOOLKIT_LIBRARY=<copy of examples> nsh test tests/basic.test.tsx --target macos --headless
 * Skipped without the variable (and so in a headless run).
 */
import { expect, open, test } from "nsh/test";
import { readFile } from "fs/promises";
import { cells, openPrayer, pressCell } from "./helpers";

const ID = "tropar-prokopios";
const dir = process.env.PRAYER_TOOLKIT_LIBRARY;
const SEEN = { "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }) };

(dir ? test : test.skip)("edit a cell, save", async () => {
  const app = await open("../App.tsx", { width: 1280, height: 840, storage: SEEN });
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await openPrayer(app, ID);
  await app.wait(500);
  const before = await readFile(`${dir}/${ID}.json`, "utf8");
  await pressCell(app, cells(app)[0]!.id, 8, 8);
  await app.keyboard.press("mod+right");
  await app.keyboard.press("q");
  await app.wait(300);
  await app.press("id:save");
  await app.wait(600);
  expect(await readFile(`${dir}/${ID}.json`, "utf8")).not.toBe(before);
}, 60000);
