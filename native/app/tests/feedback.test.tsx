/** The owner's feedback of 30.12.: a Block's own print settings, and titles in the Library's language. */
import { describe, expect, open, test, type App } from "nsh/test";
import { fill, frames, onDisk, openExamples, openPrayer } from "./helpers";

const ID = "ostergebete";

const blocks = (app: App) => frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"));

async function pressBlock(app: App, id: string) {
  const at = frames(app).find((f) => f.id === id)!;
  const content = frames(app).find((f) => f.id === "print-pages")!;
  await app.press("id:print-pages", { position: { x: at.x - content.x + 20, y: at.y - content.y + at.height / 2 } });
  await app.wait(300);
}

describe("feedback", () => {
  test("a Block's override is its own, stays while off, and can go", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:radio[Pages]");
    await app.waitFor("id:page:1");
    await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await app.wait(200);
    const block = blocks(app)[1]!;
    const blockId = block.id.split(":")[1]!;
    await pressBlock(app, block.id);
    const saved = async () => {
      await app.press("id:save");
      await app.wait(700);
      const text = await onDisk(dir, `${ID}.layout.json`);
      return text ? JSON.parse(text).editions[0] : {};
    };

    await app.press("role:switch[Override this block]");
    await app.wait(300);
    await fill(app, "label:Size", "20");
    await app.wait(700);
    let edition = await saved();
    expect(edition.blocks).toEqual({ [blockId]: { size: 20, on: true } });
    expect(edition.kinds).toBe(undefined);

    await app.press("role:switch[Override this block]");
    edition = await saved();
    expect(edition.blocks).toEqual({ [blockId]: { size: 20, on: false } });
    expect(app.value("label:Size")).not.toContain("20");

    await app.press("role:switch[Override this block]");
    await app.wait(300);
    expect(app.value("label:Size")).toContain("20");
    await app.press("role:button[Reset to kind style]");
    expect((await saved()).blocks).toEqual({ [blockId]: { on: true } });

    await app.press("role:button[Delete override]");
    expect((await saved()).blocks).toBe(undefined);
  });

  test("another default language renames the lists at once, and the file is named too", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    expect(app.texts("id:file-name").join("")).toBe(`${ID}.json`);
    const before = app.texts("id:title").join("");
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await app.press("label:Default language");
    await app.press("text:en / standard");
    await app.press("role:button[Close]");
    await app.wait(100);
    expect(app.texts("id:title").join("")).not.toBe(before);
    expect(app.texts(`id:prayer:${ID}`).join(" ")).toContain(app.texts("id:title").join(""));
  });
});
