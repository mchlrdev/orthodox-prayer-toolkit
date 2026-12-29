import { describe, expect, open, test } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { APP, EXAMPLES, fill, onDisk, openExamples, openPrayer, prayerOnDisk } from "./helpers";

const ID = "ostergebete";
const SMALL = "tropar-prokopios";
const read = async (id: string) => JSON.parse(await readFile(`${EXAMPLES}/${id}.json`, "utf8"));
const STYLES = ".orthodox-prayer-toolkit/styles.json";

describe("loading", () => {
  test("broken styles are ignored, with a notice", async () => {
    const { app } = await openExamples(open, {}, { [STYLES]: "{ nein" });
    await app.wait(200);
    expect(app.shows("Some library styles are ignored")).toBe(true);
  });

  test("a custom kind of styles.json is listed in the Library's kind styles", async () => {
    const style = { fontSize: "1rem", color: "base", fontWeight: "400", fontStyle: "normal" };
    const { app } = await openExamples(open, {}, { [STYLES]: JSON.stringify({ refrain: style }) });
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await app.press("text:Kind styles");
    expect(app.shows("id:style:refrain")).toBe(true);
  });

  test("a file that fails the schema opens the invalid screen without a toast", async () => {
    const { app } = await openExamples(open, {}, { "falsch.json": JSON.stringify({ id: "falsch" }) });
    await app.press("id:prayer:falsch");
    await app.waitFor("id:invalid-prayer");
    expect(app.shows("Invalid JSON")).toBe(false);
  });

  test("the list title follows the Library's default variant", async () => {
    const manifest = JSON.stringify({ defaultVariant: { lang: "en", variant: "standard" } });
    const { app } = await openExamples(open, {}, { "manifest.json": manifest });
    const english = (await read(ID)).variants.find((v: { lang: string }) => v.lang === "en").title;
    // Titles come in as the files are read.
    await app.waitFor(`text:${english}`);
    expect(app.shows(english)).toBe(true);
  });

  test("corrupt stored preferences are ignored", async () => {
    const storage = {
      "orthodox-prayer-toolkit.recent-libraries": "{{",
      "orthodox-prayer-toolkit.sidebar-prefs": "7",
      "orthodox-prayer-toolkit.appearance-prefs": "[",
    };
    const app = await open("../App.tsx", { platform: "macos", width: 1280, height: 840, storage });
    expect(app.shows("id:welcome")).toBe(true);
  });

  test("a recent Library that is gone: toast, and it keeps its entry", async () => {
    const storage = {
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: `${APP}/target/weg`, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
    };
    const app = await open("../App.tsx", { platform: "macos", width: 1280, height: 840, storage });
    await app.waitFor("role:button[Open library…]");
    await app.press("text:weg");
    await app.waitFor("Could not open library");
    // A stick that is not in: its ✕ removes it, nothing else does.
    expect(app.shows("role:button[Remove weg from recent]")).toBe(true);
  });
});

describe("saving and switching", () => {
  test("an invalid draft is not saved", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, SMALL);
    const before = await onDisk(dir, `${SMALL}.json`);
    await app.press("role:button[Prayer settings]");
    // A file name no file may have: an emptied field would not be written at all.
    await fill(app, "id:field-id", "a/b");
    await app.submit("id:field-id");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Cannot save");
    expect(await onDisk(dir, `${SMALL}.json`)).toBe(before);
  });

  test("opening another Library with a dirty draft asks first", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, SMALL);
    await app.press("id:add-block");
    await app.press("role:button[Library menu]");
    await app.press("text:Open library…");
    expect(app.shows("Unsaved changes")).toBe(true);
    await app.press("text:Cancel");
    expect(app.shows("text:Unsaved")).toBe(true);
  });

  test("a file name that is no prayer file name is not imported", async () => {
    const source = `${APP}/target/x.layout.json`;
    const prayer = await read(SMALL);
    await writeFile(source, JSON.stringify({ ...prayer, id: undefined }));
    const { app, dir } = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFile": () => source } } });
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.press("id:choose-file");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("Cannot import “x.layout.json” as a prayer file.");
    expect(await onDisk(dir, "x.layout.json")).toBeNull();
  });

  test("removing the shown language falls back to another column", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("text:Remove >> nth=0");
    await app.press("role:button[Close]");
    await app.wait(200);
    await app.press("id:save");
    await app.waitFor("Saved");
    const saved = await prayerOnDisk(dir, ID);
    expect(saved.variants).toHaveLength((await read(ID)).variants.length - 1);
    expect(app.shows("role:button[Prayer settings]")).toBe(true);
  });
});

describe("outline, find, export", () => {
  test("no heading: the outline says so", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, SMALL);
    await app.press("role:button[Expand content sidebar]");
    expect(app.shows("No heading")).toBe(true);
  });

  test("F3 steps through the matches, Shift+F3 back", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.keyboard.press("mod+f");
    await fill(app, "id:find-input", "Christus");
    await app.wait(300);
    const total = app.texts().find((t) => /^1 \/ \d+$/.test(t))!.split("/")[1]!.trim();
    await app.keyboard.press("f3");
    expect(app.shows(`2 / ${total}`)).toBe(true);
    await app.keyboard.press("shift+f3");
    expect(app.shows(`1 / ${total}`)).toBe(true);
    await app.submit("id:find-input");
    expect(app.shows(`2 / ${total}`)).toBe(true);
  });

  test("layout: a bad style prefix blocks Export", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Export]");
    await app.press("id:export-advanced");
    await fill(app, "id:export-prefix", "9x");
    expect(app.enabled("id:run-export")).toBe(false);
    await app.press("text:Reset");
    expect(app.enabled("id:run-export")).toBe(true);
  });

  test("HTML: bad wrapper attributes block Export", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Export]");
    await app.press("id:export-format");
    await app.press("text:Web page (HTML)");
    await app.press("id:export-advanced");
    await app.press("text:Wrap in root element");
    await fill(app, "label:Wrapper attributes", 'onclick="x"');
    await app.wait(100);
    expect(app.enabled("id:run-export")).toBe(false);
  });
});
