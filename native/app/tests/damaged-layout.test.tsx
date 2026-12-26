/** A print layout file the app cannot read: said before a save moves it to the Trash, never written over. */
import { describe, expect, open, test, type App } from "nsh/test";
import { writeFile } from "fs/promises";
import { brokenText, fill, frames, inTrash, NEWER_LAYOUT, onDisk, openExamples, openPrayer, prayerOnDisk } from "./helpers";

const ID = "ostergebete";
const LAYOUT = `${ID}.layout.json`;
const DAMAGED = "The print layout file is damaged. Saving a change moves it to the Trash.";
const NEWER = "The print layout file is from a newer version of the app, so your layout changes cannot be saved.";

async function openPages(extra: Record<string, string> = {}) {
  const opened = await openExamples(open, {}, extra);
  await openPrayer(opened.app, ID);
  await pages(opened.app);
  return opened;
}

async function pages(app: App): Promise<void> {
  await app.press("role:button[Pages]");
  await app.waitFor("id:page:1");
  if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
  await app.wait(200);
}

const margin = async (app: App, mm: string): Promise<void> => {
  await fill(app, "label:Inside", mm);
  await app.wait(700);
};
const inside = (text: string | null): unknown => JSON.parse(text ?? "null")?.editions[0].page.marginInside;
const written = async (app: App, dir: string): Promise<unknown> => {
  await app.waitUntil(() => !app.enabled("id:save"));
  return inside(await onDisk(dir, LAYOUT));
};

describe("a damaged print layout file", () => {
  test("no edits: the pages say what a change will do, and the first one can be saved", async () => {
    const broken = brokenText();
    const { app, dir } = await openPages({ [LAYOUT]: broken });
    expect(app.shows(DAMAGED)).toBe(true);
    expect(app.shows("id:save-mine")).toBe(false);
    expect(app.shows("id:take-other")).toBe(false);
    expect(app.enabled("id:save")).toBe(false);

    await margin(app, "30");
    // Said in the text view too while a change waits to be saved.
    await app.press("role:button[Pages] >> nth=0");
    await app.waitFor("id:prayer-text");
    expect(app.shows(DAMAGED)).toBe(true);
    await app.press("id:save");
    expect(await written(app, dir)).toBe(30);
    expect(await inTrash(LAYOUT, broken)).toBe(true);
    await app.waitUntil(() => !app.shows("id:disk-conflict"));
  });

  test("over unsaved margins: only Save my version, which moves it to the Trash", async () => {
    const { app, dir } = await openPages({ [LAYOUT]: brokenText() });
    const height = () => frames(app).find((f) => f.id === "disk-conflict")!.height;
    const alone = height();
    await margin(app, "30");
    const broken = brokenText();
    await writeFile(`${dir}/${LAYOUT}`, broken);
    await app.waitFor("id:save-mine", { timeout: 10_000 });
    // The banner is as high with its button as without: nothing under it moves.
    expect(height()).toBe(alone);
    expect(app.shows("id:take-other")).toBe(false);
    expect(app.enabled("id:save")).toBe(false);
    expect(await onDisk(dir, LAYOUT)).toBe(broken);
    await app.press("id:save-mine");
    expect(await written(app, dir)).toBe(30);
    expect(await inTrash(LAYOUT, broken)).toBe(true);
    await app.waitUntil(() => !app.shows("id:disk-conflict"));
  });

  test("the words are centred where there is no button", async () => {
    const { app } = await openPages({ [LAYOUT]: brokenText() });
    const at = (id: string) => frames(app).find((f) => f.id === id)!;
    const middle = (id: string) => at(id).y + at(id).height / 2;
    expect(Math.abs(middle("conflict-words") - middle("disk-conflict"))).toBeLessThan(1);
  });

  test("the text changed outside too: the other text can be taken, and the margins stay", async () => {
    const { app, dir, broken } = await bothChanged();
    expect(app.shows("role:button[Use the file's text]")).toBe(true);
    await app.press("id:take-other");
    await app.waitFor(DAMAGED);
    await app.wait(300);
    expect(await onDisk(dir, LAYOUT)).toBe(broken);
    await app.press("id:save-mine");
    expect(await written(app, dir)).toBe(30);
    expect((await prayerOnDisk(dir, ID)).book).toBe("theirs");
    expect(await inTrash(LAYOUT, broken)).toBe(true);
  });

  test("the text changed outside too: Save my version writes both", async () => {
    const { app, dir, broken } = await bothChanged();
    await app.press("id:save-mine");
    expect(await written(app, dir)).toBe(30);
    expect(String((await prayerOnDisk(dir, ID)).book).endsWith("x")).toBe(true);
    expect(await inTrash(LAYOUT, broken)).toBe(true);
  });
});

/** Unsaved margins and text; then the layout file is damaged and the text changed outside. */
async function bothChanged(layoutText = brokenText()) {
  const { app, dir } = await openPages();
  await margin(app, "30");
  await app.press("role:button[Pages] >> nth=0");
  await app.waitFor("id:prayer-text");
  await book(app, "x");
  await writeFile(`${dir}/${LAYOUT}`, layoutText);
  await writeFile(`${dir}/${ID}.json`, JSON.stringify({ ...(await prayerOnDisk(dir, ID)), book: "theirs" }));
  await app.waitFor("id:disk-conflict", { timeout: 10_000 });
  // The pages read the layout file: its conflict is known.
  await pages(app);
  await app.waitFor(`Changed outside the app. ${layoutText === NEWER_LAYOUT ? NEWER : DAMAGED}`, { timeout: 10_000 });
  return { app, dir, broken: layoutText };
}

async function book(app: App, text: string): Promise<void> {
  await app.press("role:button[Prayer settings]");
  await app.type("label:Book", text);
  await app.wait(700);
  await app.press("role:button[Close]");
}

/** Twice: the second press does what the button then says. */
async function confirmed(app: App, selector: string): Promise<void> {
  await app.press(selector);
  await app.wait(400);
  await app.press(selector);
}

describe("a print layout file from a newer app over unsaved margins", () => {
  test("Use the file gives the margins up, and no Undo brings them back", async () => {
    const { app, dir } = await openPages();
    await margin(app, "30");
    await writeFile(`${dir}/${LAYOUT}`, NEWER_LAYOUT);
    await app.waitFor(NEWER, { timeout: 10_000 });
    expect(app.shows("id:save-mine")).toBe(false);
    expect(app.enabled("id:save")).toBe(false);
    await confirmed(app, "id:take-other");
    await app.waitUntil(() => !app.shows("id:disk-conflict"));
    await app.wait(300);
    expect(app.value("label:Inside")).toBe("18 mm");
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
    await app.keyboard.press("mod+z");
    await app.wait(400);
    expect(app.value("label:Inside")).toBe("18 mm");
    expect(app.shows("Unsaved")).toBe(false);
    expect(await onDisk(dir, LAYOUT)).toBe(NEWER_LAYOUT);
  });

  test("the text changed outside too: one press takes both", async () => {
    const { app, dir } = await bothChanged(NEWER_LAYOUT);
    await confirmed(app, "id:take-other");
    await app.waitUntil(() => !app.shows("id:disk-conflict"));
    await app.wait(300);
    expect(app.value("label:Inside")).toBe("18 mm");
    expect(await onDisk(dir, LAYOUT)).toBe(NEWER_LAYOUT);
    expect((await prayerOnDisk(dir, ID)).book).toBe("theirs");
    expect(app.shows("Unsaved")).toBe(false);
  });

  test("the text changed outside too: Save my text writes it and leaves the file", async () => {
    const { app, dir } = await bothChanged(NEWER_LAYOUT);
    expect(app.shows("role:button[Save my text]")).toBe(true);
    await app.press("id:save-mine");
    await app.waitFor(NEWER, { timeout: 10_000 });
    await app.wait(400);
    expect(String((await prayerOnDisk(dir, ID)).book).endsWith("x")).toBe(true);
    expect(await onDisk(dir, LAYOUT)).toBe(NEWER_LAYOUT);
    expect(app.value("label:Inside")).toBe("30 mm");
  });
});

describe("a Prayer file that holds no Prayer under unsaved work", () => {
  async function unsaved() {
    const opened = await openExamples(open);
    await openPrayer(opened.app, ID);
    await book(opened.app, "x");
    return opened;
  }

  test("damaged: only Save my version, which moves it to the Trash", async () => {
    const { app, dir } = await unsaved();
    const broken = brokenText();
    await writeFile(`${dir}/${ID}.json`, broken);
    await app.waitFor("The file is damaged. Saving moves it to the Trash", { timeout: 10_000 });
    expect(app.shows("id:take-other")).toBe(false);
    expect(app.shows("id:discard-mine")).toBe(false);
    expect(app.enabled("id:save")).toBe(false);
    await app.press("id:save-mine");
    await app.waitUntil(() => !app.shows("id:disk-conflict"));
    await app.wait(300);
    expect(String((await prayerOnDisk(dir, ID)).book).endsWith("x")).toBe(true);
    expect(await inTrash(`${ID}.json`, broken)).toBe(true);
    // The Undo list is still there.
    await app.keyboard.press("mod+z");
    await app.wait(400);
    expect(app.enabled("id:save")).toBe(true);
  });

  test("leaving says that a discard loses the work for good", async () => {
    const { app, dir } = await unsaved();
    await writeFile(`${dir}/${ID}.json`, brokenText());
    await app.waitFor("id:disk-conflict", { timeout: 10_000 });
    await app.quitRequest();
    await app.waitFor("Its file is gone or cannot be read: discarding loses this work for good.");
  });

  test("from a newer app: only Use the file, asked on the button", async () => {
    const { app, dir } = await unsaved();
    const newer = JSON.stringify({ ...(await prayerOnDisk(dir, ID)), formatVersion: 99 });
    await writeFile(`${dir}/${ID}.json`, newer);
    await app.waitFor("The file is from a newer version of the app", { timeout: 10_000 });
    expect(app.shows("id:save-mine")).toBe(false);
    await confirmed(app, "id:take-other");
    await app.waitFor("id:invalid-prayer");
    expect(await onDisk(dir, `${ID}.json`)).toBe(newer);
  });
});

describe("Undo of a change from outside", () => {
  test("says so, and Redo says nothing", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.type("label:Book", "x");
    await app.wait(700);
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitUntil(() => !app.enabled("id:save"));
    await writeFile(`${dir}/${ID}.json`, JSON.stringify({ ...(await prayerOnDisk(dir, ID)), book: "theirs" }));
    await app.wait(2000);
    expect(app.shows("Change from outside undone")).toBe(false);
    await app.keyboard.press("mod+z");
    await app.waitFor("Change from outside undone");
    // Gone by itself.
    await app.waitUntil(() => !app.shows("Change from outside undone"), { timeout: 10_000 });
    await app.keyboard.press("mod+shift+z");
    await app.wait(600);
    expect(app.shows("Change from outside undone")).toBe(false);
  });
});
