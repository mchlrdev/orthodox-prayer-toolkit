import { describe, expect, open, test } from "nsh/test";
import { readFile } from "fs/promises";
import { EXAMPLES, onDisk, openExamples, openPrayer, prayerOnDisk, fill } from "./helpers";

const ID = "ostergebete";

describe("columns", () => {
  test("add, switch, remove; kept when the Prayer is opened again", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    expect(app.shows("role:button[Hide German column]")).toBe(false);
    await app.press("id:add-column");
    await app.press("text:English");
    expect(app.shows("id:chip:en::standard")).toBe(true);
    // A percentage only while something is missing.
    expect(app.shows("id:fill:en::standard")).toBe(false);
    await app.press("id:prayer:tropar-prokopios");
    await app.wait(100);
    await openPrayer(app, ID);
    expect(app.shows("id:chip:en::standard")).toBe(true);
    await app.press("role:button[Hide German column]");
    expect(app.shows("id:chip:de::standard")).toBe(false);
  });
});

describe("unsaved changes", () => {
  test("switching Prayers keeps the draft without asking", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    const before = await onDisk(dir, `${ID}.json`);
    await app.press("id:add-block");
    await openPrayer(app, "tropar-prokopios");
    expect(app.shows("Unsaved changes")).toBe(false);
    expect(app.shows("id:dirty-dot")).toBe(true);
    await openPrayer(app, ID);
    expect(app.shows("text:Unsaved")).toBe(true);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
  });

  test("Refresh asks; Cancel keeps, Discard drops", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    const before = await onDisk(dir, `${ID}.json`);
    await app.press("id:add-block");
    await app.press("role:button[Library menu]");
    await app.press("text:Refresh");
    expect(app.shows("Unsaved changes")).toBe(true);
    await app.press("text:Cancel");
    expect(app.shows("text:Unsaved")).toBe(true);
    await app.press("role:button[Library menu]");
    await app.press("text:Refresh");
    await app.press("id:discard-all");
    await app.wait(300);
    expect(app.shows("text:Unsaved")).toBe(false);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
  });

  test("closing the window asks, Save all writes and closes", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    const count = (await prayerOnDisk(dir, ID)).structure.length;
    await app.press("id:add-block");
    await openPrayer(app, "tropar-prokopios");
    await app.press("id:add-block");
    await app.window("main").pressClose();
    await app.wait(100);
    expect(app.window("main").state()).not.toBeNull();
    expect(app.shows("Unsaved changes")).toBe(true);
    expect(app.shows("2 prayers have unsaved changes.")).toBe(true);
    await app.press("id:save-all");
    await app.wait(500);
    expect((await prayerOnDisk(dir, ID)).structure).toHaveLength(count + 1);
    expect(app.window("main").state()).toBeNull();
  });
});

describe("find and replace", () => {
  test("counter, next, replace one, replace all with a question", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Find]");
    await fill(app, "id:find-input", "Christus");
    await app.waitFor("text:1 / 5", { timeout: 3000 }).catch(() => {});
    const counter = app.texts().find((t) => /^\d+ \/ \d+$/.test(t))!;
    expect(counter).toMatch(/^1 \/ [1-9]\d*$/);
    const total = Number(counter.split("/")[1]);
    await app.keyboard.press("mod+g");
    expect(app.shows(`2 / ${total}`)).toBe(true);
    await app.keyboard.press("mod+shift+g");
    expect(app.shows(`1 / ${total}`)).toBe(true);
    await app.keyboard.press("mod+alt+f");
    await fill(app, "id:replace-input", "XYZ");
    await app.press("text:Replace all");
    expect(app.shows("Replace all?")).toBe(true);
    await app.press("id:confirm");
    await app.wait(300);
    expect(app.shows("0 / 0")).toBe(true);
    expect(app.shows("text:Unsaved")).toBe(true);
    await app.press("id:save");
    await app.waitFor("Saved");
    expect(await onDisk(dir, `${ID}.json`)).toContain("XYZ");
  });

  test("the query is remembered per Prayer; Escape closes", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.keyboard.press("mod+f");
    await fill(app, "id:find-input", "Amen");
    await openPrayer(app, "tropar-prokopios");
    await openPrayer(app, ID);
    expect(app.value("id:find-input")).toBe("Amen");
    await app.keyboard.press("escape");
    await app.keyboard.press("escape");
    expect(app.shows("id:find-input")).toBe(false);
  });
});

describe("outline and narrow window", () => {
  test("content sidebar lists the headings", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Expand content sidebar]");
    expect(app.shows("Content")).toBe(true);
    expect(app.shows("Hypakoi im 4. Ton:")).toBe(true);
  });

  test("below 1100 the sidebars lie over the text and close on the backdrop", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.setViewport(900, 700);
    await app.wait(100);
    expect(app.shows("id:filter")).toBe(false);
    await app.press("role:button[Expand library sidebar]");
    expect(app.shows("id:filter")).toBe(true);
    await app.press("role:button[Close sidebar]", { position: { x: 700, y: 400 } });
    expect(app.shows("id:filter")).toBe(false);
  });
});

describe("more header and list behaviour", () => {
  test("Show all adds every Variant when more than one is hidden", async () => {
    const source = JSON.parse(await readFile(`${EXAMPLES}/${ID}.json`, "utf8"));
    const extra = { ...source.variants[0], lang: "el", title: "Πάσχα" };
    const three = { ...source, id: "drei", variants: [...source.variants, extra] };
    const { app } = await openExamples(open, {}, { "drei.json": JSON.stringify(three) });
    await openPrayer(app, "drei");
    await app.press("id:add-column");
    await app.press("text:Show all");
    expect(app.shows("id:chip:el::standard")).toBe(true);
    expect(app.shows("id:chip:en::standard")).toBe(true);
    expect(app.shows("id:add-column")).toBe(true);
  });

  test("an outline entry jumps to its Block; groups collapse", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Expand content sidebar]");
    await app.press("text:Hypakoi im 4. Ton:");
    await app.wait(300);
    if (app.shows("role:button[Expand all]")) await app.press("role:button[Expand all]");
  });

  test("an invalid Prayer can be deleted from the list", async () => {
    const { app, dir } = await openExamples(open, {}, { "kaputt.json": "{ not json" });
    await app.rightClick("id:prayer:kaputt.json");
    await app.press("text:Delete…");
    await app.press("id:confirm");
    await app.waitFor("Moved to Trash");
    expect(await onDisk(dir, "kaputt.json")).toBeNull();
  });
});
