/** The cover: a sheet of its own or the first and last page, picked and set in the pane. */
import { describe, expect, open, test, type App } from "nsh/test";
import { APP, frames, onDisk, openExamples, openPrayer } from "./helpers";

const ID = "ostergebete";
const PICTURE = `${APP}/assets/icon.png`;

/** `saved`: collects what the save dialog was asked to save as. */
async function openPages(saved: string[] = []) {
  const opened = await openExamples(open, {
    modules: {
      "nsh/desktop": {
        "FileDialog.openFile": () => PICTURE,
        "FileDialog.saveFile": (options: { fileName?: string }) => {
          saved.push(options.fileName ?? "");
          return null;
        },
      },
    },
  });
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
const sides = (app: App) => frames(app).filter((f) => f.id.startsWith("cover:"));

async function choose(app: App, mode: "none" | "separate" | "pages") {
  await app.press(`id:cover-mode:${mode}`);
  await app.wait(800);
}

type Cover = { mode?: string; subtitle?: string; spine?: string; frontImage?: { name: string; data: string } };

/** The saved layout's cover. */
async function saved(app: App, dir: string): Promise<Cover | undefined> {
  await app.wait(300);
  if (app.shows("text:Unsaved")) {
    await app.press("id:save");
    await app.wait(500);
  }
  const text = await onDisk(dir, `${ID}.layout.json`);
  return text === null ? undefined : (JSON.parse(text) as { editions: { cover?: Cover }[] }).editions[0]!.cover;
}

describe("cover", () => {
  test("a separate sheet stands above the pages; a side is picked and set", async () => {
    const { app, dir } = await openPages();
    expect(app.shows("id:cover-sheet")).toBe(false);
    await choose(app, "separate");
    await app.waitFor("id:cover-sheet");
    // It stands at the top of the view, not above it.
    expect(frames(app).find((f) => f.id === "cover-sheet")!.y).toBeGreaterThan(0);
    expect(status(app)).toBe("2 pages");
    expect(sides(app).map((s) => s.id).sort()).toEqual(["cover:back", "cover:front", "cover:spine"]);
    expect(app.texts("id:spine-width").join()).toContain("0.1 mm for 2 pages");
    // A spine of a tenth of a millimetre takes no title.
    expect(app.texts("id:print-problems").join()).toContain("1 problem");
    await app.press("id:print-problems");
    await app.press("text:Spine too narrow for the title");
    await app.wait(400);
    expect(paneText(app)).toContain("Spine title");
    await app.press("text:From the page count");
    await app.press("text:Fixed");
    await app.wait(600);
    expect(app.shows("id:print-problems")).toBe(false);
    expect((await saved(app, dir))!.spine).toBe("fixed");

    await app.press("id:cover:front");
    await app.wait(400);
    expect(paneText(app)).toContain("Front cover");
    await app.press("role:button[Add image]");
    await app.wait(800);
    expect(paneText(app)).toContain("icon.png");
    expect(paneText(app)).toContain("Placement");
    const cover = await saved(app, dir);
    expect(cover).toMatchObject({ mode: "separate", frontImage: { name: "icon.png" } });

    await app.press("id:print-tab:book");
    await app.wait(300);
    await choose(app, "none");
    expect(app.shows("id:cover-sheet")).toBe(false);
  });

  test("Book → Cover offers the sides as shortcuts, and one opened has a way back", async () => {
    const { app } = await openPages();
    await choose(app, "separate");
    expect(paneText(app)).toContain("Edit on cover");
    await app.press("id:edit-cover:front");
    await app.wait(400);
    expect(app.shows("id:cover-selection")).toBe(true);
    expect(paneText(app)).toContain("Front cover");
    await app.press("id:selection-back");
    await app.wait(300);
    expect(app.shows("id:cover-selection")).toBe(false);
    expect(paneText(app)).toContain("Edit on cover");
  });

  test("the first and last page: the book grows and those pages are its sides", async () => {
    const { app, dir } = await openPages();
    await choose(app, "pages");
    expect(status(app)).toBe("8 pages");
    expect(app.shows("id:cover-sheet")).toBe(false);
    await app.press("id:page:1");
    await app.wait(400);
    expect(paneText(app)).toContain("Title position");
    expect((await saved(app, dir))!.mode).toBe("pages");
    await app.press("id:print-tab:book");
    await app.wait(300);
    await choose(app, "none");
    expect(status(app)).toBe("2 pages");
    expect(await saved(app, dir)).toBeUndefined();
  });

  test("with a sheet, Export PDF offers the book and the cover", async () => {
    const names: string[] = [];
    const { app } = await openPages(names);
    await choose(app, "separate");
    await app.press("id:export-pdf");
    await app.press("text:Cover…");
    await app.wait(1500);
    await app.press("id:export-pdf");
    await app.press("text:Book…");
    await app.wait(1500);
    expect(names.length).toBe(2);
    expect(names[0]).toMatch(/ \(cover\)\.pdf$/);
    expect(names[1]).not.toContain("cover");
  });
});
