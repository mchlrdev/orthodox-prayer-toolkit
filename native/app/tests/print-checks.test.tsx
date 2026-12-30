/** The print view's problems, and what happens to a layout when its Prayer changes outside. */
import { describe, expect, open, test, type App } from "nsh/test";
import { readFile, unlink, writeFile } from "fs/promises";
import { EXAMPLES, fill, frames, onDisk, openExamples, openPrayer, prayerOnDisk } from "./helpers";

const ID = "ostergebete";
const LAYOUT = `${ID}.layout.json`;
/** One red pixel: soft at any size. */
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpEzAAAAABJRU5ErkJggg==";

type Prayer = {
  variants: { lang: string; variant: string; title: string; license?: string; source?: string }[];
  structure: { id: string; translations: { lang: string; variant: string; text?: string; lines?: string[] }[] }[];
};

const example = async () => JSON.parse(await readFile(`${EXAMPLES}/${ID}.json`, "utf8")) as Prayer;
const layout = (edition: Record<string, unknown>) =>
  JSON.stringify({ formatVersion: 1, editions: [{ id: "main", name: "Main", ...edition }] });

async function openPages(extra: Record<string, string> = {}) {
  const opened = await openExamples(open, {}, extra);
  await openPrayer(opened.app, ID);
  await opened.app.press("role:radio[Pages]");
  await opened.app.waitFor("id:page:1");
  await opened.app.press("role:button[Expand content sidebar]");
  await opened.app.waitFor("id:print-pane");
  await opened.app.wait(200);
  return opened;
}

const status = (app: App): string => app.texts("id:print-status").join(" ");
const paneText = (app: App): string => app.texts("id:print-pane").join(" ");

/** Opens the problems list and presses one. */
async function pressProblem(app: App, text: string) {
  await app.press("id:print-problems");
  await app.press(`role:button[${text}]`);
  await app.wait(400);
}

describe("problems", () => {
  test("a third language on screen is named as not printed", async () => {
    const prayer = await example();
    const third = { ...prayer.variants[0]!, lang: "la", variant: "standard" };
    const drei = { ...prayer, id: "drei", variants: [...prayer.variants, third] };
    const { app } = await openExamples(open, {}, { "drei.json": JSON.stringify(drei) });
    await openPrayer(app, "drei");
    await app.press("id:add-column");
    await app.press("text:Show all");
    await app.press("role:radio[Pages]");
    await app.waitFor("id:page:1");
    await app.press("id:print-problems");
    expect(app.shows("la / standard is not printed: pages hold two languages")).toBe(true);
  });

  test("margins that leave no room set no book, and lead to the margins", async () => {
    const page = { format: "custom", width: 50, height: 50, marginInside: 60, marginOutside: 60, marginTop: 60, marginBottom: 60 };
    const { app } = await openPages({ [LAYOUT]: layout({ page }) });
    expect(status(app)).toBe("1 page");
    // Closed, the problem opens it.
    await app.press("id:section:Page");
    expect(app.shows("label:Inside")).toBe(false);
    await pressProblem(app, "Pages could not be set: the page size and margins leave no room for the text");
    expect(app.shows("label:Inside")).toBe(true);

    // With room again the book is back.
    await app.press("role:button[Edition menu]");
    await app.press("text:Reset the look");
    await app.wait(500);
    expect(status(app)).toBe("2 pages");
    expect(app.shows("id:print-problems")).toBe(false);
  });

  test("characters without a font are named and lead to the languages", async () => {
    const prayer = await example();
    prayer.structure[0]!.translations.find((t) => t.lang === "de")!.lines = ["a \u{0378}"];
    const { app, dir } = await openPages({ [`${ID}.json`]: JSON.stringify(prayer) });
    await app.press("id:section:Text");
    await pressProblem(app, "Some text has no print font: “\u{0378}” (U+0378)");
    expect(paneText(app)).toContain("de size");
    // Gone from the text, gone from the list.
    await writeFile(`${dir}/${ID}.json`, JSON.stringify(await example()));
    await app.wait(2000);
    expect(app.shows("id:print-problems")).toBe(false);
  });

  test("a soft picture, a hidden title and a narrow spine lead to the cover's sides", async () => {
    const cover = { mode: "separate", background: "base", titleColor: "base", frontImage: { name: "a.png", data: PIXEL } };
    const { app } = await openPages({ [LAYOUT]: layout({ cover }) });
    await app.press("id:print-problems");
    const listed = app.texts().join(" ");
    expect(listed).toContain("Front cover image may print soft (");
    expect(listed).toContain("Cover title is hard to read");
    expect(listed).toContain("Spine too narrow for the title");
    await app.press("role:button[Spine too narrow for the title]");
    await app.wait(400);
    expect(paneText(app)).toContain("Spine");
    await pressProblem(app, "Cover title is hard to read");
    expect(paneText(app)).toContain("Front");
  });
});

describe("pages and settings", () => {
  test("the contents page has its title", async () => {
    const { app } = await openPages({ [LAYOUT]: layout({ page: { contents: true, contentsTitle: "Inhalt" } }) });
    expect(status(app)).toBe("3 pages");
    expect(app.shows("id:print-problems")).toBe(false);
  });

  test("the Book tab has its sections in order, with a quiet help mark beside Page header", async () => {
    const { app } = await openPages();
    const pane = frames(app).filter((f) => f.id.startsWith("section:")).map((f) => f.id.slice("section:".length));
    expect(pane).toEqual([
      "Page",
      "Text",
      "Colors",
      "Header & page numbers",
      "Title, contents & page count",
      "Cover",
      "Print shop",
    ]);
    expect(app.shows("role:button[Help: The prayer's title at the top of every page after its first]")).toBe(true);
  });

  test("the Selection tab is always there and picks any Kind from its dropdown", async () => {
    const { app } = await openPages();
    await app.press("id:print-tab:selection");
    await app.wait(300);
    expect(app.shows("id:selection-tab")).toBe(true);
    await app.press("text:Choose a Kind");
    await app.wait(200);
    await app.press("text:Heading");
    await app.wait(300);
    expect(paneText(app)).toContain("All headings");
    expect(app.shows("label:Weight")).toBe(true);
    // The look of the Title, Speaker and Note are offered too.
    await app.press("text:Heading");
    await app.wait(200);
    await app.press("text:Speaker");
    await app.wait(300);
    expect(paneText(app)).toContain("Speaker");
  });

  test("the Book tab has no shortcut rows; the Selection dropdown lists them first", async () => {
    const { app } = await openPages();
    // No shortcuts under Book: the looks are chosen in Selection's dropdown.
    expect(paneText(app)).not.toContain("Prayer title");
    expect(paneText(app)).not.toContain("Speaker");
    await app.press("id:print-tab:selection");
    await app.wait(200);
    await app.press("text:Choose a Kind");
    await app.wait(200);
    const texts = app.texts();
    const at = (name: string) => texts.indexOf(name);
    // Title, Speaker and Note first, then the Kinds.
    expect(at("Prayer title")).toBeGreaterThan(-1);
    expect(at("Speaker")).toBeGreaterThan(at("Prayer title"));
    expect(at("Note")).toBeGreaterThan(at("Speaker"));
    expect(at("Heading")).toBeGreaterThan(at("Note"));
    await app.press("text:Speaker");
    await app.wait(300);
    // A Kind's settings stand under its name (speaker and note keep the cell's size).
    expect(paneText(app)).toContain("Speaker");
    expect(app.shows("label:Weight")).toBe(true);
  });

  test("of three languages shown the first two are printed", async () => {
    const prayer = await example();
    prayer.variants.push({ lang: "fr", variant: "standard", title: "Prières pascales", license: "unknown", source: "draft" });
    for (const block of prayer.structure) {
      const verse = block.translations[0]!.lines !== undefined;
      block.translations.push({ lang: "fr", variant: "standard", ...(verse ? { lines: ["Des mots"] } : { text: "Des mots" }) });
    }
    const { app } = await openExamples(open, {}, { [`${ID}.json`]: JSON.stringify(prayer) });
    await openPrayer(app, ID);
    // A Prayer opens with one column: the editor adds the other two.
    for (const name of ["en / standard", "fr / standard"]) {
      await app.press("id:add-column");
      await app.press(`text:${name}`);
      await app.wait(500);
    }
    await app.press("role:radio[Pages]");
    await app.waitFor("id:page:1");
    await app.wait(200);
    expect(app.shows("id:chip:fr::standard")).toBe(true);
    const columns = new Set(
      frames(app)
        .filter((f) => f.id.startsWith("block:"))
        .map((f) => f.id.split(":")[2]),
    );
    expect([...columns].sort()).toEqual(["0", "1"]);
  });
});

describe("the look of another prayer", () => {
  test("is offered as it is now, unsaved changes and all", async () => {
    const { app } = await openPages();
    await fill(app, "label:Inside", "30");
    await app.wait(700);
    // The other Prayer: the first has no layout file yet, only the unsaved one.
    await app.press("role:radio[Text]");
    await app.waitFor("id:prayer-text");
    await openPrayer(app, "tropar-prokopios");
    await app.press("role:radio[Pages]");
    await app.waitFor("id:page:1");
    if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await app.press("role:button[Edition menu]");
    await app.waitFor(`text:${ID}`);
    await app.press(`text:${ID}`);
    await app.wait(400);
    expect(app.value("label:Inside")).toBe("30 mm");
  });
});

describe("changed outside", () => {
  test("a Prayer file removed under an unsaved layout is asked about", async () => {
    const { app, dir } = await openPages();
    await fill(app, "label:Inside", "30");
    await app.wait(300);
    await unlink(`${dir}/${ID}.json`);
    await app.wait(2000);
    expect(app.shows("role:button[Save my version]")).toBe(true);
    // The only copy: asked on the button.
    await app.press("role:button[Discard my version]");
    await app.wait(400);
    await app.press("role:button[Discard for good]");
    await app.wait(800);
    // Given up: nothing is unsaved, and no layout file appears on its own.
    expect(app.shows("text:Unsaved")).toBe(false);
    await app.keyboard.press("mod+shift+s");
    await app.wait(500);
    expect(await onDisk(dir, LAYOUT)).toBe(null);
    expect(await onDisk(dir, `${ID}.json`)).toBe(null);
  });

  test("keeping it writes the Prayer and its layout again", async () => {
    const { app, dir } = await openPages();
    await fill(app, "label:Inside", "30");
    await app.wait(300);
    await unlink(`${dir}/${ID}.json`);
    await app.wait(2000);
    await app.press("role:button[Save my version]");
    await app.wait(800);
    expect((await prayerOnDisk(dir, ID)).id).toBe(ID);
    expect(JSON.parse((await onDisk(dir, LAYOUT))!).editions[0].page.marginInside).toBe(30);
  });

  test("a Prayer read from disk is a step of its own, over the margin made before it", async () => {
    const { app, dir } = await openPages();
    await fill(app, "label:Inside", "30");
    await app.wait(800);
    const prayer = await example();
    prayer.variants[0]!.title = "Von außen";
    await writeFile(`${dir}/${ID}.json`, JSON.stringify(prayer));
    await app.wait(2000);
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
    const step = async (keys: string) => {
      await app.keyboard.press(keys);
      await app.wait(500);
      return [app.shows("text:Von außen"), app.value("label:Inside")];
    };
    expect(app.shows("text:Von außen")).toBe(true);
    // The first press takes back what came from outside, the second the margin.
    expect(await step("mod+z")).toEqual([false, "30 mm"]);
    const [outside, inside] = await step("mod+z");
    expect([outside, inside === "30 mm"]).toEqual([false, false]);
    await step("mod+shift+z");
    expect(await step("mod+shift+z")).toEqual([true, "30 mm"]);
  });
});
