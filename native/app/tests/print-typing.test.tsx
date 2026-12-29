/**
 * Typing on the pages. Composition and dead keys are the model's
 * (`ext/prayer-editor/tests/pages.rs`): no test input reaches them here.
 * Needs the platform's own input, so it is skipped unless told the run has it:
 *   PRAYER_TOOLKIT_REAL_INPUT=1 nsh test tests/print-typing.test.tsx --target macos --headless
 * It makes its own copies; with PRAYER_TOOLKIT_LIBRARY set the app would open that one.
 */
import { expect, open, test, type App } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { APP, copyLibrary, EXAMPLES, frames, onDisk, still } from "./helpers";

const ID = "ostergebete";
const run = process.env.PRAYER_TOOLKIT_REAL_INPUT ? test : test.skip;
const OUT = `${APP}/.nsh/shots`;

/** The app on a copy of the examples, opened as a recent Library, on the pages. */
type Opening = { pages?: boolean; change?: (prayer: Prayer) => void; entry?: string };

async function openPages({ pages = true, change, entry = "../App.tsx" }: Opening = {}) {
  let extra: Record<string, string> = {};
  if (change) {
    const prayer = JSON.parse(await readFile(`${EXAMPLES}/${ID}.json`, "utf8")) as Prayer;
    change(prayer);
    extra = { [`${ID}.json`]: JSON.stringify(prayer) };
  }
  const dir = await copyLibrary(extra);
  const app = await open(entry, {
    width: 1280,
    height: 840,
    colorScheme: "light",
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.waitFor(`text:${dir.split("/").at(-1)}`, { timeout: 15_000 });
  await app.press(`text:${dir.split("/").at(-1)}`);
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await app.press(`id:prayer:${ID}`);
  await app.waitFor("role:button[Prayer settings]");
  await still(app);
  if (pages) await toPages(app);
  return { app, dir };
}

async function toPages(app: App) {
  await app.press("role:button[Pages]");
  await app.waitFor("id:page:1", { timeout: 10000 });
  await still(app);
}

type Prayer = { structure: { id: string; translations: { lang: string; text?: unknown; lines?: unknown[] }[] }[] };

async function saved(app: App, dir: string): Promise<Prayer> {
  // Typing is committed after a pause; then Save is there to press.
  await app.wait(500);
  if (app.shows("text:Unsaved")) {
    await app.press("id:save");
    await app.waitUntil(() => !app.shows("text:Unsaved"), { timeout: 10_000 });
  }
  return JSON.parse((await onDisk(dir, `${ID}.json`))!) as Prayer;
}

/** The text of a Block in a language, lines joined. */
function textOf(prayer: Prayer, index: number, lang = "de"): string {
  // An empty translation is left out of the file.
  const t = prayer.structure[index]!.translations.find((x) => x.lang === lang);
  if (!t) return "";
  const flat = (v: unknown): string =>
    typeof v === "string" ? v : Array.isArray(v) ? v.map((r) => (r as { v: string }).v).join("") : "";
  return t.lines ? t.lines.map(flat).join("\n") : flat(t.text);
}

/** The Blocks' first column on the pages, in reading order. */
const blocks = (app: App) => frames(app).filter((f) => /^block:(?!@)[^:]+:0$/.test(f.id));

/**
 * A press on the pages at dx/dy from the corner of the Block's lines. Pressed
 * on the Block: a position on the tall pages would scroll them first.
 */
async function pressIn(app: App, node: string, dx: number, dy: number) {
  await app.press(`id:${node}`, { position: { x: dx, y: dy } });
  await app.wait(150);
}

async function keys(app: App, ...list: string[]) {
  for (const k of list) await app.keyboard.press(k);
  await app.wait(100);
}

/** The caret to the start of a Block's first line (past its speaker label). */
async function caretAtStart(app: App, node: string) {
  const at = frames(app).find((f) => f.id === node)!;
  await pressIn(app, node, at.width / 2, 6);
  await keys(app, "mod+left");
}

run("typing on the pages, saved and undone", async () => {
  const { app, dir } = await openPages();
  const second = blocks(app)[1]!;
  const before = textOf(await saved(app, dir), 1);

  await caretAtStart(app, second.id);
  await app.screenshot(`${OUT}/print-caret.png`);
  await keys(app, "q", "q", "space");
  await app.wait(600);
  expect(app.shows("text:Unsaved")).toBe(true);
  await app.screenshot(`${OUT}/print-typed.png`);
  expect(textOf(await saved(app, dir), 1)).toBe(`qq ${before}`);
  expect(app.shows("text:Unsaved")).toBe(false);

  // The app's undo takes the typing back once it is committed.
  await app.wait(600);
  await keys(app, "mod+z");
  await app.wait(400);
  expect(textOf(await saved(app, dir), 1)).toBe(before);
});

/** A press into the second Block, pages or text; the caret to its start. */
async function intoSecond(app: App, pages: boolean) {
  if (pages) return caretAtStart(app, blocks(app)[1]!.id);
  const cell = frames(app).filter((f) => f.id.startsWith("cell:") && f.id.endsWith(":de::standard"))[1]!;
  const surface = frames(app).find((f) => f.id === "prayer-text")!;
  await app.press("id:prayer-text", { position: { x: cell.x - surface.x + 40, y: cell.y - surface.y + 10 } });
  await keys(app, "mod+left");
}

/** Past the pause after which typing is the session's, and its echo is drawn. */
const settle = (app: App) => app.wait(900);

for (const pages of [true, false]) {
  const where = pages ? "pages" : "text";
  /** The app, the caret at the start of the second Block, its text, and that Block's text as saved. */
  async function atSecond() {
    const { app, dir } = await openPages({ pages });
    const before = textOf(await saved(app, dir), 1);
    await intoSecond(app, pages);
    return { app, before, second: async () => textOf(await saved(app, dir), 1) };
  }
  /** Keys, each batch followed by the pause in which it lands. */
  const steps = async (app: App, ...batches: string[][]) => {
    for (const batch of batches) {
      await keys(app, ...batch);
      await settle(app);
    }
  };

  run(`Undo and Redo keep the caret, at what the step changed (${where})`, async () => {
    const { app, before, second } = await atSecond();
    await steps(app, ["q", "q"], ["mod+z"], ["w"]);
    expect(await second()).toBe(`w${before}`);
    await intoSecond(app, pages);
    await steps(app, ["r"], ["mod+z"], ["mod+shift+z"], ["s"]);
    expect(await second()).toBe(`rsw${before}`);
  });

  run(`Undo that removes the caret's Block leaves it before (${where})`, async () => {
    const { app, before, second } = await atSecond();
    await steps(app, ["mod+down", "enter"], ["mod+z"], ["e"]);
    expect(await second()).toBe(`${before}e`);
  });

  run(`Undo from another column goes back to the change (${where})`, async () => {
    const { app, before, second } = await atSecond();
    await steps(app, ["x"], ["tab"], ["mod+z"], ["y"]);
    expect(await second()).toBe(`y${before}`);
  });
}

for (const pages of [true, false]) {
  const where = pages ? "pages" : "text";
  run(`Find starts at the first hit from the caret on; Cmd+F again goes back to its field (${where})`, async () => {
    const zebra = (prayer: Prayer) => {
      for (const block of prayer.structure.slice(0, 2)) {
        const de = block.translations.find((t) => t.lang === "de")!;
        delete de.lines;
        de.text = "Zebra";
      }
    };
    const { app } = await openPages({ pages, change: zebra });
    await intoSecond(app, pages);
    await keys(app, "mod+f");
    await app.type("id:find-input", "Zebra");
    await app.waitUntil(() => app.texts("id:find-counter").join("") === "2 / 2");
    // With the bar open and the keys in the text, Cmd+F takes them back, the query selected.
    await intoSecond(app, pages);
    await keys(app, "mod+f", "q");
    expect(app.value("id:find-input")).toBe("q");
  });
}

/** A verse taller than the window, "Zebra" on its first and its last line. */
const tall = (prayer: Prayer) => {
  const lines = Array.from({ length: 70 }, (_, i) => (i === 0 || i === 69 ? "Zebra" : `Zeile ${i + 1}`));
  const de = prayer.structure[1]!.translations.find((t) => t.lang === "de")!;
  delete de.text;
  de.lines = lines;
};

for (const pages of [true, false]) {
  run(`the next hit in one tall Block is brought into view (${pages ? "pages" : "text"})`, async () => {
    let id = "";
    const { app } = await openPages({ pages, change: (prayer) => (tall(prayer), (id = prayer.structure[1]!.id)) });
    /** Where the tall Block begins, on the screen. */
    const top = () => frames(app).find((f) => f.id === (pages ? `block:${id}:0` : `cell:${id}:de::standard`))?.y ?? NaN;
    await keys(app, "mod+f");
    await app.type("label:Find", "Zebra");
    await app.wait(700);
    const first = top();
    await keys(app, "enter");
    await app.wait(900);
    // Far up: the hit is some 70 lines below the Block's start.
    expect(first - top()).toBeGreaterThan(600);
    await keys(app, "enter");
    await app.wait(900);
    expect(Math.abs(top() - first)).toBeLessThan(200);
  });
}

/** A verse of 70 lines with "Zebra" on the lines named. */
const zebras = (...at: number[]) => (prayer: Prayer) => {
  const de = prayer.structure[1]!.translations.find((t) => t.lang === "de")!;
  delete de.text;
  de.lines = Array.from({ length: 70 }, (_, i) => (at.includes(i) ? "Zebra" : `Zeile ${i + 1}`));
};

/** The keys into the text, by a press on its first Block (in view after a search for the top). */
const intoFirst = (app: App, pages: boolean) =>
  app.press(pages ? `id:${blocks(app)[0]!.id}` : `id:${frames(app).find((f) => f.id.startsWith("cell:") && f.id.endsWith(":de::standard"))!.id}`);

// Round 14, item 14: an Undo with nothing to take back leaves no wish to follow.
for (const pages of [true, false]) {
  run(`an Undo with nothing to undo does not give a later change from outside the caret (${pages ? "pages" : "text"})`, async () => {
    const { app, dir } = await openPages({ pages });
    await intoSecond(app, pages);
    await keys(app, "mod+z");
    const file = JSON.parse((await onDisk(dir, `${ID}.json`))!) as Prayer;
    const before = textOf(file, 1);
    const first = file.structure[0]!.translations.find((t) => t.lang === "de")!;
    delete first.lines;
    first.text = "von au\u00dfen";
    await writeFile(`${dir}/${ID}.json`, `${JSON.stringify(file, null, 2)}\n`);
    await app.wait(1500);
    await keys(app, "q");
    const after = await saved(app, dir);
    expect([textOf(after, 0), textOf(after, 1)]).toEqual(["von au\u00dfen", `q${before}`]);
  });
}

// Round 14, item 12: the view follows the search, never a change of the text.
for (const pages of [true, false]) {
  const where = pages ? "pages" : "text";
  /** The app with the tall verse, and where that begins on the screen. */
  async function tallVerse(...at: number[]) {
    let id = "";
    const { app, dir } = await openPages({
      pages,
      entry: "./crashed-entry.tsx",
      change: (prayer) => (zebras(...at)(prayer), (id = prayer.structure[1]!.id)),
    });
    const top = () => frames(app).find((f) => f.id === (pages ? `block:${id}:0` : `cell:${id}:de::standard`))?.y ?? NaN;
    return { app, dir, id, top };
  }
  const still = async (app: App, top: () => number, at: number) => {
    await app.wait(1200);
    expect(Math.abs(top() - at)).toBeLessThan(40);
  };

  run(`Find open: typing a screen away, a change from outside and an agent's edit leave the view (${where})`, async () => {
    const { app, dir, top } = await tallVerse(0);
    await keys(app, "mod+f");
    await app.type("id:find-input", "Zebra");
    await app.wait(700);
    const first = top();
    await intoFirst(app, pages);
    // To the first Block's end, on into the verse, and to its last line.
    await keys(app, "tab", "mod+down");
    await app.wait(900);
    const away = top();
    expect(first - away).toBeGreaterThan(600);

    const file = JSON.parse((await onDisk(dir, `${ID}.json`))!) as { description?: string };
    await writeFile(`${dir}/${ID}.json`, `${JSON.stringify({ ...file, description: "from outside" }, null, 2)}\n`);
    await still(app, top, away);
    await keys(app, "a");
    await keys(app, "backspace");
    await keys(app, "mod+shift+6");
    await still(app, top, away);
    await keys(app, "q");
    await still(app, top, away);
    await keys(app, "w");
    await still(app, top, away);

    // A press of the search brings the only hit back, each time.
    await keys(app, "mod+f");
    await keys(app, "enter");
    await app.wait(900);
    expect(Math.abs(top() - first)).toBeLessThan(200);
  });

  run(`Find open: Replace goes on, its Undo and Replace all stay (${where})`, async () => {
    const { app, top } = await tallVerse(0, 69);
    await keys(app, "mod+f");
    await app.press("role:button[Toggle replace]");
    await app.type("id:find-input", "Zebra");
    await app.type("id:replace-input", "Zebras");
    await app.wait(700);
    const first = top();
    // Enter in either field steps on.
    await keys(app, "enter");
    await app.wait(900);
    const last = top();
    expect(first - last).toBeGreaterThan(600);

    // The last line's hit is replaced: on to the first.
    await app.press("role:button[Replace]");
    await app.wait(900);
    expect(Math.abs(top() - first)).toBeLessThan(200);

    // Into the text; Undo goes to the line it gives back, and stays there.
    await intoFirst(app, pages);
    await keys(app, "mod+z");
    await app.wait(900);
    const undone = top();
    expect(first - undone).toBeGreaterThan(600);
    await still(app, top, undone);

    await app.press("role:button[Replace all]");
    await app.wait(400);
    await app.press("role:button[Replace all] >> nth=1");
    await still(app, top, undone);
  });
}

// Round 15, item 10: Undo and Redo from outside the text (the Edit menu goes this way) show their place.
for (const pages of [true, false]) {
  run(`Undo and Redo with the keys elsewhere bring the change into view (${pages ? "pages" : "text"})`, async () => {
    let id = "";
    const { app } = await openPages({
      pages,
      entry: "./crashed-entry.tsx",
      change: (prayer) => (zebras()(prayer), (id = prayer.structure[1]!.id)),
    });
    const top = () => frames(app).find((f) => f.id === (pages ? `block:${id}:0` : `cell:${id}:de::standard`))?.y ?? NaN;
    const first = top();
    // No press into the text: the last line changes, out of view.
    await keys(app, "mod+shift+5");
    await app.wait(900);
    expect(Math.abs(top() - first)).toBeLessThan(40);
    for (const step of ["mod+z", "mod+shift+z"]) {
      await keys(app, step);
      await app.wait(900);
      expect(first - top()).toBeGreaterThan(600);
      // Back to the start for Redo. Not the pages: they scroll by the wheel only, which is not to be had here.
      if (pages) continue;
      await app.scroll("id:prayer-text", -5000);
      await app.wait(600);
      expect(Math.abs(top() - first)).toBeLessThan(40);
    }
  });
}

// Round 15, item 11.
run("Find open: Text to Pages and back brings the hit into view", async () => {
  let id = "";
  const { app } = await openPages({ pages: false, change: (prayer) => (zebras(69)(prayer), (id = prayer.structure[1]!.id)) });
  const top = (pages: boolean) => frames(app).find((f) => f.id === (pages ? `block:${id}:0` : `cell:${id}:de::standard`))?.y ?? NaN;
  const textFirst = top(false);
  await keys(app, "mod+f");
  await app.type("label:Find", "Zebra");
  await app.wait(900);
  expect(textFirst - top(false)).toBeGreaterThan(600);
  for (const pages of [true, false]) {
    // In the text: away from the hit first. The pages scroll by the wheel only, not to be had here.
    if (pages) {
      await app.scroll("id:prayer-text", -5000);
      await app.wait(600);
      expect(Math.abs(top(false) - textFirst)).toBeLessThan(100);
    }
    await app.press("role:button[Pages]");
    await app.wait(1500);
    expect(top(pages)).toBeLessThan(-300);
  }
});

run("a right click on the title opens no empty menu; a click picks it for the pane", async () => {
  const { app } = await openPages();
  const title = frames(app).find((f) => f.id === "block:@title:0")!;
  await app.rightClick(`id:${title.id}`);
  await app.wait(400);
  expect(app.shows("role:menu")).toBe(false);
  await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
  await pressIn(app, title.id, title.width / 2, title.height / 2);
  await app.waitFor("text:Prayer title");
});

/** A verse of three lines. */
const threeLines = (prayer: Prayer) => {
  (prayer.structure[1] as { kind?: string }).kind = "verse";
  const de = prayer.structure[1]!.translations.find((t) => t.lang === "de")!;
  delete de.text;
  de.lines = ["eins zwei", "drei vier", "vier eins"];
};

for (const pages of [true, false]) {
  run(`Note over several lines marks each (${pages ? "pages" : "text"})`, async () => {
    const { app, dir } = await openPages({ pages, change: threeLines });
    await intoSecond(app, pages);
    await keys(app, "mod+a", "mod+shift+m");
    await app.wait(900);
    const lines = (await saved(app, dir)).structure[1]!.translations.find((t) => t.lang === "de")!.lines as { t: string; v: string }[][];
    expect(lines.map((line) => Array.isArray(line) && line.some((run) => run.t === "note"))).toEqual([true, true, true]);
  });
}

run("Enter splits and Backspace joins; the caret follows", async () => {
  const { app, dir } = await openPages();
  const count = (await saved(app, dir)).structure.length;
  const second = blocks(app)[1]!;
  const text = textOf(await saved(app, dir), 1);

  // At the very end of the Block: a new empty Block with the caret in it.
  await pressIn(app, second.id, second.width / 2, 6);
  await keys(app, "mod+down", "enter");
  await app.wait(500);
  await keys(app, "q", "q");
  await app.screenshot(`${OUT}/print-split.png`);
  let now = await saved(app, dir);
  expect(now.structure.length).toBe(count + 1);
  expect(textOf(now, 2)).toBe("qq");
  expect(textOf(now, 1)).toBe(text);

  // Saving left the text: the caret goes back to the new Block's start.
  await app.wait(400);
  const added = blocks(app)[2]!;
  await caretAtStart(app, added.id);
  await keys(app, "backspace");
  await app.wait(500);
  now = await saved(app, dir);
  expect(now.structure.length).toBe(count);
  expect(textOf(now, 1).endsWith("qq")).toBe(true);
});

run("select, copy, cut and paste on the pages", async () => {
  const { app, dir } = await openPages();
  const second = blocks(app)[1]!;
  const text = textOf(await saved(app, dir), 1);
  await pressIn(app, second.id, second.width / 2, 6);
  await keys(app, "mod+a");
  await app.screenshot(`${OUT}/print-selected.png`);
  await keys(app, "mod+c");
  expect(app.clipboard()).toBe(text);
  await keys(app, "right", "mod+v");
  await app.wait(300);
  expect(textOf(await saved(app, dir), 1)).toBe(text + text);
  await pressIn(app, blocks(app)[1]!.id, second.width / 2, 6);
  await keys(app, "mod+a", "mod+x");
  await app.wait(300);
  expect(textOf(await saved(app, dir), 1)).toBe("");
});

run("right click has the text's menu and the page rules", async () => {
  const { app } = await openPages();
  await app.rightClick(`id:${blocks(app)[1]!.id}`);
  await app.wait(300);
  await app.screenshot(`${OUT}/print-menu.png`);
  for (const entry of ["Cut", "Copy", "Paste", "Kind", "Delete block", "Keep together", "Start on a new page"]) {
    expect(app.shows(`text:${entry}`)).toBe(true);
  }
});

run("the caret is kept between text and pages", async () => {
  const { app, dir } = await openPages({ pages: false });
  const text = textOf(await saved(app, dir), 1);
  // Into the second Block's first cell of the text surface.
  const cell = frames(app).filter((f) => f.id.startsWith("cell:") && f.id.endsWith(":de::standard"))[1]!;
  const surface = frames(app).find((f) => f.id === "prayer-text")!;
  await app.press("id:prayer-text", { position: { x: cell.x - surface.x + 40, y: cell.y - surface.y + 10 } });
  await keys(app, "mod+left");
  await toPages(app);
  await keys(app, "q");
  await app.press("role:button[Pages]");
  await app.wait(800);
  await keys(app, "z");
  await app.wait(300);
  expect(textOf(await saved(app, dir), 1)).toBe(`qz${text}`);
});

run("a double click takes a word; find marks its hits on the pages", async () => {
  const { app } = await openPages();
  const second = blocks(app)[1]!;
  const at = { x: 24, y: 6 };
  await app.press(`id:${second.id}`, { position: at });
  await app.press(`id:${second.id}`, { position: at });
  await app.wait(300);
  await keys(app, "mod+c");
  expect(app.clipboard()).toBe("Dann");
  await keys(app, "mod+f");
  await app.wait(300);
  // The selected word is what find starts with.
  await app.clear("label:Find");
  await app.type("label:Find", "Christus");
  await app.wait(600);
  await app.screenshot(`${OUT}/print-find.png`);
});

run("a picked insert takes the keys: Alt+Down moves it, Delete removes it", async () => {
  const { app, dir } = await openPages();
  const inserts = async () => {
    await saved(app, dir);
    const text = await onDisk(dir, `${ID}.layout.json`);
    return text === null ? [] : ((JSON.parse(text) as { editions: { inserts?: { after: string }[] }[] }).editions[0]!.inserts ?? []);
  };
  const second = blocks(app)[1]!;
  const blockId = second.id.split(":")[1]!;
  await pressIn(app, second.id, 40, 6);
  await app.press("id:print-insert");
  await app.press("text:Page break");
  await app.wait(700);
  await app.screenshot(`${OUT}/print-break.png`);
  expect((await inserts())[0]!.after).toBe(blockId);
  const mark = () => frames(app).find((f) => f.id.startsWith("insert:"))!.id;
  await app.press(`id:${mark()}`);
  await app.wait(300);
  await keys(app, "alt+down");
  await app.wait(400);
  expect((await inserts())[0]!.after).not.toBe(blockId);
  await app.press(`id:${mark()}`);
  await app.wait(300);
  await keys(app, "delete");
  await app.wait(400);
  expect(await inserts()).toEqual([]);
});

/** The second Block's German text, replaced. */
const second = (text: unknown) => (prayer: Prayer) => {
  const t = prayer.structure[1]!.translations.find((x) => x.lang === "de")!;
  delete t.lines;
  t.text = text;
};

run("dragging past the view's edge selects on and scrolls", async () => {
  // More than the pages in view hold.
  const long = Array.from({ length: 220 }, (_, i) => `Satz ${i + 1} steht hier auf der Seite.`).join(" ");
  const { app } = await openPages({ change: second(long) });
  const block = blocks(app)[1]!;
  // Far enough down, the first page is no longer drawn at all.
  const top = () => frames(app).find((f) => f.id === "page:1")?.y ?? -Infinity;
  const before = top();
  // The Block runs over several pages: its first lines are meant.
  const first = `${block.id} >> nth=0`;
  await pressIn(app, first, 40, 6);
  await app.wait(600);
  await app.drag(`id:${first}`, { x: 40, y: 1400 });
  await app.wait(400);
  await app.screenshot(`${OUT}/print-drag.png`);
  expect(top()).toBeLessThan(before - 100);
  await keys(app, "mod+c");
  // To a line that was far below the view when the drag began.
  expect(app.clipboard()).toContain("Satz 80 ");
});

run("Mod+Shift+P opens the speaker choice on the pages", async () => {
  const { app } = await openPages();
  await caretAtStart(app, blocks(app)[0]!.id);
  expect(app.shows("text:No speaker")).toBe(false);
  await keys(app, "mod+shift+p");
  await app.wait(400);
  await app.screenshot(`${OUT}/print-speaker.png`);
  expect(app.shows("text:No speaker")).toBe(true);
});

run("with the first lines selected the Note button lies below them, not on the title", async () => {
  const { app } = await openPages();
  await caretAtStart(app, blocks(app)[0]!.id);
  await keys(app, "mod+a");
  await app.waitFor("id:note-toolbar");
  const button = app.layout("id:note-toolbar")!;
  const block = app.layout(`id:${blocks(app)[0]!.id}`)!;
  expect(button.y).toBeGreaterThan(block.y);
  for (const title of frames(app).filter((f) => f.id.startsWith("block:@title"))) {
    const at = app.layout(`id:${title.id}`)!;
    expect(button.y).toBeGreaterThan(at.y + at.height);
  }
  // Further down there is room: the button is above its text again.
  await caretAtStart(app, blocks(app)[2]!.id);
  await keys(app, "mod+a");
  await app.wait(200);
  expect(app.layout("id:note-toolbar")!.y).toBeLessThan(app.layout(`id:${blocks(app)[2]!.id}`)!.y);
});

run("the pointer over an inline note offers to remove it", async () => {
  const note = [{ t: "note", v: "hier verneigen sich alle und schweigen eine Weile" }];
  const { app, dir } = await openPages({ change: second(note) });
  await app.hover(`id:${blocks(app)[1]!.id}`);
  await app.wait(400);
  await app.screenshot(`${OUT}/print-note.png`);
  await app.press("role:button[Remove inline note]");
  await app.wait(700);
  expect(textOf(await saved(app, dir), 1)).toBe("hier verneigen sich alle und schweigen eine Weile");
  const t = (await saved(app, dir)).structure[1]!.translations.find((x) => x.lang === "de")!;
  expect(JSON.stringify(t.text)).not.toContain("note");
});

run("arrows carry the caret over a page break and the view follows", async () => {
  // Enough Blocks that the second page starts in the middle of the text.
  const { app, dir } = await openPages({
    change: (prayer) => {
      const own = prayer.structure;
      prayer.structure = [0, 1, 2].flatMap((n) => own.map((block) => ({ ...block, id: `${block.id}-${n}` })));
    },
  });
  const within = (block: { x: number; y: number }, page: string) => {
    const p = frames(app).find((f) => f.id === page);
    return !!p && block.x >= p.x && block.x < p.x + p.width && block.y >= p.y && block.y < p.y + p.height;
  };
  const onFirst = blocks(app).filter((b) => within(b, "page:1")).length;
  expect(onFirst).toBeGreaterThan(0);
  await caretAtStart(app, blocks(app)[onFirst - 1]!.id);
  const top = () => frames(app).find((f) => f.id === "page:1")!.y;
  const before = top();
  for (let i = 0; i < 12; i++) await app.keyboard.press("down");
  await app.wait(400);
  expect(top()).toBeLessThan(before);
  await keys(app, "q", "q");
  await app.screenshot(`${OUT}/print-over-break.png`);
  const structure = (await saved(app, dir)).structure;
  const typed = structure.findIndex((_, i) => textOf({ structure }, i).includes("qq"));
  expect(typed).toBeGreaterThanOrEqual(onFirst);
});

// The system's dictionary (German column); macOS only, as the whole file.
run("a misspelled word on the pages offers proposals", async () => {
  const { app } = await openPages();
  await caretAtStart(app, blocks(app)[1]!.id);
  // One word over more than half the line: a right click lands in the middle.
  await keys(app, ..."wroot".repeat(14), "space");
  // Checked once typing stopped; the first answer starts the system's server.
  await app.wait(3000);
  await app.rightClick(`id:${blocks(app)[1]!.id}`);
  await app.wait(500);
  await app.screenshot(`${OUT}/print-spelling.png`);
  await app.waitFor("text:Learn Spelling");
}, 120000);

run("the trim shows while a margin field has the focus", async () => {
  const { app } = await openPages();
  // The edge button sits half outside the window: press its visible half.
  await app.press("role:button[Expand content sidebar]", { position: { x: 4, y: 10 } });
  await app.waitFor("id:print-pane");
  await app.wait(300);
  await app.screenshot(`${OUT}/print-trim-off.png`);
  await app.type("label:Inside", "");
  await app.wait(400);
  await app.screenshot(`${OUT}/print-trim-on.png`);
});

run("the note button on the pages goes when its text is scrolled out of view", async () => {
  const { app } = await openPages();
  const second = blocks(app)[1]!;
  await pressIn(app, second.id, second.width / 2, 6);
  await keys(app, "mod+a");
  await app.waitFor("id:note-toolbar");
  // Down and out of sight; the selection stays.
  await app.scroll(`id:${second.id}`, 2000);
  await app.wait(600);
  expect(app.shows("id:note-toolbar")).toBe(false);
  await app.scroll("id:print-drop", -4000);
  await app.wait(600);
  expect(app.shows("id:note-toolbar")).toBe(true);
});
