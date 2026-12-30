import { describe, expect, open, test } from "nsh/test";
import { mkdir, readFile } from "fs/promises";
import { APP, EXAMPLES, copyLibrary, fill, frames, openExamples, openPrayer, prayerOnDisk, scratchDir } from "./helpers";

const ID = "ostergebete";
const SMALL = "tropar-prokopios";
const LONG = "dankgebete-nach-der-heiligen-kommunion";
const read = async (id: string) => JSON.parse(await readFile(`${EXAMPLES}/${id}.json`, "utf8"));
const DEFAULT_EN = JSON.stringify({ defaultVariant: { lang: "en", variant: "standard" } });

/** Headings, an orphan subheading and a heading without German text. */
async function outlined(): Promise<string> {
  const base = await read(SMALL);
  const block = (id: string, kind: string, lang: string, text: string) => ({
    id,
    kind,
    translations: [{ lang, variant: "standard", text }],
  });
  return JSON.stringify({
    ...base,
    id: "gliederung",
    variants: [base.variants[0], { ...base.variants[0], lang: "en", title: "Outline" }],
    structure: [
      block("s0", "subheading", "de", "Vorspann"),
      block("h1", "heading", "de", "Erster Teil"),
      block("s1", "subheading", "de", "Unterpunkt"),
      block("v1", "verse", "de", "Amen."),
      block("h2", "heading", "en", "Only English"),
    ],
  });
}

const textTop = (app: Parameters<typeof frames>[0]) => frames(app).find((f) => f.id === "prayer-text")!.y;

describe("content sidebar", () => {
  test("groups, orphans, untitled, expand all; the open state survives a new block", async () => {
    const { app } = await openExamples(open, {}, { "gliederung.json": await outlined() });
    await openPrayer(app, "gliederung");
    await app.press("role:button[Expand content sidebar]");
    expect(app.shows("role:button[Vorspann]")).toBe(true);
    expect(app.shows("role:button[Untitled]")).toBe(true);
    if (app.shows("role:button[Collapse all]")) await app.press("role:button[Collapse all]");
    expect(app.shows("role:button[Unterpunkt]")).toBe(false);
    await app.press("role:button[Expand all]");
    expect(app.shows("role:button[Unterpunkt]")).toBe(true);
    await app.press("role:button[Collapse all]");
    await app.press("role:button[Expand heading]");
    expect(app.shows("role:button[Unterpunkt]")).toBe(true);
    await app.press("id:add-block");
    await app.wait(200);
    expect(app.shows("role:button[Unterpunkt]")).toBe(true);
    await app.press("role:button[Collapse heading]");
    expect(app.shows("role:button[Unterpunkt]")).toBe(false);
  });

  test("an entry scrolls its Block into view", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, LONG);
    await app.press("role:button[Expand content sidebar]");
    if (app.shows("role:button[Expand all]")) await app.press("role:button[Expand all]");
    const headings = (await read(LONG)).structure.filter((b: { kind: string }) => /heading/.test(b.kind));
    const target = headings.at(-1);
    const label = target.translations[0].text.trim();
    // Several headings read "Theotokion": take the last, as `target` is.
    const entry = `id:outline >> role:button[${label}]`;
    await app.press(`${entry} >> nth=${app.count(entry) - 1}`);
    await app.wait(600);
    const all = frames(app);
    const view = all.find((f) => f.id === "prayer-text")!;
    const cell = all.find((f) => f.id.startsWith(`cell:${target.id}:`))!;
    expect(cell.y).toBeGreaterThanOrEqual(view.y - 2);
    expect(cell.y).toBeLessThan(view.y + view.height);
  });
});

describe("per Prayer, while the app runs", () => {
  test("scroll position and find come back", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, LONG);
    const start = textTop(app);
    await app.scroll("id:prayer-text", 900);
    await app.wait(300);
    const scrolled = textTop(app);
    expect(scrolled).toBeLessThan(start - 500);
    await app.keyboard.press("mod+f");
    await fill(app, "id:find-input", "und");
    await app.wait(200);
    await openPrayer(app, SMALL);
    expect(app.shows("id:find-panel")).toBe(false);
    await openPrayer(app, LONG);
    await app.wait(400);
    expect(app.value("id:find-input")).toBe("und");
  });

  test("scroll position comes back without find", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, LONG);
    const start = textTop(app);
    await app.scroll("id:prayer-text", 900);
    await app.wait(300);
    const scrolled = textTop(app);
    await openPrayer(app, SMALL);
    await openPrayer(app, LONG);
    await app.wait(500);
    expect(textTop(app)).toBeLessThan(start - 500);
    expect(Math.abs(textTop(app) - scrolled)).toBeLessThan(250);
  });

  test("the filled chip jumps to the next empty Block", async () => {
    const { app } = await openExamples(open, { height: 500 });
    await openPrayer(app, ID);
    await app.press("id:add-column");
    await app.press("text:en / standard");
    await app.press("id:add-block");
    await app.wait(300);
    await app.scroll("id:prayer-text", -100000);
    await app.wait(300);
    const start = textTop(app);
    await app.press("id:fill:de::standard");
    await app.wait(500);
    expect(textTop(app)).toBeLessThan(start - 200);
  });

  test("pressing the open Prayer again keeps the draft", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, SMALL);
    await app.press("id:add-block");
    await openPrayer(app, SMALL);
    expect(app.shows("text:Unsaved")).toBe(true);
    expect(app.shows("Unsaved changes")).toBe(false);
  });
});

describe("validation and saving", () => {
  test("the draft is validated shortly after an edit", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, SMALL);
    expect(app.shows("id:issues")).toBe(false);
    await app.press("role:button[Prayer settings]");
    // A file name no file may have: an emptied field would not be written at all.
    await fill(app, "id:field-id", "a/b");
    await app.submit("id:field-id");
    await app.press("role:button[Close]");
    await app.wait(900);
    expect(app.shows("id:issues")).toBe(true);
  });

  test("Save keeps the shown columns", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("id:add-column");
    await app.press("text:en / standard");
    await app.press("id:add-block");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect(app.shows("id:chip:en::standard")).toBe(true);
  });

  test("another Library resets the session", async () => {
    const second = await copyLibrary();
    let picks = 0;
    const first = await copyLibrary();
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => (picks++ === 0 ? first : second) } },
    });
    await openPrayer(app, SMALL);
    await app.press("id:add-block");
    await app.press("role:button[Library menu]");
    await app.press("text:Open library…");
    await app.press("id:discard-all");
    await app.waitFor("text:Select a prayer.");
    expect(app.shows("id:dirty-dot")).toBe(false);
  });

  test("a toast's Undo goes with its Library", async () => {
    const second = await copyLibrary();
    let picks = 0;
    const first = await copyLibrary();
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => (picks++ === 0 ? first : second) } },
    });
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("text:Remove >> nth=1");
    await app.waitFor("id:toast-action");
    await app.press("role:button[Close]");
    await app.press("role:button[Library menu]");
    await app.press("text:Open library…");
    await app.press("id:discard-all");
    await app.waitFor("text:Select a prayer.");
    await app.waitUntil(() => !app.shows("id:toast-action"), { timeout: 3000 });
  });
});

describe("columns and languages", () => {
  test("the first column is the primary one: its title heads the Prayer", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    const english = (await read(ID)).variants.find((v: { lang: string }) => v.lang === "en").title;
    expect(app.shows(english)).toBe(false);
    await app.press("id:chip:de::standard");
    await app.press("text:en / standard >> nth=0");
    await app.wait(100);
    expect(app.shows(english)).toBe(true);
  });

  test("the Library's default variant leads columns and export", async () => {
    const { app } = await openExamples(open, {}, { "manifest.json": DEFAULT_EN });
    await openPrayer(app, ID);
    expect(app.shows("id:chip:en::standard")).toBe(true);
    await app.press("role:button[Export]");
    expect(app.texts("id:export-language").join(" ")).toContain("en / standard");
  });

  test("an empty Library has no default language to pick", async () => {
    const empty = scratchDir("empty");
    await mkdir(empty, { recursive: true });
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 840,
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => empty } },
    });
    await app.press("role:button[Open library…]");
    await app.waitFor("role:button[Library menu]");
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    // Any language can be the default, also before there is a Prayer.
    expect(app.shows("None")).toBe(true);
  });

  test("Undo after the language was added again: the empty one gives way, a written one is asked about", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    const english = JSON.stringify((await prayerOnDisk(dir, ID)).structure);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("text:Remove >> nth=1");
    await app.waitFor("en / standard removed");
    await app.press("id:add-translation");
    await app.type("id:new-translation-code", "en");
    await app.press("id:add-translation-confirm");
    await app.press("id:toast-action");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect(JSON.stringify((await prayerOnDisk(dir, ID)).structure)).toBe(english);
  });

  test("a changed variant keeps the column; a removed language goes with its text, or comes back by Undo", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("id:add-column");
    await app.press("text:en / standard");
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:language:0");
    await fill(app, "label:Edition", "neu");
    await app.submit("label:Edition");
    await app.wait(100);
    await app.press("role:button[Close]");
    // In its place: the first column stays the first.
    expect(app.layout("id:chip:de::neu")!.x).toBeLessThan(app.layout("id:chip:en::standard")!.x);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("text:Remove >> nth=1");
    await app.waitFor("en / standard removed");
    await app.press("id:toast-action");
    await app.waitFor("id:language:1");
    await app.press("text:Remove >> nth=1");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Saved");
    const saved = await prayerOnDisk(dir, ID);
    expect(saved.variants).toHaveLength(1);
    expect(JSON.stringify(saved.structure).includes('"lang":"en"')).toBe(false);
  });
});

describe("kinds", () => {
  test("Prayer settings → Kinds has name and speakers only; the style is in the Library's kind styles", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.press("text:Kinds");
    await app.press("id:kind:verse");
    expect(app.shows("Style in the whole Library")).toBe(false);
    for (const label of ["Size", "Color", "Align", "Bold", "Italic", "Colored first letter", "Show dot"]) {
      expect(app.shows(label)).toBe(false);
    }
    expect(app.shows("Renaming applies to every prayer and template in the library")).toBe(false);
    expect(app.shows("role:button[Delete]")).toBe(false);
    await app.press("role:button[Close]");
    await app.press("role:button[Kind styles]");
    await app.press("id:style:verse");
    for (const label of ["Size", "Color", "Align", "Bold", "Italic", "Colored first letter", "Show dot"]) {
      expect(app.shows(label)).toBe(true);
    }
  });
});

describe("find and export", () => {
  test("Enter and Shift+Enter step through the matches", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.keyboard.press("mod+f");
    await fill(app, "id:find-input", "Christus");
    await app.wait(300);
    const total = app.texts().find((t) => /^1 \/ \d+$/.test(t))!.split("/")[1]!.trim();
    await app.keyboard.press("enter");
    expect(app.shows(`2 / ${total}`)).toBe(true);
    await app.keyboard.press("enter");
    expect(app.shows(`3 / ${total}`)).toBe(true);
    await app.keyboard.press("shift+enter");
    expect(app.shows(`2 / ${total}`)).toBe(true);
    await app.keyboard.press("shift+enter");
    expect(app.shows(`1 / ${total}`)).toBe(true);
    // In the Replace field Enter steps on as well; it replaces nothing.
    // The shortcut opens the field with the focus in it (the button does not).
    await app.keyboard.press("mod+alt+f");
    await app.wait(300);
    await app.keyboard.press("enter");
    expect(app.shows(`2 / ${total}`)).toBe(true);
    await app.keyboard.press("shift+enter");
    expect(app.shows(`1 / ${total}`)).toBe(true);
    expect(app.shows("text:Unsaved")).toBe(false);
  });

  test("HTML: the speaker options reach the file", async () => {
    const out = scratchDir("html-speakers");
    await mkdir(out, { recursive: true });
    let n = 0;
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.saveFile": () => `${out}/${++n}.html` } },
    });
    await openPrayer(app, ID);
    const write = async (choose: string[]) => {
      await app.press("role:button[Export]");
      // The format is remembered from the second time on.
      if (!app.shows("Web page (HTML)")) {
        await app.press("id:export-format");
        await app.press("text:Web page (HTML)");
      }
      for (const radio of choose) await app.press(`role:radio[${radio}]`);
      await app.press("id:run-export");
      await app.waitFor("Exported");
      return readFile(`${out}/${n}.html`, "utf8");
    };
    expect(await write([])).toContain("Priester");
    const short = await write(["Short"]);
    expect(short).toContain('data-role="speaker">P');
    expect(short).not.toContain("Priester");
    expect(await write(["Off"])).not.toContain("data-speaker");
  });

  test("the speaker wording and its example follow the choices", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Export]");
    await app.press("id:export-format");
    await app.press("text:Web page (HTML)");
    expect(app.shows("text:Speaker written as")).toBe(true);
    expect(app.shows("text:Between speaker and text")).toBe(true);
    const example = () => app.texts("id:export-speaker-example").join("");
    expect(example()).toBe("Priester: Let us pray…");
    await app.press("role:radio[Short]");
    expect(example()).toBe("P: Let us pray…");
    await app.press("role:radio[.]");
    expect(example()).toBe("P. Let us pray…");
  });

  test("a failed export says so and keeps the dialog open", async () => {
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.saveFile": () => `${APP}/target` } },
    });
    await openPrayer(app, SMALL);
    await app.press("role:button[Export]");
    await app.press("id:run-export");
    await app.waitFor("Export failed");
    expect(app.shows("id:run-export")).toBe(true);
  });
});

// The tests here replace the system dialogs, so only the real app would miss a grant
// or a filter the dialog refuses.
describe("what the real dialogs need", () => {
  test("the save dialog gets no wildcard filter, which nsh refuses", async () => {
    let extensions: string[] = [];
    const { app } = await openExamples(open, {
      modules: {
        "nsh/desktop": {
          "FileDialog.saveFile": (options: { filters: { extensions: string[] }[] }) => {
            extensions = options.filters.flatMap((filter) => filter.extensions);
            return null;
          },
        },
      },
    });
    await openPrayer(app, SMALL);
    await app.press("role:button[Export]");
    await app.press("id:run-export");
    // The dialog opens once the file is made.
    await app.waitUntil(() => extensions.length > 0);
    expect(extensions.length).toBeGreaterThan(0);
    expect(extensions).not.toContain("*");
  });

  test("folder and file dialogs and the releases link are granted", async () => {
    const { capabilities } = JSON.parse(await readFile(`${APP}/nsh.json`, "utf8"));
    expect(capabilities.picker).toBe(true);
    expect(capabilities.openUrl.schemes).toContain("https");
  });
});
