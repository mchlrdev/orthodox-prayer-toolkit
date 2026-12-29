/**
 * The text surface inside the app. Needs the platform's own input and a
 * throwaway copy of the examples (skipped without one):
 *   cp -R ../../examples /tmp/lib && PRAYER_TOOLKIT_LIBRARY=/tmp/lib \
 *     nsh test tests/editor.test.tsx --target macos --headless
 */
import { expect, open, test, type App } from "nsh/test";
import { readFile } from "fs/promises";
import { APP, frames, still } from "./helpers";

const ID = "ostergebete";
const run = process.env.PRAYER_TOOLKIT_LIBRARY ? test : test.skip;
const OUT = `${APP}/.nsh/shots`;
const SEEN = { "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }) };

async function openPrayer() {
  const dir = process.env.PRAYER_TOOLKIT_LIBRARY;
  if (!dir) throw new Error("set PRAYER_TOOLKIT_LIBRARY to a copy of examples");
  const app = await open("../App.tsx", { width: 1280, height: 840, colorScheme: "light", storage: SEEN });
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await app.press(`id:prayer:${ID}`);
  await app.waitFor("role:button[Prayer settings]");
  await still(app);
  return { app, dir };
}

const cells = (app: App) => frames(app).filter((f) => f.id.startsWith("cell:"));

/** A press on the text, placed inside the cell `id` (dx, dy from its corner). */
async function pressCell(app: App, id: string, dx: number, dy: number) {
  const all = frames(app);
  const text = all.find((f) => f.id === "prayer-text")!;
  const cell = all.find((f) => f.id === id)!;
  await app.press("id:prayer-text", { position: { x: cell.x - text.x + dx, y: cell.y - text.y + dy } });
  await app.wait(100);
}

async function keys(app: App, ...list: string[]) {
  for (const k of list) await app.keyboard.press(k);
}

run("type, split, merge, undo, clipboard, save", async () => {
  const { app, dir } = await openPrayer();
  const saved = async () => readFile(`${dir}/${ID}.json`, "utf8");

  await app.screenshot(`${OUT}/editor-open.png`);
  const first = cells(app)[0]!;
  const blocks = async () => (JSON.parse(await saved()) as { structure: unknown[] }).structure.length;
  const count = await blocks();
  const save = async () => {
    await app.press("id:save");
    await app.waitUntil(() => !app.shows("text:Unsaved"), { timeout: 10_000 });
  };
  // Home and End scroll on a Mac, as today: the line's end is Cmd+Right.
  const caretAtLineEnd = async () => {
    // The first row: merging may keep the other Block's id.
    await pressCell(app, cells(app)[0]!.id, first.width / 2, 20);
    await keys(app, "mod+right");
  };

  await caretAtLineEnd();
  // The line is full, so "qq" wraps and stands before the next word.
  await keys(app, "space", "q", "q");
  await app.screenshot(`${OUT}/editor-typed.png`);
  await save();
  expect((await saved()).includes("qqAmen")).toBe(true);

  // Split at the end of the line, save, merge again.
  await app.wait(600);
  await caretAtLineEnd();
  await keys(app, "enter");
  await app.wait(400);
  await save();
  expect(await blocks()).toBe(count + 1);
  await app.wait(600);
  await pressCell(app, cells(app)[1]!.id, 4, 20);
  await keys(app, "mod+left", "backspace");
  await app.wait(400);
  await save();
  expect(await blocks()).toBe(count);

  await app.wait(600);
  await pressCell(app, cells(app)[0]!.id, first.width / 2, 20);
  await keys(app, "mod+a", "mod+c");
  await app.wait(200);
  const copied = app.clipboard() ?? "";
  console.log("copied", JSON.stringify(copied));
  expect(copied.includes("qqAmen")).toBe(true);

  const times = async () => (await saved()).split("qqAmen").length - 1;
  const before = await times();
  await keys(app, "right", "mod+v");
  await app.wait(700);
  await save();
  expect(await times()).toBe(before * 2);

  await keys(app, "mod+z");
  await app.wait(500);
  await save();
  expect(await times()).toBe(before);
}, 120000);

run("double and triple click, context menu", async () => {
  const { app } = await openPrayer();
  const first = cells(app)[0]!;
  const copy = async () => {
    await keys(app, "mod+c");
    await app.wait(150);
    return app.clipboard() ?? "";
  };
  // Inside the first word of the first line.
  const x = 70;
  const y = 18;

  await pressCell(app, first.id, x, y);
  await app.wait(600);
  await pressCell(app, first.id, x, y);
  await pressCell(app, first.id, x, y);
  const word = await copy();
  console.log("double", JSON.stringify(word));

  await app.wait(600);
  await pressCell(app, first.id, x, y);
  await pressCell(app, first.id, x, y);
  await pressCell(app, first.id, x, y);
  const paragraph = await copy();
  console.log("triple", JSON.stringify(paragraph));
  expect(paragraph.length > word.length).toBe(true);

  await app.hover(`id:${first.id}`);
  await app.wait(200);
  await app.rightClick(`id:${first.id}`);
  await app.wait(400);
  await app.screenshot(`${OUT}/editor-menu.png`);
  await app.press("text:Copy");
  await app.wait(400);
  console.log("menu copy", JSON.stringify(app.clipboard()));
  expect(app.clipboard()).toBe(paragraph);

}, 120000);

// The system's dictionary (German column); macOS only, as the whole file.
run("a misspelled word offers proposals in the context menu", async () => {
  const { app } = await openPrayer();
  await app.press("id:add-block");
  await app.wait(600);
  // One word over more than half the line: a right click lands in the middle.
  await keys(app, ..."wroot".repeat(14), "space");
  // Checked once typing stopped; the first answer starts the system's server.
  await app.wait(3000);
  const added = cells(app).at(-1)!;
  await app.rightClick(`id:${added.id}`);
  await app.wait(500);
  await app.screenshot(`${OUT}/editor-spelling.png`);
  await app.waitFor("text:Learn Spelling");
}, 120000);
