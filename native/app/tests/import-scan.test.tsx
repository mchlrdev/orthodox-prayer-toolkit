/**
 * A scan, end to end: the picture is dropped, the German language pack is
 * downloaded when it is not there yet (1.3 MB, needs the network) and checked,
 * the text is recognised and saved. Run it with `sh tests/scan.sh`.
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { readFile } from "fs/promises";
import { APP, copyLibrary, fill, frames, openExamples } from "./helpers";

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT === "scan" ? test : test.skip;
const SCAN = `${APP}/../../packages/app/tests/fixtures/scans/troparion-tilted.jpg`;
const open2 = async (app: App) => {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
  await app.dropFiles("id:import-drop", [`file://${encodeURI(SCAN)}`]);
  await app.waitFor("id:scan-panel", { timeout: 20_000 });
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 90_000 });
  await app.wait(1000);
};
/** The same scan again, as a second language. */
const addScan = async (app: App) => {
  await app.press("id:add-language");
  await app.waitFor("Add translation");
  await app.dropFiles("id:import-drop", [`file://${encodeURI(SCAN)}`]);
  await app.waitFor("id:scan-panel", { timeout: 20_000 });
  // English is offered first, and its own pack reads the page.
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 90_000 });
  await app.wait(1000);
};
/** The words still marked, as the bar counts them. */
const unclear = (app: App) => Number(/(\d+) unclear/.exec(app.texts("id:unclear-words").join(" "))?.[1] ?? 0);

describe("scans", () => {
  run(
    "the unclear words of a scan in two languages are gone through one by one",
    async () => {
      const { app } = await openExamples(open);
      await open2(app);
      const all = unclear(app);
      expect(all).toBeGreaterThan(1);
      // The count goes to the word; ✓ beside it says it is right and goes on to the next.
      await app.press("id:unclear-words");
      await app.waitFor("id:confirm-word");
      await app.press("id:confirm-word");
      await app.wait(500);
      expect(unclear(app)).toBe(all - 1);
      expect(app.shows("id:confirm-word")).toBe(true);
      // A second language: its words were not checked, and what was stays so.
      const german = unclear(app);
      await addScan(app);
      const both = unclear(app);
      expect(both).toBeGreaterThan(german);
      // Press after press: the language shown to its end, then the other in its own column.
      const order: string[] = [];
      for (let i = 0; i < both; i++) {
        await app.press("id:unclear-words");
        await app.wait(200);
        order.push(app.texts("id:shown-language").join(""));
        expect(app.shows("id:confirm-word")).toBe(true);
      }
      expect([...new Set(order)].sort()).toEqual(["English", "German"]);
      expect(order.filter((language, i) => i > 0 && language !== order[i - 1]).length).toBe(1);
      // A whole paragraph read against the scan: the words of the language shown.
      const before = unclear(app);
      await app.press("id:confirm-words >> nth=0");
      await app.wait(500);
      expect(unclear(app)).toBeLessThan(before);
    },
    180_000,
  );

  // Zoomed places are only real on macOS: `sh tests/scan.sh --target macos --headless`.
  run(
    "zoomed in, the picture goes to each unclear word of the second language and marks it",
    async () => {
      // No stand-ins for the dialogs: macOS has none.
      const dir = await copyLibrary();
      const app = await open("../App.tsx", {
        width: 1280,
        height: 840,
        platform: "macos",
        storage: {
          "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
          "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
          "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
        },
      });
      await app.waitFor(`text:${dir.split("/").at(-1)}`, { timeout: 15_000 });
      await app.press(`text:${dir.split("/").at(-1)}`);
      await app.waitFor("text:Select a prayer.", { timeout: 15_000 });
      await open2(app);
      await addScan(app);
      for (let i = 0; i < 3; i++) await app.press("role:button[Zoom in]");
      await app.wait(1000);
      const places = new Set<string>();
      for (let i = 0; i < 5; i++) {
        await app.press("id:unclear-words");
        await app.wait(700);
        const word = app.layout("id:pdf-word")!;
        const pane = app.layout("id:pdf-pane")!;
        expect(word.x).toBeGreaterThan(pane.x);
        expect(word.x + word.width).toBeLessThan(pane.x + pane.width);
        expect(word.y).toBeGreaterThan(pane.y);
        expect(word.y + word.height).toBeLessThan(pane.y + pane.height);
        places.add(`${Math.round(word.width)}x${Math.round(word.height)} ${app.texts("id:shown-language").join("")}`);
      }
      expect(places.size).toBeGreaterThan(1);
      // The word stays in hand, and in sight, while the pane's own buttons zoom.
      await app.press("role:button[Zoom out]");
      await app.wait(700);
      await app.press("role:button[Zoom in]");
      await app.wait(700);
      expect(app.shows("id:confirm-word")).toBe(true);
      const held = app.layout("id:pdf-word")!;
      const sight = app.layout("id:pdf-pane")!;
      expect(held.x).toBeGreaterThan(sight.x);
      expect(held.x + held.width).toBeLessThan(sight.x + sight.width);
      // Zoomed, the pane takes the window's height, down to the status bar.
      const pane = app.layout("id:pdf-pane")!;
      expect(pane.y + pane.height).toBeGreaterThan(840 - 70);
    },
    180_000,
  );

  run(
    "a photographed page becomes a draft with its picture, and a Prayer",
    async () => {
      const { app, dir } = await openExamples(open);
      await app.press("role:button[Library menu]");
      await app.press("text:Import…");
      await app.waitFor("id:import-text");
      await app.dropFiles("id:import-drop", [`file://${encodeURI(SCAN)}`]);
      await app.waitFor("id:scan-panel", { timeout: 20_000 });
      await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
      await app.press("id:import-submit");
      await app.waitFor("id:import-workspace", { timeout: 90_000 });
      await app.wait(1000);
      // The picture with a box for each paragraph, and the words in doubt counted.
      const boxes = frames(app).filter((f) => f.id.startsWith("pdf-segment:"));
      expect(boxes.length).toBeGreaterThan(4);
      expect(app.texts("id:import-workspace").join(" ")).toContain("unclear word");
      await app.press("id:save-to-library");
      await app.waitFor("id:save-title");
      await fill(app, "id:save-title", "Scan Probe");
      await app.press("id:save-details");
      await fill(app, "id:save-source", "Made up for a test");
      await fill(app, "id:save-license", "CC0");
      await app.press("id:import-save");
      await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
      expect(await readFile(`${dir}/scan-probe.json`, "utf8")).toContain("Christus ist erstanden");
    },
    180_000,
  );
});
