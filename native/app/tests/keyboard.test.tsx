/** What the mouse reaches, the keyboard reaches too. */
import { describe, expect, open, test } from "nsh/test";
import { frames, openExamples, openPrayer } from "./helpers";

const ID = "ostergebete";

describe("keyboard", () => {
  test("Shift+F10 opens a Prayer's menu, and the open Prayer has a button for it", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    // Tab from the filter: the new button, then the first row.
    await app.clear("id:filter");
    await app.keyboard.press("tab");
    await app.keyboard.press("tab");
    await app.keyboard.press("shift+f10");
    await app.waitFor("text:Save a copy…");
    await app.keyboard.press("escape");
    await app.press("id:row-menu");
    expect(app.shows("text:Delete…")).toBe(true);
  });

  test("Shift+F10 in the text opens the Block's menu", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    // A new Block takes the caret.
    await app.press("id:add-block");
    await app.wait(200);
    await app.keyboard.press("shift+f10");
    await app.wait(300);
    expect(app.shows("text:Kind")).toBe(true);
  });

  test("Shift+F10 on the pages opens the Block's menu", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    const block = frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"))[0]!;
    await app.press(`id:${block.id}`);
    await app.wait(200);
    await app.keyboard.press("shift+f10");
    await app.wait(300);
    expect(app.shows("text:Kind")).toBe(true);
  });
});
