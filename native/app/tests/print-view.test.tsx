/** The print view: pages, the settings pane, one Save, undo and the PDF. */
import { describe, expect, open, test, type App } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { APP, cells, frames, onDisk, openExamples, openPrayer, prayerOnDisk, fill, scratchDir } from "./helpers";

const ID = "ostergebete";
const LAYOUT = `${ID}.layout.json`;

const status = (app: App): string => app.texts("id:print-status").join(" ");
const paneText = (app: App): string => app.texts("id:print-pane").join(" ");

async function openPages(options: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const opened = await openExamples(open, options, extra);
  await openPrayer(opened.app, ID);
  await opened.app.press("role:button[Pages]");
  await opened.app.waitFor("id:page:1");
  await opened.app.press("role:button[Expand content sidebar]");
  await opened.app.waitFor("id:print-pane");
  await opened.app.wait(200);
  return opened;
}

/** The Blocks on the pages, in reading order. */
const blocks = (app: App) => frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"));

async function pressBlock(app: App, id: string) {
  const at = frames(app).find((f) => f.id === id)!;
  const content = frames(app).find((f) => f.id === "print-pages")!;
  await app.press("id:print-pages", { position: { x: at.x - content.x + 20, y: at.y - content.y + at.height / 2 } });
  await app.wait(200);
}

const layoutOnDisk = async (dir: string) => {
  const text = await onDisk(dir, LAYOUT);
  return text === null ? null : JSON.parse(text);
};

describe("pages and pane", () => {
  for (const width of [1280, 1100, 900]) {
    test(`at ${width} points wide with the sidebars open the bar cuts nothing off`, async () => {
      const { app } = await openPages({ width });
      // A narrow window shows one sidebar at a time, over the pages.
      if (width >= 1100) await app.press("role:button[Expand library sidebar]");
      await app.wait(400);
      const frame = (id: string) => frames(app).find((f) => f.id === id)!;
      const view = frame("print-view");
      for (const id of ["print-insert", "fit-width", "print-book", "export-pdf"]) {
        const at = frame(id);
        expect([id, at.x >= view.x, at.x + at.width <= view.x + view.width, at.width > 30]).toEqual([id, true, true, true]);
      }
    });
  }


  test("the book opens with the settings; a margin is a change of the Prayer, saved once", async () => {
    const { app, dir } = await openPages();
    expect(status(app)).toBe("2 pages");
    expect(paneText(app)).toContain("Margins");
    const before = await onDisk(dir, `${ID}.json`);
    expect(app.shows("text:Unsaved")).toBe(false);
    await fill(app, "label:Inside", "30");
    await app.wait(300);
    expect(app.shows("text:Unsaved")).toBe(true);
    expect(await layoutOnDisk(dir)).toBe(null);
    await app.press("id:save");
    await app.wait(500);
    expect(app.shows("text:Unsaved")).toBe(false);
    expect((await layoutOnDisk(dir)).editions[0].page.marginInside).toBe(30);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
  });

  test("undo takes back a layout step, then what came before", async () => {
    const { app } = await openPages();
    await fill(app, "label:Body size", "18");
    await app.wait(500);
    const bigger = status(app);
    expect(bigger).not.toBe("2 pages");
    expect(app.shows("text:Unsaved")).toBe(true);
    // A press on the paper leaves the field.
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
    await app.keyboard.press("mod+z");
    await app.wait(500);
    expect(status(app)).toBe("2 pages");
    expect(app.shows("text:Unsaved")).toBe(false);
    await app.keyboard.press("mod+shift+z");
    await app.wait(500);
    expect(status(app)).toBe(bigger);
  });

  test("a press on a Block shows its Kind; right click changes its Kind's page rules", async () => {
    const { app, dir } = await openPages();
    const second = blocks(app)[1]!;
    await pressBlock(app, second.id);
    expect(paneText(app)).toContain("Alignment");
    await app.rightClick(`id:${second.id}`);
    expect(app.shows("text:Kind")).toBe(true);
    await app.press("text:Keep together");
    await app.wait(300);
    await app.press("id:save");
    await app.wait(500);
    const kinds = (await layoutOnDisk(dir)).editions[0].kinds;
    expect(Object.values(kinds)).toEqual([{ keepTogether: true }]);
  });

  test("right click changes a Block's Kind; undo takes it back", async () => {
    const { app, dir } = await openPages();
    const block = blocks(app)[1]!;
    const blockId = block.id.split(":")[1]!;
    const kindOf = async () => (await prayerOnDisk(dir, ID)).structure.find((b: { id: string }) => b.id === blockId).kind;
    const before = await kindOf();
    await app.rightClick(`id:${block.id}`);
    await app.press("text:Kind");
    await app.press("text:Heading");
    await app.wait(300);
    expect(app.shows("text:Unsaved")).toBe(true);
    await app.keyboard.press("mod+z");
    await app.wait(400);
    expect(app.shows("text:Unsaved")).toBe(false);
    await app.keyboard.press("mod+shift+z");
    await app.wait(400);
    await app.press("id:save");
    await app.wait(500);
    expect(await kindOf()).toBe("heading");
    expect(before).not.toBe("heading");
  });

  test("the speaker label opens the speaker choice", async () => {
    const { app, dir } = await openPages();
    const first = blocks(app)[0]!;
    const content = frames(app).find((f) => f.id === "print-pages")!;
    // The label stands at the start of the first line.
    await app.press("id:print-pages", { position: { x: first.x - content.x + 3, y: first.y - content.y + 7 } });
    await app.wait(300);
    expect(app.shows("role:button[No speaker]")).toBe(true);
    await app.press("role:button[No speaker]");
    await app.press("id:save");
    await app.wait(500);
    const structure = (await prayerOnDisk(dir, ID)).structure;
    expect(structure[0].speaker).toBe(undefined);
  });

  test("text and pages keep the place", async () => {
    const lorem = await readFile(`${APP}/../../packages/app/tests/fixtures/perf/lorem-300.json`, "utf8");
    const { app } = await openExamples(open, {}, { "lorem-300.json": lorem });
    await openPrayer(app, "lorem-300");
    await app.wait(500);
    const top = () => cells(app).find((c) => c.y > 120)!.id.split(":")[1]!;
    await app.scroll("id:prayer-text", 3000);
    await app.wait(600);
    const there = top();
    expect(there).not.toBe("b1");
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1", { timeout: 10000 }).catch(() => undefined);
    await app.wait(500);
    const shown = blocks(app).filter((b) => b.y + b.height > 96 && b.y < 840).map((b) => b.id.split(":")[1]!);
    console.log("PLACE", there, shown.slice(0, 6).join(" "));
    expect(shown).toContain(there);
    await app.press("role:button[Pages]");
    await app.wait(800);
    console.log("BACK", top());
    expect(Math.abs(Number(top().replace(/\D/g, "")) - Number(there.replace(/\D/g, "")))).toBeLessThanOrEqual(1);
  });

  test("Export PDF writes the book", async () => {
    const out = `${scratchDir("pdf")}/book.pdf`;
    const { app } = await openPages({ modules: { "nsh/desktop": { "FileDialog.saveFile": () => out } } });
    const { mkdir } = await import("fs/promises");
    await mkdir(out.slice(0, out.lastIndexOf("/")), { recursive: true });
    await app.press("id:export-pdf");
    await app.wait(2000);
    // Said like every other format.
    await app.waitFor("text:Exported");
    const bytes = await readFile(out);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(5000);
  });

  test("a layout change alone is counted when leaving", async () => {
    const { app } = await openPages();
    await fill(app, "label:Inside", "29");
    await app.wait(300);
    await app.keyboard.press("mod+o");
    await app.waitFor("id:discard-all");
    expect(app.shows("text:1 prayer has unsaved changes.")).toBe(true);
  });

  test("a font that is not installed shows by its name", async () => {
    const layout = { formatVersion: 1, editions: [{ id: "main", name: "Main", languages: { de: { font: "Nope Sans" } } }] };
    const { app } = await openPages({}, { [LAYOUT]: JSON.stringify(layout) });
    expect(paneText(app)).toContain("Nope Sans");
  });

  test("a layout read from disk is a step on the pages: Undo shows it go, Redo brings it back", async () => {
    const { app, dir } = await openPages();
    await fill(app, "label:Inside", "30");
    await app.wait(500);
    await app.press("id:save");
    await app.wait(500);
    await writeFile(`${dir}/${LAYOUT}`, JSON.stringify({ formatVersion: 1, editions: [{ id: "main", name: "Main", page: { marginInside: 25 } }] }));
    await app.wait(2000);
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
    expect(app.value("label:Inside")).toBe("25 mm");
    await app.keyboard.press("mod+z");
    await app.wait(500);
    expect(app.value("label:Inside")).toBe("30 mm");
    expect(app.shows("text:Unsaved")).toBe(true);
    await app.keyboard.press("mod+shift+z");
    await app.wait(500);
    expect(app.value("label:Inside")).toBe("25 mm");
    expect(app.shows("text:Unsaved")).toBe(false);
  });

  test("an edition's name is typed over, and Escape keeps it", async () => {
    const { app, dir } = await openPages();
    await app.press("role:button[Edition menu]");
    await app.press("text:New edition");
    await app.wait(300);
    await app.type("label:Edition name", "Pocket");
    await app.keyboard.press("enter");
    await app.wait(300);
    await app.press("role:button[Edition menu]");
    await app.press("text:Rename…");
    await app.wait(300);
    await app.type("label:Edition name", "Other");
    await app.keyboard.press("escape");
    await app.wait(300);
    await app.press("id:save");
    await app.wait(500);
    expect((await layoutOnDisk(dir)).editions.map((e: { name: string }) => e.name)).toEqual(["Main", "Pocket"]);
  });

  test("a value out of range is held to it on Enter, as on leaving", async () => {
    const { app } = await openPages();
    await fill(app, "label:Inside", "999");
    await app.submit("label:Inside");
    await app.wait(300);
    expect(app.value("label:Inside")).toBe("60");
  });

  test("Find on the pages takes only what is printed, not a third language", async () => {
    const prayer = JSON.parse(await readFile(`${APP}/../../examples/${ID}.json`, "utf8"));
    const translations = prayer.structure[0].translations;
    for (const t of translations.filter((t: { lang: string }) => t.lang === "de")) (delete t.lines, (t.text = "Zebra"));
    translations.push({ lang: "el", variant: "standard", text: "Zebra" });
    prayer.variants.push({ lang: "el", variant: "standard", title: "Πασχα", license: "unknown", source: "test" });
    const { app } = await openExamples(open, {}, { [`${ID}.json`]: JSON.stringify(prayer) });
    await openPrayer(app, ID);
    // Three columns side by side.
    for (const language of ["English", "Greek"]) {
      await app.press("id:add-column");
      await app.press(`text:${language}`);
      await app.wait(300);
    }
    const counter = () => app.texts("id:find-counter").join("");
    await app.keyboard.press("mod+f");
    await app.type("id:find-input", "Zebra");
    await app.waitUntil(() => counter() === "1 / 2");
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    await app.waitUntil(() => counter() === "1 / 1");
  });
});
