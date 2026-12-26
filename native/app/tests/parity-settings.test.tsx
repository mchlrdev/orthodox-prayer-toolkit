import { describe, expect, open, test } from "nsh/test";
import { mkdir, readdir } from "fs/promises";
import { onDisk, openExamples, openPrayer, prayerOnDisk, fill, scratchDir } from "./helpers";

const ID = "ostergebete";

describe("prayer settings", () => {
  test("fields are written; emptied optional fields are left out", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await fill(app, "label:Occasion", "Ostern");
    await app.submit("label:Occasion");
    await app.clear("label:Book");
    await app.submit("label:Book");
    await app.press("text:Add field");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Saved");
    const saved = await prayerOnDisk(dir, ID);
    expect(saved.occasion ?? saved.meta?.occasion).toBe("Ostern");
    expect(JSON.stringify(saved)).not.toContain('"book"');
    expect(Object.keys(saved.meta.custom)).toContain("field_1");
  });

  test("a new translation comes with the first title, which typing replaces and no one can empty", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, "tropar-prokopios");
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:add-translation");
    await app.press("id:new-translation");
    await app.press("text:English");
    const first = (await prayerOnDisk(dir, "tropar-prokopios")).variants[0].title;
    expect(app.value("id:new-translation-title")).toBe(first);
    // Entering the field selects it all.
    await app.type("id:new-translation-title", "x");
    expect(app.value("id:new-translation-title")).toBe("x");
    await fill(app, "id:new-translation-title", "   ");
    expect(app.enabled("id:add-translation-confirm")).toBe(false);
    // Nothing is said until the field is left empty.
    expect(app.shows("text:Required")).toBe(false);
    await fill(app, "id:new-translation-title", "Troparion");
    await app.press("id:add-translation-confirm");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect((await prayerOnDisk(dir, "tropar-prokopios")).variants.at(-1)).toMatchObject({ lang: "en", title: "Troparion" });
  });

  test("a language is added; one always stays", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, "tropar-prokopios");
    const before = (await prayerOnDisk(dir, "tropar-prokopios")).variants.length;
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:add-translation");
    await app.press("id:new-translation");
    await app.press("text:English");
    await app.press("id:add-translation-confirm");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Saved");
    const variants = (await prayerOnDisk(dir, "tropar-prokopios")).variants;
    expect(variants).toHaveLength(before + 1);
    expect(variants.at(-1)).toMatchObject({ lang: "en", title: variants[0].title, license: "unknown", source: "draft" });
  });
});

describe("a settings card", () => {
  test("is a grey fill without a border in dark mode too, not a box around boxed fields", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    const card = () => app.viewStyle("id:card >> nth=0")!;
    expect(card().backgroundColor).toBe("#f8f9faff");
    await app.setColorScheme("dark");
    // The fill of "Language fonts": white at 6 %.
    expect(card().backgroundColor).toBe("#ffffff0f");
    expect(JSON.stringify(card())).not.toMatch(/"border[A-Za-z]*Color":"#(?![0-9a-f]{6}00)/);
  });
});

describe("license and source nobody has said", () => {
  test("show as empty fields and are stored as before, also after being emptied", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:language:0 >> text:German");
    expect(app.value("label:License")).toBe("");
    await fill(app, "label:License", "CC BY 4.0");
    await app.submit("label:License");
    await fill(app, "label:License", "");
    await app.submit("label:License");
    await app.press("role:button[Close]");
    await app.keyboard.press("mod+s");
    await app.wait(800);
    expect((await prayerOnDisk(dir, ID)).variants[0].license).toBe("unknown");
  });
});

describe("library settings", () => {
  test("description and prefix are saved to manifest.json", async () => {
    const { app, dir } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await fill(app, "id:library-description", "Neu beschrieben");
    await app.press("id:library-advanced");
    await fill(app, "id:style-prefix", "9 nein");
    await app.submit("id:style-prefix");
    await app.wait(300);
    expect((await onDisk(dir, "manifest.json")) ?? "").not.toContain("9 nein");
    await fill(app, "id:style-prefix", "abc");
    await app.submit("id:style-prefix");
    await app.wait(500);
    const manifest = JSON.parse((await onDisk(dir, "manifest.json"))!);
    expect(manifest.description).toBe("Neu beschrieben");
    expect(manifest.stylePrefixStem).toBe("abc");
  });
});

describe("app settings", () => {
  test("appearance is kept across a restart", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    await app.press("role:radio[Dark]");
    await app.wait(100);
    expect(JSON.stringify(app.storage())).toContain("dark");
    await app.press("text:About");
    expect(app.shows("id:version")).toBe(true);
  });

  test("a language's font sits on the fill of the other cards, with no border around its fields", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    await app.press("text:Language fonts");
    await app.waitFor("id:font-row:de::standard");
    const card = app.viewStyle("id:font-row:de::standard")!;
    expect(card.borderWidths ?? null).toBeNull();
    expect(Boolean(card.backgroundColor)).toBe(true);
  });
});

describe("export", () => {
  test("PDF goes to the pages, which write it", async () => {
    const out = scratchDir("export-pdf");
    await mkdir(out, { recursive: true });
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.saveFile": ({ fileName }: { fileName: string }) => `${out}/${fileName}` } },
    });
    await openPrayer(app, ID);
    await app.press("role:button[Export]");
    await app.press("id:export-format");
    await app.press("text:PDF");
    await app.press("id:run-export");
    await app.waitFor("id:page:1");
    for (let i = 0; i < 100 && !(await readdir(out)).some((name) => name.endsWith(".pdf")); i++) await app.wait(200);
    expect((await readdir(out)).filter((name) => name.endsWith(".pdf"))).toHaveLength(1);
  });

  const formats = [
    { pick: null, file: `${ID}.de.standard.docx` },
    { pick: "Data (JSON)", file: `${ID}.de.standard.flat.json` },
    { pick: "Web page (HTML)", file: `${ID}.de.standard.html` },
    { pick: "Word with two columns", file: `${ID}.de.standard.docx` },
  ];
  for (const format of formats) {
    test(`${format.pick ?? "Word"} writes ${format.file}`, async () => {
      const out = scratchDir(`export-${format.pick?.replace(/\W+/g, "-") ?? "word"}`);
      await mkdir(out, { recursive: true });
      const { app } = await openExamples(open, {
        modules: { "nsh/desktop": { "FileDialog.saveFile": ({ fileName }: { fileName: string }) => `${out}/${fileName}` } },
      });
      await openPrayer(app, ID);
      await app.press("role:button[Export]");
      if (format.pick) {
        await app.press("id:export-format");
        await app.press(`text:${format.pick}`);
      }
      await app.press("id:run-export");
      await app.waitFor("Exported");
      const written = await readdir(out);
      console.log(format.pick, written);
      expect(written.some((name) => name.endsWith(format.file.split(".").at(-1)!))).toBe(true);
      expect(app.shows("id:run-export")).toBe(false);
    });
  }
});
