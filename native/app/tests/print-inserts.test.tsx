/** Inserts on the pages: the Insert menu, pictures, picking, the keys and a drop. */
import { describe, expect, open, test, type App } from "nsh/test";
import { readFile } from "fs/promises";
import { APP, frames, onDisk, openExamples, openPrayer } from "./helpers";

const ID = "ostergebete";
const PICTURE = `${APP}/assets/icon.png`;

async function openPages(id = ID, extra: Record<string, string> = {}, pick: () => string | Promise<string> = () => PICTURE) {
  const opened = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFile": pick } } }, extra);
  await openPrayer(opened.app, id);
  await opened.app.press("role:button[Pages]");
  await opened.app.waitFor("id:page:1");
  await opened.app.press("role:button[Expand content sidebar]");
  await opened.app.waitFor("id:print-pane");
  await opened.app.wait(200);
  return opened;
}

const status = (app: App): string => app.texts("id:print-status").join(" ");
const paneText = (app: App): string => app.texts("id:print-pane").join(" ");
const insertsShown = (app: App) => frames(app).filter((f) => f.id.startsWith("insert:"));
const blocks = (app: App) => frames(app).filter((f) => /^block:(?!@)[^:]+:0$/.test(f.id));

async function insert(app: App, entry: "Page break" | "Blank page" | "Image…") {
  await app.press("id:print-insert");
  await app.press(`text:${entry}`);
  await app.wait(600);
}

type Insert = { id: string; type: string; after: string | null; name?: string; data?: string; placement?: string };

/** The saved layout's inserts. */
async function saved(app: App, dir: string): Promise<Insert[]> {
  if (app.shows("text:Unsaved")) {
    await app.press("id:save");
    await app.wait(500);
  }
  const text = await onDisk(dir, `${ID}.layout.json`);
  return text === null ? [] : ((JSON.parse(text) as { editions: { inserts?: Insert[] }[] }).editions[0]!.inserts ?? []);
}

describe("inserts", () => {
  test("a page break after the picked Block, picked on the pages, moved and removed", async () => {
    const { app, dir } = await openPages();
    expect(status(app)).toBe("2 pages");
    const second = blocks(app)[1]!;
    const blockId = second.id.split(":")[1]!;
    await app.press(`id:${second.id}`);
    await app.wait(300);
    await insert(app, "Page break");
    expect(status(app)).not.toBe("2 pages");
    expect(paneText(app)).toContain("This page break");
    expect(insertsShown(app).length).toBe(1);
    expect(await saved(app, dir)).toMatchObject([{ type: "pageBreak", after: blockId }]);

    // Picked on the pages, then moved past the next Block and removed in the pane
    // (the keys for it are in `print-typing.test.tsx`: they need a real host).
    await app.press(`id:${blocks(app)[0]!.id}`);
    await app.wait(300);
    await app.press(`id:${insertsShown(app)[0]!.id}`);
    await app.wait(300);
    expect(paneText(app)).toContain("Earlier");
    await app.press("role:button[Later]");
    await app.wait(400);
    const moved = await saved(app, dir);
    expect(moved[0]!.after).not.toBe(blockId);
    await app.press("role:button[Remove]");
    await app.wait(400);
    expect(insertsShown(app).length).toBe(0);
    expect(await saved(app, dir)).toEqual([]);
    expect(status(app)).toBe("2 pages");
  });

  test("a picture from a file: in the text, on a page of its own, removed", async () => {
    const { app, dir } = await openPages();
    await insert(app, "Image…");
    expect(paneText(app)).toContain("icon.png");
    expect(paneText(app)).toContain("Placement");
    expect(paneText(app)).toContain("px");
    expect(insertsShown(app).length).toBe(1);
    const [image] = await saved(app, dir);
    expect(image).toMatchObject({ type: "image", name: "icon.png" });
    expect(image!.data!.startsWith("data:image/png;base64,")).toBe(true);

    const pages = status(app);
    await app.press("text:In the text");
    await app.press("text:Own page");
    await app.wait(600);
    expect(status(app)).not.toBe(pages);
    expect((await saved(app, dir))[0]!.placement).toBe("page");

    await app.press("text:Remove");
    await app.wait(400);
    expect(insertsShown(app).length).toBe(0);
    expect(await saved(app, dir)).toEqual([]);
  });

  // Round 13b: what was chosen for one Prayer never lands in another.
  test("a picture picked, then another Prayer opened before it is read: nothing is added, and it is said", async () => {
    let answer: ((path: string) => void) | null = null;
    const held = () => new Promise<string>((resolve) => (answer = resolve));
    const { app, dir } = await openPages(ID, {}, held);
    await insert(app, "Image…");
    await app.waitUntil(() => answer !== null);
    await app.press("role:button[Expand library sidebar]");
    await app.press("text:Dankgebete nach der heiligen Kommunion");
    await app.wait(600);
    answer!(PICTURE);
    await app.waitFor("text:Picture not added");
    expect(app.texts().join(" ")).toContain("Another Prayer is open.");
    expect(insertsShown(app).length).toBe(0);
    expect(app.shows("text:Unsaved")).toBe(false);
    expect(await onDisk(dir, `${ID}.layout.json`)).toBe(null);
  });

  test("a blank page, and a picture dropped on the pages", async () => {
    const { app, dir } = await openPages();
    await insert(app, "Blank page");
    expect((await saved(app, dir)).map((i) => i.type)).toEqual(["blankPage"]);
    await app.press("role:button[Remove]");
    await app.wait(400);

    await app.dropFiles("id:print-drop", [`file://${PICTURE}`]);
    await app.wait(800);
    const [image] = await saved(app, dir);
    expect(image).toMatchObject({ type: "image", name: "icon.png" });
    // After a Block in view above the drop, not at the end of the Prayer.
    expect(typeof image!.after).toBe("string");
  });

  test("an insert added far from the view is brought into it", async () => {
    const long = await readFile(`${APP}/../../packages/app/tests/fixtures/perf/lorem-300.json`, "utf8");
    const { app } = await openPages("lorem-300", { "lorem-300.json": long });
    await app.wait(1000);
    // Nothing picked: it goes to the end of the Prayer.
    await insert(app, "Page break");
    await app.wait(600);
    const mark = insertsShown(app)[0]!;
    expect(mark.y > 0 && mark.y < 840).toBe(true);
  });
});
