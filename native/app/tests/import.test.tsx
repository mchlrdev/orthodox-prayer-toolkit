/**
 * Import: every kind of source, saving, and the open draft's safety. The model
 * is absent here (a fresh data folder), so nothing is sorted and nothing is
 * downloaded. Needs the reader helper: `cargo build --release` in native/import.
 */
import { targets } from "../src/import/handles";
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, readdir, readFile, unlink, writeFile } from "fs/promises";
import { APP, copyLibrary, fill, frames, openExamples, scratchDir, otherLanguage } from "./helpers";
import { FAULTS, translate } from "./translator";
import { writePdf } from "./pdfs";

const FIXTURES = `${APP}/tests/fixtures/import`;
const url = (name: string) => `file://${encodeURI(`${FIXTURES}/${name}`)}`;

async function openImport(app: App): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
}

async function dropFile(app: App, name: string): Promise<void> {
  await app.dropFiles("id:import-drop", [url(name)]);
}

/** Submit the dialog and wait for the draft. */
async function start(app: App): Promise<void> {
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
  await app.wait(300);
}

const words = (app: App): string => JSON.stringify(app.nativeProps("role:PrayerEditor"));

async function save(app: App, title: string): Promise<void> {
  await app.press("id:save-to-library");
  await app.waitFor("id:save-title");
  await fill(app, "id:save-title", title);
  await app.press("id:save-details");
  await fill(app, "id:save-source", "Made up for a test");
  await fill(app, "id:save-license", "CC0");
  await app.press("id:import-save");
}

describe("sources", () => {
  for (const [name, file] of [
    ["a text file", "text.txt"],
    ["a web page saved as HTML", "page.html"],
    ["a Word document", "word.docx"],
    ["a PDF with text", "page.pdf"],
  ] as const) {
    test(`${name} becomes a draft and a Prayer`, async () => {
      const { app, dir } = await openExamples(open);
      await openImport(app);
      await dropFile(app, file);
      await start(app);
      const before = (await readdir(dir)).filter((f) => f.endsWith(".json"));
      await save(app, "Import Probe");
      await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
      const after = (await readdir(dir)).filter((f) => f.endsWith(".json"));
      expect(after.length).toBe(before.length + 1);
      const written = await readFile(`${dir}/import-probe.json`, "utf8");
      expect(written).toContain("Deine Zeugin, o Herr");
      expect(written).toContain("errette unsere Seelen");
    });
  }

  test("a PDF named .txt is read as a PDF", async () => {
    const { app, dir } = await openExamples(open);
    const wrong = `${dir}/../falsch.txt`;
    await writeFile(wrong, await readFile(`${APP}/tests/fixtures/import/page.pdf`));
    await openImport(app);
    await app.dropFiles("id:import-drop", [`file://${encodeURI(wrong)}`]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    expect(app.value("id:import-text")).toContain("Deine Zeugin");
    expect(app.value("id:import-text")).not.toContain("%PDF");
  });

  test("a file dropped on the window opens the dialog with it", async () => {
    const { app } = await openExamples(open);
    await app.dropFiles("id:pick", [url("text.txt")]);
    await app.waitFor("id:import-text");
    await start(app);
  });

  test("after one import the next file dropped is read, too", async () => {
    const { app } = await openExamples(open);
    await app.dropFiles("id:pick", [url("text.txt")]);
    await app.waitFor("id:import-text");
    await start(app);
    await app.press("id:discard");
    await app.press("id:confirm");
    await app.waitUntil(() => !app.shows("id:import-workspace"));
    await app.dropFiles("id:pick", [url("page.pdf")]);
    await app.waitFor("text:page.pdf", { timeout: 20_000 });
    await start(app);
  });

  test("pasted text becomes a draft", async () => {
    const { app } = await openExamples(open);
    await openImport(app);
    await app.type("id:import-text", "PROBE\n\nHerr, erbarme dich.\n\nAmen.");
    await start(app);
    expect(app.texts("id:import-workspace").join(" ")).toContain("Original");
  });

  for (const file of ["bomb.docx", "broken.docx"]) {
    test(`a hostile file (${file}) is refused in plain words`, async () => {
      const { app } = await openExamples(open);
      await openImport(app);
      await dropFile(app, file);
      await app.waitFor("role:alert", { timeout: 30_000 });
      const said = app.texts("role:alert").join(" ");
      expect(said.length).toBeGreaterThan(10);
      expect(app.enabled("id:import-submit")).toBe(false);
      // The app is still there.
      await app.press("role:button[Cancel]");
      expect(app.shows("id:prayer:ostergebete")).toBe(true);
    });
  }
});

describe("a file that holds nothing to import says so in plain words", () => {
  // Cut off in the middle: a page is listed that is not there.
  const CUT =
    "%PDF-1.5\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[4 0 R]/Count 1>>\nendobj\n4 0 obj";
  for (const [name, content, said] of [
    ["empty.txt", "", "No text found in this file."],
    ["blank.html", "<html><body> </body></html>", "No text found in this file."],
    ["cut-off.pdf", CUT, "This PDF cannot be read (damaged or password protected)"],
    ["gone.txt", null, "This file cannot be opened."],
    ["gone.pdf", null, "This file cannot be opened."],
    ["gone.png", null, "This file cannot be opened."],
  ] as const) {
    test(name, async () => {
      const { app } = await openExamples(open);
      const dir = scratchDir("files");
      await mkdir(dir, { recursive: true });
      if (content !== null) await writeFile(`${dir}/${name}`, content);
      await openImport(app);
      await app.dropFiles("id:import-drop", [`file://${encodeURI(`${dir}/${name}`)}`]);
      await app.waitFor("role:alert", { timeout: 20_000 });
      expect(app.texts("role:alert").join(" ")).toBe(said);
      expect(app.enabled("id:import-submit")).toBe(false);
      // Another file can be chosen from here.
      expect(app.shows("id:choose-file")).toBe(true);
    });
  }
});

describe("a scan in Church Slavonic", () => {
  test("is offered its own language pack, without a note about Russian", async () => {
    const { app } = await openExamples(open);
    const dir = scratchDir("files");
    await mkdir(dir, { recursive: true });
    await writeFile(`${dir}/page.png`, "the panel does not read it");
    await openImport(app);
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("label:Language code", "cu");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${dir}/page.png`)}`]);
    await app.waitFor("id:scan-language:cu");
    expect(app.texts().join(" ")).not.toContain("Russian pack");
  });
});

describe("the open draft is never lost silently", () => {
  async function draft(app: App): Promise<void> {
    await openImport(app);
    await dropFile(app, "text.txt");
    await start(app);
  }

  test("opening another Prayer asks first", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.press("id:prayer:ostergebete");
    await app.waitFor("Discard this import?");
    await app.press("role:button[Cancel]");
    expect(app.shows("id:import-workspace")).toBe(true);
    await app.press("id:prayer:ostergebete");
    await app.press("id:confirm");
    await app.waitFor("role:button[Prayer settings]");
    expect(app.shows("id:import-workspace")).toBe(false);
  });

  test("a new import asks first", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("A new import replaces the open one and your changes to it.");
    await app.press("role:button[Cancel]");
    expect(app.shows("id:import-workspace")).toBe(true);
  });

  test("switching the Library asks first, and the draft never goes into another one", async () => {
    const [first, other] = [await copyLibrary(), await copyLibrary()];
    let choose = first;
    const { app } = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFolder": () => choose } } });
    choose = other;
    await draft(app);
    await app.press("role:button[Library menu]");
    await app.press("text:Open library…");
    await app.waitFor("The import belongs to this Library. Switching drops it and your changes to it.");
    await app.press("role:button[Cancel]");
    expect(app.shows("id:import-workspace")).toBe(true);
    await app.press("role:button[Library menu]");
    await app.press("text:Open library…");
    await app.press("id:confirm");
    await app.waitUntil(() => !app.shows("id:import-workspace"));
    await app.waitFor("text:Select a prayer.");
  });

  test("Discard asks first", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.press("id:discard");
    await app.waitFor("Discard this import?");
    await app.press("role:button[Cancel]");
    expect(app.shows("id:import-workspace")).toBe(true);
    await app.press("id:discard");
    await app.press("id:confirm");
    await app.waitUntil(() => !app.shows("id:import-workspace"));
  });

  test("quitting asks first, and Cancel calls the quit off", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.quitRequest();
    await app.waitFor("Quitting drops the open import and your changes to it.");
    await app.press("role:button[Cancel]");
    expect(app.quit()).toBe(false);
    expect(app.shows("id:import-workspace")).toBe(true);
    await app.quitRequest();
    await app.press("id:confirm");
    await app.waitUntil(() => app.quit());
  });

  test("closing the window keeps it", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.window("main").pressClose();
    await app.wait(300);
    await app.reopen();
    await app.waitFor("id:import-workspace");
  });

  test("saving never writes over a file", async () => {
    const { app, dir } = await openExamples(open);
    const taken = await readFile(`${dir}/tropar-prokopios.json`, "utf8");
    await draft(app);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await fill(app, "id:save-title", "Tropar Prokopios");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up");
    await fill(app, "id:save-license", "CC0");
    await app.waitFor("“tropar-prokopios” is already in the Library.");
    await app.press("id:import-save");
    await app.wait(300);
    expect(await readFile(`${dir}/tropar-prokopios.json`, "utf8")).toBe(taken);
    expect(app.shows("id:import-workspace")).toBe(true);
    // One press takes a free name.
    await app.press("id:use-free-id");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    expect(await readFile(`${dir}/tropar-prokopios.json`, "utf8")).toBe(taken);
    expect((await readdir(dir)).filter((f) => f.startsWith("tropar-prokopios"))).toHaveLength(2);
  });
});

describe("working on the draft", () => {
  test("a translation is added from other text, paired in order, and saved with both", async () => {
    const { app, dir } = await openExamples(open);
    await openImport(app);
    await dropFile(app, "text.txt");
    await start(app);
    await app.press("id:add-language");
    await app.waitFor("Add translation");
    await app.type("id:import-text", "TROPARION IN ENGLISH\n\nTone 4\n\nYour witness sang.\n\nShe did not fear.\n\nSave our souls.");
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("Language code", "en");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 10_000 });
    await app.wait(500);
    expect(app.texts("id:shown-language").join(" ")).toContain("English");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await fill(app, "id:save-title", "Zwei Sprachen");
    // The second language has a title, source and license of its own.
    await fill(app, "id:save-title:v2", "Two languages");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up for a test");
    await fill(app, "id:save-license", "CC0");
    await fill(app, "id:save-source:v2", "Made up for a test");
    await fill(app, "id:save-license:v2", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    const written = await readFile(`${dir}/zwei-sprachen.json`, "utf8");
    expect(written).toContain("Deine Zeugin, o Herr");
    expect(written).toContain("Your witness sang.");
    const prayer = JSON.parse(written);
    expect(prayer.variants).toHaveLength(2);
    expect(prayer.structure.filter((b: { translations: unknown[] }) => b.translations.length === 2).length).toBeGreaterThan(3);
  });

  test("a text written over a file's is not from that file", async () => {
    const { app } = await openExamples(open);
    await openImport(app);
    await dropFile(app, "text.txt");
    await fill(app, "id:import-text", "Ein anderes Gebet.\n\nAmen.");
    await start(app);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await app.press("id:save-details");
    expect(app.value("id:save-source")).toBe("");
  });

  test("one extra line in the translation is put right with one choice, and by hand", async () => {
    const { app, dir } = await openExamples(open);
    await openImport(app);
    await app.type("id:import-text", "Eins.\n\nZwei.\n\nDrei.");
    await start(app);
    await app.press("id:add-language");
    await app.type("id:import-text", "Extra.\n\nOne.\n\nTwo.\n\nThree.");
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("Language code", "en");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 10_000 });
    const partner = async (english: string) => {
      await app.press(`role:button[Source ${english}]`);
      await app.wait(300);
      return app.texts("id:paired-with").join(" ");
    };
    // Paragraph 1 holds the extra line: its chip says which German stands with it.
    expect(await partner("4: Extra.")).toContain("Eins.");
    // Without the caret too: each paragraph shows its partner's first words.
    expect(app.texts("id:partner").join(" ")).toContain("Zwei.");
    // One choice: the right partner for this one, and those that follow for the rest.
    await app.press("id:paired-with");
    await app.press("text:Pair in order from here on");
    await app.press("text:5: One. >> nth=1");
    expect(await partner("5: One.")).toContain("Eins.");
    // One press, one Undo.
    await app.press("role:button[Undo]");
    await app.wait(300);
    expect(await partner("5: One.")).toContain("Zwei.");
    await app.press("role:button[Redo]");
    await app.wait(300);
    // By hand: parted, and taken again from the list.
    await partner("5: One.");
    await app.press("role:button[Unpair English from paragraph 5]");
    await app.wait(300);
    await app.press("role:button[Pair paragraph 1 with]");
    await app.press("text:5: One.");
    expect(await partner("5: One.")).toContain("Eins.");
    // The chips of a paragraph stand at one height, those that open a menu and those that do not.
    const height = (id: string) => app.layout(`id:${id} >> nth=0`)!.height;
    await app.press("role:button[Unpair English from paragraph 5]");
    await app.wait(300);
    expect(height("no-partner")).toBe(height("pair-with"));
    await app.press("role:button[Undo]");
    await app.wait(300);
    // A line the translation lacks: from the paragraph itself, it stands without one and the rest follow.
    expect(await partner("6: Two.")).toContain("Zwei.");
    await app.press("id:paired-with");
    await app.wait(300);
    await app.press("text:Pair in order from here on");
    await app.press("text:No English");
    await app.wait(300);
    expect(await partner("6: Two.")).toContain("Drei.");
    await app.press("role:button[Undo]");
    await app.wait(300);

    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await fill(app, "id:save-title", "Versatz");
    await fill(app, "id:save-title:v2", "Offset");
    await app.press("id:save-details");
    for (const id of ["id:save-source", "id:save-source:v2"]) await fill(app, id, "Made up for a test");
    for (const id of ["id:save-license", "id:save-license:v2"]) await fill(app, id, "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    const prayer = JSON.parse(await readFile(`${dir}/versatz.json`, "utf8"));
    const lines = prayer.structure.map((b: { translations: Array<{ lines: string[] }> }) => b.translations.map((t) => t.lines.join()).join(" "));
    expect(lines).toEqual(["Extra.", "Eins. One.", "Zwei. Two.", "Drei. Three."]);
  });

  // The same walk with the model: import-model.test.tsx.
  for (const fault of FAULTS) {
    test(`without the model, ${fault.name} takes ${fault.presses.length} choice(s)`, async () => {
      const { app, dir } = await openExamples(open);
      await translate(app, dir, fault, async () => {});
    }, 90_000);
  }

  test("a wrong language is changed or removed, and the title edited, where they stand", async () => {
    const { app, dir } = await openExamples(open);
    await openImport(app);
    await dropFile(app, "text.txt");
    await start(app);
    const shown = () => app.texts("id:shown-language").join(" ");
    // The first language is the text itself: it can be changed, not removed.
    await app.press("id:shown-language");
    expect(app.shows("text:Remove German…")).toBe(false);
    await app.keyboard.press("Escape");
    await app.press("id:add-language");
    await app.type("id:import-text", "ENGLISH LINE\n\nAnother one.");
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("Language code", "ro");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitUntil(() => shown().includes("Romanian"), { timeout: 10_000 });

    await app.press("id:shown-language");
    await app.press("text:Change language…");
    await app.press("id:language-choice");
    await otherLanguage(app);
    await fill(app, "label:Language code", "en");
    await app.press("id:change-language");
    await app.waitUntil(() => shown().includes("English"));

    await app.press("id:shown-language");
    await app.press("text:Remove English…");
    await app.waitFor("Its text is removed from this import. Undo brings it back.");
    await app.press("id:confirm");
    await app.waitUntil(() => shown().includes("German"));
    await app.press("id:shown-language");
    expect(app.shows("text:English")).toBe(false);
    await app.keyboard.press("Escape");
    // One step each: the removal, then the change of language.
    await app.press("role:button[Undo]");
    await app.waitUntil(() => shown().includes("English"));
    await app.press("role:button[Undo]");
    await app.waitUntil(() => shown().includes("Romanian"));
    await app.press("role:button[Redo]");
    await app.press("role:button[Redo]");
    await app.waitUntil(() => shown().includes("German"));

    await app.press("id:import-title");
    await fill(app, "id:title-input", "Edited Title");
    await app.submit("id:title-input");
    await app.waitUntil(() => !app.shows("id:title-input"));
    expect(app.texts("id:import-title").join(" ")).toContain("Edited Title");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up for a test");
    await fill(app, "id:save-license", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    const written = JSON.parse(await readFile(`${dir}/edited-title.json`, "utf8"));
    expect(written.variants.map((v: { lang: string; title: string }) => [v.lang, v.title])).toEqual([["de", "Edited Title"]]);
    expect(JSON.stringify(written)).not.toContain("Another one.");
  });

  test("a box on the page leaves its paragraph out; Undo, Redo and Restore", async () => {
    const { app } = await openExamples(open);
    await openImport(app);
    await dropFile(app, "page.pdf");
    await start(app);
    const boxes = () => frames(app).filter((f) => f.id.startsWith("pdf-segment:"));
    await app.waitUntil(() => boxes().length === 4);
    // A line too low to hit has a target of 24 beside the page, level with it and clear of the others.
    const low = boxes().filter((b) => b.height < 24);
    const targets = frames(app).filter((f) => f.id.startsWith("pdf-target:"));
    expect(targets.length).toBe(low.length);
    expect(targets.length).toBeGreaterThan(0);
    const meet = (a: (typeof targets)[number], b: (typeof targets)[number]) =>
      a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
    for (const target of targets) {
      const box = low.find((b) => b.id.endsWith(target.id.slice("pdf-target:".length)))!;
      expect([target.width, target.height]).toEqual([24, 24]);
      expect(Math.abs(target.y + 12 - (box.y + box.height / 2))).toBeLessThan(2);
      expect([...boxes(), ...targets].filter((other) => other.id !== target.id && meet(target, other))).toEqual([]);
    }
    await app.press(`id:${targets[0]!.id}`);
    // A click anchors (and goes to the Block); Shift+click makes the selection from there.
    await app.press(`id:${boxes()[1]!.id}`);
    await app.keyboard.down("shift");
    await app.press(`id:${boxes()[2]!.id}`);
    await app.keyboard.up("shift");
    const leftOut = () => app.count("id:left-out");
    await app.press("role:button[Leave out]");
    await app.waitUntil(() => leftOut() === 2);
    await app.press("role:button[Undo]");
    await app.waitUntil(() => leftOut() === 0);
    await app.press("role:button[Redo]");
    await app.waitUntil(() => leftOut() === 2);
    await app.press("id:restore >> nth=0");
    await app.waitUntil(() => leftOut() === 1);
  });
});

describe("a PDF with scanned pages among pages with text", () => {
  test("says which pages have no text, at the import and before saving", async () => {
    const { app } = await openExamples(open);
    const at = scratchDir("pdfs");
    await mkdir(at, { recursive: true });
    await writePdf(`${at}/mixed.pdf`, [["Ein Gebet mit Text."], [], ["7"], ["Und noch eine Seite."]]);
    await openImport(app);
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/mixed.pdf`)}`]);
    // The file has four pages, also those without words.
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    expect(app.texts("id:import-drop").join(" ")).toContain("4 pages");
    await start(app);
    expect(app.texts("id:unread-pages").join("")).toContain("Pages 2, 3 have no text");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unread-pages");
    expect(app.texts("id:save-unread-pages").join("")).toContain("Pages 2, 3 have no text");
  });
});

describe("two PDFs as two languages", () => {
  const german = [["Erste Seite, erste Zeile.", "Erste Seite, zweite Zeile."], ["Zweite Seite."], ["Dritte Seite."]];
  const english = [["First page, one line."], ["Second page, one.", "Second page, two."]];

  /** German from a PDF of three pages, English from one of two. */
  async function two(app: App): Promise<string> {
    const at = scratchDir("pdfs");
    await mkdir(at, { recursive: true });
    await writePdf(`${at}/deutsch.pdf`, german);
    await writePdf(`${at}/english.pdf`, english);
    await openImport(app);
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/deutsch.pdf`)}`]);
    await start(app);
    await app.press("id:add-language");
    await app.waitFor("Add translation");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/english.pdf`)}`]);
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("Language code", "en");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 10_000 });
    return at;
  }
  const boxes = (app: App) => frames(app).filter((f) => f.id.startsWith("pdf-segment:")).map((f) => f.id.slice("pdf-segment:".length));
  const pageLabel = (app: App) => app.texts("id:pdf-page-number").join("");
  const show = async (app: App, language: "German" | "English") => {
    await app.press("id:shown-language");
    await app.press(`text:${language}`);
  };

  test("a paragraph without the shown language shows its own words, as beside the text", async () => {
    const { app } = await openExamples(open);
    await two(app);
    await app.waitUntil(() => app.shows("id:pdf-pane") && app.shows("id:source-row"), { timeout: 20_000 });
    expect(app.texts("id:source-row").join(" ")).toContain("Dritte Seite.");
    // With its own language shown there is nothing to add to it.
    await show(app, "German");
    await app.waitUntil(() => !app.shows("id:source-row"));
  });

  test("the picture, the boxes, the page and “Start here” are those of the language shown", async () => {
    const { app } = await openExamples(open);
    await two(app);
    // The language just added is the one shown: its own file, pages and boxes.
    await app.waitUntil(() => pageLabel(app) === "Page 1 of 2" && boxes(app).length === 1, { timeout: 20_000 });
    expect(app.shows("text:english.pdf")).toBe(true);
    const picture = () => frames(app).find((f) => f.id.startsWith("pdf-picture:"))!.id.slice("pdf-picture:".length);
    const english = picture();
    const bytes = async (path: string) => (await readFile(path)).join();
    const englishBytes = await bytes(english);
    await show(app, "German");
    await app.waitUntil(() => pageLabel(app) === "Page 1 of 3" && boxes(app).length === 2);
    // Two files, two pictures: one of the other's name would draw over it.
    expect(picture()).not.toBe(english);
    expect(await bytes(english)).toBe(englishBytes);
    expect(await bytes(picture())).not.toBe(englishBytes);
    await show(app, "English");
    await app.waitUntil(() => picture() === english);
    await app.press("role:button[Next page]");
    await app.waitUntil(() => pageLabel(app) === "Page 2 of 2" && boxes(app).length === 2);
    const englishBoxes = boxes(app);

    await show(app, "German");
    await app.waitUntil(() => pageLabel(app).endsWith("of 3") && app.shows("text:deutsch.pdf"));
    await app.waitUntil(() => boxes(app).length > 0);
    expect(boxes(app).filter((id) => englishBoxes.includes(id))).toEqual([]);
    await app.press("role:button[Next page]");
    await app.waitUntil(() => pageLabel(app) === "Page 2 of 3" && boxes(app).length === 1);

    // Each file keeps its page.
    await show(app, "English");
    await app.waitUntil(() => pageLabel(app) === "Page 2 of 2" && boxes(app).join() === englishBoxes.join());

    // “Start here” leaves out what comes before in this file only, and nothing before the first.
    await app.press("role:button[Previous page]");
    await app.waitUntil(() => boxes(app).length === 1);
    const first = boxes(app)[0]!;
    await app.press(`id:pdf-segment:${first}`);
    await app.keyboard.down("shift");
    await app.press(`id:pdf-segment:${first}`);
    await app.keyboard.up("shift");
    expect(app.enabled("role:button[Start here]")).toBe(false);
    await app.press("role:button[Next page]");
    await app.waitUntil(() => boxes(app).join() === englishBoxes.join());
    await app.press(`id:pdf-segment:${englishBoxes[1]!}`);
    await app.keyboard.down("shift");
    await app.press(`id:pdf-segment:${englishBoxes[1]!}`);
    await app.keyboard.up("shift");
    await app.press("role:button[Start here]");
    /** Shift+clicked: selected, whether in the text or left out. */
    const choose = async (id: string) => {
      await app.press(`id:pdf-segment:${id}`);
      await app.keyboard.down("shift");
      await app.press(`id:pdf-segment:${id}`);
      await app.keyboard.up("shift");
    };
    // What comes before it in the English file is left out, nothing of the German one.
    await app.press("role:button[Previous page]");
    await app.waitUntil(() => boxes(app).join() === first);
    await choose(first);
    await app.waitUntil(() => app.shows("role:button[Restore]"));
    await show(app, "German");
    await app.press("role:button[Previous page]");
    await app.waitUntil(() => pageLabel(app) === "Page 1 of 3" && boxes(app).length === 2);
    for (const id of boxes(app)) {
      await choose(id);
      await app.waitUntil(() => app.shows("role:button[Leave out]"));
      expect(app.shows("role:button[Restore]")).toBe(false);
    }
  }, 90_000);

  test("a zoomed page is drawn again at the size it is shown", async () => {
    const { app } = await openExamples(open);
    await openImport(app);
    const at = scratchDir("zoom");
    await mkdir(at, { recursive: true });
    // Paragraphs from the top of the page to its bottom.
    const lines = ["Oben.", ...Array.from({ length: 18 }, (_, i) => `Zeile ${i + 1} des Gebets.`), "Ganz unten."];
    await writePdf(`${at}/lang.pdf`, [lines]);
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/lang.pdf`)}`]);
    await start(app);
    const picture = () => frames(app).find((f) => f.id.startsWith("pdf-picture:"))?.id ?? "";
    const width = () => Number(/-(\d+)\.jpg$/.exec(picture())?.[1] ?? 0);
    await app.waitUntil(() => width() > 0, { timeout: 20_000 });
    const first = width();
    for (let i = 0; i < 3; i++) await app.press("role:button[Zoom in]");
    // Three times as large, three times the pixels.
    await app.waitUntil(() => width() === first * 3, { timeout: 20_000 });
  });

  test("a page whose picture cannot be had shows no other page under its boxes", async () => {
    const { app } = await openExamples(open);
    const at = await two(app);
    await app.waitUntil(() => boxes(app).length === 1, { timeout: 20_000 });
    await unlink(`${at}/english.pdf`);
    await app.press("role:button[Next page]");
    await app.waitFor("id:pdf-failed", { timeout: 10_000 });
    expect(boxes(app)).toEqual([]);
    expect(app.shows("label:PDF page 1")).toBe(false);
    // Back on the page that was read: its picture, and no old failure.
    await app.press("role:button[Previous page]");
    await app.waitUntil(() => boxes(app).length === 1);
    expect(app.shows("id:pdf-failed")).toBe(false);
  }, 90_000);
});

describe("targets beside the page", () => {
  const line = (id: number, y: number, x = 40) => ({ id: `s${id}`, x, y, width: 100, height: 8 });

  test("every line of a dense page has one, in as many columns as it takes", () => {
    const boxes = Array.from({ length: 12 }, (_, i) => line(i, 100 + i * 9));
    const laid = targets(boxes, { width: 340, height: 480 });
    expect(laid.targets.map((t) => t.id)).toEqual(boxes.map((b) => b.id));
    expect(laid.left).toBe(3 * 24);
    expect(laid.right).toBe(0);
    for (const a of laid.targets) {
      expect(a.y + 12).toBe(boxes.find((b) => b.id === a.id)!.y + 4);
      expect(laid.targets.filter((b) => b !== a && b.x === a.x && Math.abs(b.y - a.y) < 24)).toEqual([]);
    }
  });

  test("a second column of text has its targets on its own side", () => {
    const laid = targets([line(1, 100), line(2, 100, 220)], { width: 340, height: 480 });
    expect(laid.targets.map((t) => [t.right, t.x])).toEqual([
      [false, -24],
      [true, 340],
    ]);
  });
});

describe("Library memory", () => {
  const MEMORY = ".orthodox-prayer-toolkit/memory.json";

  async function openMemory(app: App): Promise<void> {
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await app.press("id:nav:memory");
    await app.waitFor("id:memory-panel");
  }

  test("a hint is written to memory.json and can be removed", async () => {
    const { app, dir } = await openExamples(open);
    await openMemory(app);
    await app.press("id:add-hint");
    await app.type("id:hint-input", "Doxologies are always verses.");
    await app.submit("id:hint-input");
    await app.wait(500);
    expect(await readFile(`${dir}/${MEMORY}`, "utf8")).toContain("Doxologies are always verses.");
    await app.press("id:remove-hint");
    await app.wait(500);
    expect((await readFile(`${dir}/${MEMORY}`, "utf8")).includes("Doxologies")).toBe(false);
  });

  test("a broken memory.json is shown and left as it is", async () => {
    const { app, dir } = await openExamples(open);
    await writeFile(`${dir}/${MEMORY}`, "{ not json");
    await app.wait(1500);
    await openMemory(app);
    await app.waitFor("The memory file has problems");
    expect(app.shows("id:add-hint")).toBe(false);
    expect(await readFile(`${dir}/${MEMORY}`, "utf8")).toBe("{ not json");
  });
});

describe("without the model", () => {
  test("the assistant and App settings offer the download", async () => {
    const { app } = await openExamples(open);
    await app.press("id:mode:assistant");
    await app.waitFor("id:model-download");
    expect(app.texts("id:model-download").join(" ")).toContain("GB download");
    await app.press("id:mode:library");
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    await app.press("id:nav:model");
    await app.waitFor("id:download-model");
    expect(app.texts().join(" ")).toContain("Built-in model");
  });
});
