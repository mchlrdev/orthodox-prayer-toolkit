import { describe, expect, open, test } from "nsh/test";
import { mkdir, readdir, readFile, writeFile } from "fs/promises";
import { EXAMPLES, fill, onDisk, openExamples, openPrayer, prayerOnDisk, scratchDir } from "./helpers";

const ID = "ostergebete";
const SMALL = "tropar-prokopios";

async function outFolder(): Promise<string> {
  const out = scratchDir("out");
  await mkdir(out, { recursive: true });
  return out;
}

describe("files", () => {
  test("Save a copy from the row menu writes the draft when there is one", async () => {
    const out = await outFolder();
    const { app, dir } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.saveFile": ({ fileName }: { fileName: string }) => `${out}/${fileName}` } },
    });
    await openPrayer(app, SMALL);
    const count = (await prayerOnDisk(dir, SMALL)).structure.length;
    await app.press("id:add-block");
    await app.rightClick(`id:prayer:${SMALL}`);
    await app.press("text:Save a copy…");
    await app.waitFor("Copy saved");
    const written = JSON.parse(await readFile(`${out}/${SMALL}.json`, "utf8"));
    expect(written.structure).toHaveLength(count + 1);
    expect((await prayerOnDisk(dir, SMALL)).structure).toHaveLength(count);
  });

  test("Export reads the draft; its choices are remembered per Prayer", async () => {
    const out = await outFolder();
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.saveFile": ({ fileName }: { fileName: string }) => `${out}/${fileName}` } },
    });
    await openPrayer(app, SMALL);
    await app.press("role:button[Export]");
    await app.press("id:export-format");
    await app.press("text:Web page (HTML)");
    await app.press("text:Include blocks without translation");
    await app.press("id:run-export");
    await app.waitFor("Exported");
    await app.press("role:button[Export]");
    // This Prayer's last format and options come back (ExportModal.tsx today).
    expect(app.shows("Web page (HTML)")).toBe(true);
    await app.press("id:export-advanced");
    expect(app.shows("HTML tag per kind")).toBe(true);
    expect(await readdir(out)).toContain(`${SMALL}.de.standard.html`);
  });
});

describe("after a restart", () => {
  test("sidebar state and columns come back", async () => {
    const first = await openExamples(open);
    await openPrayer(first.app, ID);
    await first.app.press("role:button[Expand content sidebar]");
    await first.app.press("id:add-column");
    await first.app.press("text:en / standard");
    await first.app.wait(300);
    const storage = first.app.storage() as Record<string, string>;
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 840,
      storage,
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => first.dir } },
    });
    await app.waitFor("role:button[Open library…]");
    await app.press("role:button[Open library…]");
    await openPrayer(app, ID);
    expect(app.shows("role:button[Collapse content sidebar]")).toBe(true);
    expect(app.shows("id:chip:en::standard")).toBe(true);
  });
});

describe("shortcuts and overlay", () => {
  test("Cmd+O opens a Library, Cmd+N a new Prayer, Cmd+, the settings", async () => {
    const { app } = await openExamples(open);
    await app.keyboard.press("mod+n");
    await app.waitFor("id:create-prayer");
    await app.press("role:button[Close]");
    await app.keyboard.press("mod+,");
    await app.waitFor("App settings");
    await app.press("role:button[Close]");
    await app.keyboard.press("mod+o");
    await app.wait(200);
    expect(app.shows("Select a prayer.")).toBe(true);
  });

  test("narrow window: pinned without a Prayer, choosing one folds the list away", async () => {
    const { app } = await openExamples(open);
    await app.setViewport(900, 700);
    await app.wait(100);
    expect(app.shows("id:filter")).toBe(true);
    await openPrayer(app, ID);
    expect(app.shows("id:filter")).toBe(false);
    await app.press("role:button[Expand content sidebar]");
    expect(app.shows("Content")).toBe(true);
    await app.press("text:Hypakoi im 4. Ton:");
    await app.wait(200);
    expect(app.shows("Content")).toBe(false);
  });
});

describe("settings details", () => {
  test("the last language cannot be removed", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, SMALL);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    expect(app.count("text:Remove")).toBe(0);
  });

  test("find opens with the replace field and Close shuts it", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.keyboard.press("mod+alt+f");
    expect(app.shows("id:replace-input")).toBe(true);
    await fill(app, "id:find-input", "zzzz");
    await app.wait(300);
    expect(app.shows("0 / 0")).toBe(true);
    await app.press("role:button[Close find]");
    expect(app.shows("id:find-input")).toBe(false);
  });
});
