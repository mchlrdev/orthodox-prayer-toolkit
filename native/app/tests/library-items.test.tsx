/** The Library's small things: a File name that is taken, a refused Kind rename, the filter, a crash. */
import { describe, expect, open, test } from "nsh/test";
import { EXAMPLES, cells, copyLibrary, fill, openExamples, openPrayer, prayerOnDisk } from "./helpers";
import { readFile } from "fs/promises";

const ID = "ostergebete";
const OTHER = "tropar-prokopios";

describe("Prayer settings", () => {
  test("a File name another Prayer has is said at the field", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await fill(app, "label:File name", OTHER);
    await app.waitFor(`“${OTHER}” is already in the Library.`);
    // Its own name is not taken.
    await fill(app, "label:File name", ID);
    await app.waitUntil(() => !app.shows(`“${ID}” is already in the Library.`));
  });

  test("a refused Kind rename keeps the dialog open with the Kind's name", async () => {
    const small = JSON.parse(await readFile(`${EXAMPLES}/${OTHER}.json`, "utf8"));
    for (const block of small.structure) block.kind = "refrain";
    const own = JSON.stringify({ ...small, id: "eigene-art", formatVersion: 3, kinds: [{ id: "refrain" }] });
    const { app } = await openExamples(open, {}, { "eigene-art.json": own, "cut.json": "{" });
    await openPrayer(app, "eigene-art");
    await app.hover(`id:${cells(app)[0]!.id}`);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind refrain]");
    await fill(app, "id:kind-name", "chant");
    await app.press("role:button[Done]");
    await app.waitFor("Cannot rename kind");
    expect(app.value("id:kind-name")).toBe("refrain");
  });
});

describe("another Library", () => {
  test("starts without the filter's text", async () => {
    const small = JSON.parse(await readFile(`${EXAMPLES}/${OTHER}.json`, "utf8"));
    const other = await copyLibrary({ "only-here.json": JSON.stringify({ ...small, id: "only-here" }) });
    const dir = await copyLibrary();
    let folder = dir;
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 840,
      storage: { "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }) },
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => folder } },
    });
    await app.press("role:button[Open library…]");
    await app.waitFor("text:Select a prayer.");
    await fill(app, "id:filter", "oster");
    folder = other;
    await app.keyboard.press("mod+o");
    await app.waitUntil(() => app.value("id:filter") === "");
    await app.waitFor("id:prayer:only-here");
  });
});

describe("after the screen crashed", () => {
  const crashedWithWork = async () => {
    const opened = await openExamples((_entry, options) => open("./crashed-entry.tsx", options));
    await openPrayer(opened.app, ID);
    await opened.app.keyboard.press("mod+shift+7");
    await opened.app.waitFor("text:Unsaved");
    await opened.app.keyboard.press("mod+shift+8");
    await opened.app.waitFor("id:crash");
    return opened;
  };

  test("quitting still asks about unsaved work", async () => {
    const { app, dir } = await crashedWithWork();
    await app.quitRequest();
    await app.waitFor("id:save-all");
    expect(app.quit()).toBe(false);
    await app.press("id:save-all");
    await app.waitUntil(() => app.quit());
    expect((await prayerOnDisk(dir, ID)).description).toBe("before the crash");
  });
});
