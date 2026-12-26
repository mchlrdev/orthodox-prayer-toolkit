/**
 * Restore against what can have happened to the files since. Run by
 * tests/recovery.sh, like recovery.test.tsx.
 */
import { describe, expect, test, type App } from "nsh/test";
import { readdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { APP, brokenText, copyLibrary, fill, inTrash, NEWER_LAYOUT, onDisk, openPrayer, prayerOnDisk, frames } from "./helpers";
import { book, bookShown, copies, crashed, FOLDER, ID, noCopy, oneCopy, orphan, start, until, type Copy } from "./recovery-helpers";

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT === "recovery" ? test : test.skip;
const OTHER = "tropar-prokopios";
const LAYOUT = `${ID}.layout.json`;
const NEWER = "The file is newer than the restored changes";

async function pages(app: App): Promise<void> {
  await app.press("role:button[Pages]");
  await app.waitFor("id:page:1");
  if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
}

/** An app that changed the text, the print layout, or both of a Prayer, and stopped. */
async function crashedWith(what: "layout" | "both"): Promise<{ dir: string; before: string; left: Copy }> {
  const dir = await copyLibrary();
  const app = await start(dir);
  await openPrayer(app, ID);
  const before = (await onDisk(dir, `${ID}.json`))!;
  if (what === "both") await book(app, "x");
  await pages(app);
  await fill(app, "label:Inside", "30");
  const [left] = await oneCopy(
    dir,
    (c) => c.json.data.layout !== null && (what === "layout" || String(c.json.data.prayer.book).endsWith("x")),
  );
  await orphan(dir);
  return { dir, before, left: left! };
}

/** The layout of the copy with another inside margin, as a file another program wrote. */
const theirLayout = (left: Copy, inside = 20): string =>
  JSON.stringify(left.json.data.layout.file).replace(/"marginInside":30/, `"marginInside":${inside}`);

/** The next start, at its question. */
async function asked(dir: string, options = {}): Promise<App> {
  const app = await start(dir, options);
  await app.waitFor("id:restore", { timeout: 10_000 });
  return app;
}

async function restored(app: App): Promise<void> {
  await app.press("id:restore");
  await app.waitFor("role:button[Prayer settings]", { timeout: 10_000 });
  await app.wait(400);
}

/** Twice, as a button that asks on itself takes it. */
async function confirm(app: App, id: string): Promise<void> {
  await app.press(id);
  await app.wait(400);
  await app.press(id);
}

async function libraryMenu(app: App, entry: string): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press(`text:${entry}`);
}
const askAgain = async (app: App): Promise<void> => {
  await libraryMenu(app, "Restore unsaved changes…");
  await app.waitFor("id:restore");
};
const listed = (app: App): string => app.texts("id:recovery-list").join(" ");
const checked = (app: App, path: string): string | null | undefined => app.accessibility(`id:restore-row:${path}`)?.checked;

describe("a print layout", () => {
  run("changed outside since: the choice stays through a reload; Use the file is one Undo away", async () => {
    const { dir, left } = await crashedWith("layout");
    await writeFile(`${dir}/${LAYOUT}`, theirLayout(left));
    const app = await asked(dir);
    expect(listed(app)).toContain("saved again since");
    await restored(app);
    await app.waitFor(NEWER);
    // The pages read the file again: that ends no choice.
    await pages(app);
    await app.wait(500);
    expect(app.shows(NEWER)).toBe(true);
    expect(app.enabled("id:save")).toBe(false);
    expect(app.value("label:Inside")).toBe("30 mm");

    await app.press("id:take-other");
    await app.waitUntil(() => app.value("label:Inside") === "20 mm");
    expect(app.shows("id:disk-conflict")).toBe(false);
    await noCopy(dir);
    await app.keyboard.press("mod+z");
    await app.waitUntil(() => app.value("label:Inside") === "30 mm");
    await oneCopy(dir, (c) => c.json.data.layout !== null);
  });

  run("changed outside since: Save restored version writes only when confirmed", async () => {
    const { dir, left } = await crashedWith("layout");
    await writeFile(`${dir}/${LAYOUT}`, theirLayout(left));
    const app = await asked(dir);
    await restored(app);
    await app.waitFor("id:save-restored");
    await app.press("id:save-restored");
    await app.wait(400);
    expect(await onDisk(dir, LAYOUT)).toBe(theirLayout(left));
    await app.press("id:save-restored");
    await until(() => onDisk(dir, LAYOUT), (text) => /"marginInside":\s*30/.test(String(text)));
    await noCopy(dir);
  });

  run("layout alone: one Undo takes it back", async () => {
    const { dir } = await crashedWith("layout");
    const app = await asked(dir);
    await restored(app);
    expect(app.enabled("id:save")).toBe(true);
    await app.keyboard.press("mod+z");
    await noCopy(dir);
    expect(app.enabled("id:save")).toBe(false);
    await app.keyboard.press("mod+shift+z");
    await oneCopy(dir, (c) => c.json.data.layout !== null);
    await app.press("id:save");
    await until(() => onDisk(dir, LAYOUT), (text) => /"marginInside":\s*30/.test(String(text)));
    await noCopy(dir);
  });

  run("layout alone, the text changed outside: the newer text stays", async () => {
    const { dir } = await crashedWith("layout");
    const theirs = JSON.stringify({ ...(await prayerOnDisk(dir, ID)), book: "theirs" });
    await writeFile(`${dir}/${ID}.json`, theirs);
    const app = await asked(dir);
    await restored(app);
    expect(app.shows("id:disk-conflict")).toBe(false);
    expect(await bookShown(app)).toBe("theirs");
    await app.press("id:save");
    await until(() => onDisk(dir, LAYOUT), (text) => /"marginInside":\s*30/.test(String(text)));
    expect(await onDisk(dir, `${ID}.json`)).toBe(theirs);
  });

  run("layout alone, the Prayer gone: its text is kept too", async () => {
    const { dir } = await crashedWith("layout");
    await rename(`${dir}/${ID}.json`, `${dir}/.moved-away`);
    const app = await asked(dir);
    await restored(app);
    await app.waitFor("Deleted outside the app");
    await app.press("id:save-mine");
    await until(() => onDisk(dir, `${ID}.json`), (text) => text !== null);
    await until(() => onDisk(dir, LAYOUT), (text) => /"marginInside":\s*30/.test(String(text)));
  });

  run("its file from a newer app: said, the copy waits, and restores once the file is well", async () => {
    const { dir } = await crashedWith("layout");
    await writeFile(`${dir}/${LAYOUT}`, NEWER_LAYOUT);
    const app = await asked(dir);
    await app.press("id:restore");
    await app.waitFor("Print layout not restored", { timeout: 10_000 });
    await app.wait(800);
    expect(await onDisk(dir, LAYOUT)).toBe(NEWER_LAYOUT);
    expect((await copies(dir)).filter((c) => c.json.data.layout !== null).length).toBe(1);

    await rename(`${dir}/${LAYOUT}`, `${dir}/.broken`);
    await askAgain(app);
    await restored(app);
    await app.press("id:save");
    await until(() => onDisk(dir, LAYOUT), (text) => /"marginInside":\s*30/.test(String(text)));
    await noCopy(dir);
  });

  run("its file damaged: restored, and Save my version moves the damaged file to the Trash", async () => {
    const { dir } = await crashedWith("layout");
    const broken = brokenText();
    await writeFile(`${dir}/${LAYOUT}`, broken);
    const app = await asked(dir);
    await restored(app);
    await app.waitFor("The print layout file is damaged. Saving a change moves it to the Trash.");
    expect(app.shows("id:take-other")).toBe(false);
    expect(await onDisk(dir, LAYOUT)).toBe(broken);
    await app.press("id:save-mine");
    await until(() => onDisk(dir, LAYOUT), (text) => /"marginInside":\s*30/.test(String(text)));
    expect(await inTrash(LAYOUT, broken)).toBe(true);
    await noCopy(dir);
  });

});

describe("a file newer than the restored text", () => {
  run("saved since the question was put off: its own words, and a confirmed overwrite", async () => {
    const { dir } = await crashed();
    const first = await asked(dir);
    await first.press("role:button[Close]");
    await openPrayer(first, ID);
    await book(first, "z");
    await first.keyboard.press("mod+s");
    await until(() => prayerOnDisk(dir, ID), (p) => String(p.book).endsWith("z"));
    await until(() => copies(dir), (list) => list.length === 1);
    await orphan(dir);

    const app = await asked(dir);
    expect(listed(app)).toContain("saved again since");
    // One row is the choice itself.
    expect(app.shows(`id:restore-row:${ID}.json`)).toBe(false);
    await restored(app);
    await app.waitFor(NEWER);
    expect(app.shows("Changed outside the app")).toBe(false);
    expect(app.shows("Use the file")).toBe(true);
    await app.press("id:save-restored");
    await app.wait(400);
    expect(String((await prayerOnDisk(dir, ID)).book).endsWith("z")).toBe(true);

    await app.press("id:take-other");
    await app.wait(400);
    expect(String(await bookShown(app)).endsWith("z")).toBe(true);
    // Given up, not lost.
    await app.keyboard.press("mod+z");
    await app.wait(200);
    expect(String(await bookShown(app)).endsWith("x")).toBe(true);
    await app.keyboard.press("mod+s");
    await until(() => prayerOnDisk(dir, ID), (p) => String(p.book).endsWith("x"));
  });

  run("text and layout both newer: one Use the file takes both, one Undo brings both back", async () => {
    const { dir, before, left } = await crashedWith("both");
    const original = String(JSON.parse(before).book);
    await writeFile(`${dir}/${ID}.json`, JSON.stringify({ ...JSON.parse(before), book: "theirs" }));
    await writeFile(`${dir}/${LAYOUT}`, theirLayout(left));
    const app = await asked(dir);
    await restored(app);
    await app.waitFor(NEWER);
    await app.press("id:take-other");
    await app.wait(500);
    expect(app.shows("id:disk-conflict")).toBe(false);
    expect(await state(app)).toEqual(["theirs", "20 mm"]);
    expect(app.enabled("id:save")).toBe(false);
    await undo(app);
    expect(await state(app)).toEqual([`${original}x`, "30 mm"]);
    await redo(app);
    expect(await state(app)).toEqual(["theirs", "20 mm"]);
  });

  run("a file that holds no Prayer any more is not offered over the restored one; Save moves it to the Trash", async () => {
    const { dir } = await crashed();
    const broken = brokenText();
    await writeFile(`${dir}/${ID}.json`, broken);
    const app = await asked(dir);
    await restored(app);
    await app.waitFor("The file is damaged. Saving moves it to the Trash");
    expect(app.shows("id:take-other")).toBe(false);
    expect(String(await bookShown(app)).endsWith("x")).toBe(true);
    expect(await onDisk(dir, `${ID}.json`)).toBe(broken);
    await app.press("id:save-mine");
    await until(() => onDisk(dir, `${ID}.json`), (text) => String(text).startsWith("{") && text !== broken);
    expect(String((await prayerOnDisk(dir, ID)).book).endsWith("x")).toBe(true);
    expect(await inTrash(`${ID}.json`, broken)).toBe(true);
  });
});

describe("several copies", () => {
  /** One changed `x` and stopped, the next changed `y` of the same Prayer and stopped. */
  async function twice(): Promise<{ dir: string; original: string }> {
    const { dir, before } = await crashed();
    const second = await asked(dir);
    await second.press("role:button[Close]");
    await openPrayer(second, ID);
    await book(second, "y");
    await until(() => copies(dir), (list) => list.length === 2);
    await orphan(dir);
    return { dir, original: String(JSON.parse(before).book ?? "") };
  }

  run("one saved again since is not ticked: Restore and Discard act on the ticked ones", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await openPrayer(app, ID);
    await book(app, "x");
    await openPrayer(app, OTHER);
    await book(app, "x");
    await until(() => copies(dir), (list) => list.length === 2);
    await orphan(dir);
    await writeFile(`${dir}/${ID}.json`, JSON.stringify({ ...(await prayerOnDisk(dir, ID)), book: "saved" }));

    const next = await asked(dir);
    expect(checked(next, `${ID}.json`)).toBe("false");
    expect(checked(next, `${OTHER}.json`)).toBe("true");
    // One ticked: the button says one, in the singular.
    await next.press("id:discard-recovery");
    expect(next.texts()).toContain("Discard 1 draft");
    await restored(next);
    // Only the ticked one; the other still waits, untouched.
    await until(
      () => copies(dir),
      (list) => list.length === 2 && list.filter((c) => c.json.path === `${ID}.json` && c.json.data.prayer.book.endsWith("x")).length === 1,
    );
    await askAgain(next);
    expect(listed(next)).toContain("Ostergebete");
    expect(listed(next)).not.toContain("Prokopios");
    await confirm(next, "id:discard-recovery");
    await until(() => copies(dir), (list) => list.length === 1 && list[0]!.json.path === `${OTHER}.json`);
    await next.press("role:button[Library menu]");
    expect(next.shows("Restore unsaved changes…")).toBe(false);
  });

});

/** Text and layout as the screen shows them: the field "Book", the inside margin. Leaves the text view. */
async function state(app: App): Promise<[string, string]> {
  if (app.shows("id:print-pane")) await textView(app);
  const text = String(await bookShown(app));
  await pages(app);
  const inside = String(app.value("label:Inside"));
  await textView(app);
  return [text, inside];
}
async function textView(app: App): Promise<void> {
  await app.press("role:button[Pages] >> nth=0");
  await app.waitFor("id:prayer-text");
}
/** The same while the pages stay open. */
async function stateOnPages(app: App): Promise<[string, string]> {
  return [String(await bookShown(app)), String(app.value("label:Inside"))];
}
const undo = async (app: App): Promise<void> => {
  await app.keyboard.press("mod+z");
  await app.wait(300);
};
const redo = async (app: App): Promise<void> => {
  await app.keyboard.press("mod+shift+z");
  await app.wait(300);
};

/** The question put off, the pages opened on the Prayer, then "Restore" from the Library menu. */
async function restoreOnPages(app: App, id = ID): Promise<void> {
  await app.press("role:button[Close]");
  await openPrayer(app, id);
  await pages(app);
  await app.press("role:button[Expand library sidebar]");
  await askAgain(app);
  await app.press("id:restore");
  await app.waitUntil(() => !app.shows("id:recovery-list"), { timeout: 10_000 });
  await app.wait(500);
}

describe("one restore, one Undo for each copy: text and layout together", () => {
  /** Two apps stopped: the first left "x" and 20 mm, the second "y" and 30 mm, of the same Prayer. */
  async function twoPairs(): Promise<{ dir: string; original: string }> {
    const dir = await copyLibrary();
    const original = String((await prayerOnDisk(dir, ID)).book);
    for (const [text, inside, count] of [["x", "20", 1], ["y", "30", 2]] as const) {
      const app = await start(dir);
      if (count > 1) {
        await app.waitFor("id:restore", { timeout: 10_000 });
        await app.press("role:button[Close]");
      }
      await openPrayer(app, ID);
      await book(app, text);
      await pages(app);
      await fill(app, "label:Inside", inside);
      await until(
        () => copies(dir),
        (list) => list.length === count && list.some((c) => String(c.json.data.prayer.book).endsWith(text) && c.json.data.layout?.file.editions[0].page.marginInside === Number(inside)),
      );
      await orphan(dir);
    }
    return { dir, original };
  }

  run("two copies with layouts: each pair is a step of its own", async () => {
    const { dir, original } = await twoPairs();
    const app = await asked(dir);
    // One row for both: nothing to tick.
    expect(app.count("text:Ostergebete") > 0).toBe(true);
    expect(app.shows(`id:restore-row:${ID}.json`)).toBe(false);
    await restored(app);
    expect(app.shows("id:disk-conflict")).toBe(false);
    expect(await state(app)).toEqual([`${original}y`, "30 mm"]);
    await undo(app);
    expect(await state(app)).toEqual([`${original}x`, "20 mm"]);
    await undo(app);
    const [text, inside] = await state(app);
    expect(text).toBe(original);
    expect(inside === "20 mm" || inside === "30 mm").toBe(false);
    expect(app.enabled("id:save")).toBe(false);
    await redo(app);
    expect(await state(app)).toEqual([`${original}x`, "20 mm"]);
    await redo(app);
    expect(await state(app)).toEqual([`${original}y`, "30 mm"]);
  });

  run("two copies with layouts, restored while the pages are open", async () => {
    const { dir, original } = await twoPairs();
    const app = await asked(dir);
    await restoreOnPages(app);
    expect(await stateOnPages(app)).toEqual([`${original}y`, "30 mm"]);
    await undo(app);
    expect(await stateOnPages(app)).toEqual([`${original}x`, "20 mm"]);
    await undo(app);
    const [text, inside] = await stateOnPages(app);
    expect(text).toBe(original);
    expect(inside === "20 mm" || inside === "30 mm").toBe(false);
    expect(app.enabled("id:save")).toBe(false);
    await redo(app);
    await redo(app);
    expect(await stateOnPages(app)).toEqual([`${original}y`, "30 mm"]);
  });

  run("two copies with layouts and a layout file from a newer app: both layouts wait, in order", async () => {
    const { dir, original } = await twoPairs();
    await writeFile(`${dir}/${LAYOUT}`, NEWER_LAYOUT);
    const app = await asked(dir);
    await restored(app);
    expect(await bookShown(app)).toBe(`${original}y`);
    const insides = async () =>
      (await copies(dir)).flatMap((c) => (c.json.data.layout ? [c.json.data.layout.file.editions[0].page.marginInside as number] : [])).sort();
    await until(insides, (list) => String(list) === "20,30");

    await unlink(`${dir}/${LAYOUT}`);
    await askAgain(app);
    await app.press("id:restore");
    await app.waitUntil(() => !app.shows("id:recovery-list"), { timeout: 10_000 });
    await app.wait(500);
    expect((await state(app))[1]).toBe("30 mm");
    await undo(app);
    expect((await state(app))[1]).toBe("20 mm");
  });

  run("two copies with layouts and a layout file that is damaged: both come back, in order", async () => {
    const { dir } = await twoPairs();
    const broken = brokenText();
    await writeFile(`${dir}/${LAYOUT}`, broken);
    const app = await asked(dir);
    await restored(app);
    expect((await state(app))[1]).toBe("30 mm");
    await undo(app);
    expect((await state(app))[1]).toBe("20 mm");
    expect(await onDisk(dir, LAYOUT)).toBe(broken);
  });

  run("pages open: edits before and after the restore undo one by one around it", async () => {
    const { dir, before } = await crashedWith("both");
    const original = String(JSON.parse(before).book);
    const app = await asked(dir);
    await app.press("role:button[Close]");
    await openPrayer(app, ID);
    await pages(app);
    const outside = () => app.value("label:Outside");
    const top = () => app.value("label:Top");
    const [outside0, top0] = [outside(), top()];
    await fill(app, "label:Outside", "22");
    await app.wait(900);
    await app.press("role:button[Expand library sidebar]");
    await askAgain(app);
    await app.press("id:restore");
    await app.waitUntil(() => !app.shows("id:recovery-list"), { timeout: 10_000 });
    await app.wait(500);
    expect(await stateOnPages(app)).toEqual([`${original}x`, "30 mm"]);
    expect(outside()).toBe(outside0);
    await fill(app, "label:Top", "17");
    await app.wait(900);
    // A field with the focus keeps Undo to itself.
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });

    await undo(app); // the edit after the restore
    expect([top(), ...(await stateOnPages(app))]).toEqual([top0, `${original}x`, "30 mm"]);
    await undo(app); // the restore
    expect(await bookShown(app)).toBe(original);
    expect(outside()).toBe("22 mm");
    await undo(app); // the edit before it
    expect(outside()).toBe(outside0);
    await redo(app);
    expect(outside()).toBe("22 mm");
    await redo(app);
    expect([outside(), ...(await stateOnPages(app))]).toEqual([outside0, `${original}x`, "30 mm"]);
    await redo(app);
    expect(top()).toBe("17 mm");
  });

  /** A margin changed on the pages, and the focus out of the field: one that has it keeps Undo to itself. */
  async function margin(app: App, value: string): Promise<void> {
    await fill(app, "label:Outside", value);
    await app.wait(900);
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
  }

  /** What shows, with the pages open: the field "Book", the inside and the outside margin. */
  const three = async (app: App): Promise<string[]> => [...(await stateOnPages(app)), String(app.value("label:Outside"))];

  run("order: a restore in the text view, a margin on the pages: Redo brings them back as they were made", async () => {
    const { dir, before } = await crashedWith("both");
    const original = String(JSON.parse(before).book);
    const app = await asked(dir);
    await restored(app);
    await pages(app);
    const outside0 = String(app.value("label:Outside"));
    await margin(app, "22");
    await undo(app);
    expect(await three(app)).toEqual([`${original}x`, "30 mm", outside0]);
    await undo(app);
    const [text, inside, outside] = await three(app);
    expect([text, outside]).toEqual([original, outside0]);
    expect(inside === "30 mm").toBe(false);
    await redo(app); // the restore
    expect(await three(app)).toEqual([`${original}x`, "30 mm", outside0]);
    await redo(app); // the margin
    expect(await three(app)).toEqual([`${original}x`, "30 mm", "22 mm"]);
  });

  run("order: a margin after the Undo of a restore ends its Redo", async () => {
    const { dir, before } = await crashedWith("both");
    const original = String(JSON.parse(before).book);
    const app = await asked(dir);
    await restoreOnPages(app);
    await undo(app);
    const [, inside0, outside0] = await three(app);
    await margin(app, "22");
    await redo(app);
    expect(await three(app)).toEqual([original, inside0, "22 mm"]);
    await undo(app);
    expect(await three(app)).toEqual([original, inside0, outside0]);
  });

  run("order: leaving the pages, their margins stay and no Undo in the text view reaches them", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await openPrayer(app, ID);
    const original = String(await bookShown(app));
    await book(app, "x");
    await pages(app);
    await margin(app, "22");
    await textView(app);
    await undo(app);
    await pages(app);
    expect([await bookShown(app), app.value("label:Outside")]).toEqual([original, "22 mm"]);
  });
});

describe("an unsaved File name", () => {
  const rename = async (app: App, name: string): Promise<void> => {
    await app.press("role:button[Prayer settings]");
    await fill(app, "label:File name", name);
    await app.wait(700);
    await app.press("role:button[Close]");
  };
  const fileName = async (app: App): Promise<string | null | undefined> => {
    await app.press("role:button[Prayer settings]");
    const value = app.value("label:File name");
    await app.press("role:button[Close]");
    return value;
  };
  /** An app that changed the File name (and the text) of a Prayer, and stopped. */
  async function crashedRenaming(text = ""): Promise<{ dir: string; before: string }> {
    const dir = await copyLibrary();
    const app = await start(dir);
    await openPrayer(app, ID);
    const before = (await onDisk(dir, `${ID}.json`))!;
    await rename(app, "ostern");
    if (text) await book(app, text);
    await oneCopy(dir, (c) => c.json.data.prayer.id === "ostern" && String(c.json.data.prayer.book).endsWith(text));
    await orphan(dir);
    return { dir, before };
  }

  run("only the File name: restored unsaved; Save writes the new file and removes the old", async () => {
    const { dir, before } = await crashedRenaming();
    const app = await asked(dir);
    await restored(app);
    expect(await fileName(app)).toBe("ostern");
    expect(app.enabled("id:save")).toBe(true);
    expect(await onDisk(dir, "ostern.json")).toBeNull();
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
    await app.press("id:save");
    await until(() => onDisk(dir, "ostern.json"), (t) => t !== null);
    await until(() => onDisk(dir, `${ID}.json`), (t) => t === null);
    await noCopy(dir);
  });

  run("the File name and the text; while another file has that name, nothing is written over", async () => {
    const { dir, before } = await crashedRenaming("x");
    const theirs = JSON.stringify({ ...JSON.parse(before), id: "ostern", book: "theirs" });
    await writeFile(`${dir}/ostern.json`, theirs);
    const app = await asked(dir);
    await restored(app);
    expect(await fileName(app)).toBe("ostern");
    await app.press("id:save");
    await app.waitFor("text:Cannot save");
    expect(await onDisk(dir, "ostern.json")).toBe(theirs);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
    expect((await copies(dir)).length).toBe(1);
    // The name free again: the new file takes name and text, the old one goes.
    expect(String(await bookShown(app)).endsWith("x")).toBe(true);
    const listedTimes = app.count("text:Ostergebete");
    await unlink(`${dir}/ostern.json`);
    await app.waitUntil(() => app.count("text:Ostergebete") < listedTimes, { timeout: 8000 });
    await app.press("id:save");
    await until(() => onDisk(dir, "ostern.json"), (t) => t !== null);
    const saved = await prayerOnDisk(dir, "ostern");
    expect(saved.id).toBe("ostern");
    expect(String(saved.book).endsWith("x")).toBe(true);
    await until(() => onDisk(dir, `${ID}.json`), (t) => t === null);
  });

  run("renamed in the app after the crash: the copy follows, and keeps its own new name", async () => {
    const { dir } = await crashedRenaming("x");
    const app = await asked(dir);
    await app.press("role:button[Close]");
    await openPrayer(app, ID);
    await rename(app, "pascha");
    await app.keyboard.press("mod+s");
    await until(() => onDisk(dir, "pascha.json"), (t) => t !== null);
    await until(() => copies(dir), (list) => list.length === 1 && list[0]!.json.path === "pascha.json");
    await askAgain(app);
    await restored(app);
    expect(await fileName(app)).toBe("ostern");
  });
});

describe("what was not tried before", () => {
  run("the Library folder moved with copies waiting: kept, and asked when it is back", async () => {
    const { dir } = await crashed();
    // The folder above it, so that the Library keeps its name.
    const parent = dir.slice(0, dir.lastIndexOf("/"));
    const moved = `${parent}-moved/examples`;
    await rename(parent, `${parent}-moved`);
    const app = await start(moved);
    await app.wait(800);
    expect(app.shows("id:recovery-list")).toBe(false);
    await app.press("role:button[Library menu]");
    expect(app.shows("Restore unsaved changes…")).toBe(false);
    const names = await readdir(FOLDER);
    let kept = 0;
    for (const n of names.filter((n) => n.endsWith(".json"))) {
      if ((await readFile(`${FOLDER}/${n}`, "utf8")).includes(JSON.stringify(dir))) kept++;
    }
    expect(kept).toBe(1);
    await rename(`${parent}-moved`, parent);
    // The app of the moved folder still runs, so it still holds the copy it claimed.
    await orphan(dir);
    await asked(dir);
  });

  run("another Library opened during a restore: nothing goes into it, the copy waits", async () => {
    const { dir, before } = await crashed();
    // The same Prayers, and one that only this Library has.
    const other = await copyLibrary({
      "andere.json": JSON.stringify({ ...JSON.parse(before), id: "andere", variants: [{ lang: "de", variant: "standard", title: "Andere Bibliothek", license: "unknown", source: "test" }] }),
    });
    let pick = dir;
    const app = await start(dir, {
      entry: "./recovery-entry.tsx",
      folder: () => pick,
    });
    pick = other;
    await app.waitFor("id:restore", { timeout: 10_000 });
    // Holds the reads of the first Library, then "Restore".
    await app.keyboard.press("mod+shift+6");
    await app.keyboard.press("mod+shift+7");
    await app.waitFor("A read waits.");
    await app.keyboard.press("mod+shift+8"); // another Library, meanwhile
    await app.waitFor("Andere Bibliothek", { timeout: 10_000 });
    await app.keyboard.press("mod+shift+9"); // the reads go on
    await app.wait(2500);
    expect(app.shows("id:recovery-list")).toBe(false);
    expect(await onDisk(other, `${ID}.json`)).toBe(before);
    expect((await copies(other)).length).toBe(0);
    await app.press("id:prayer:ostergebete");
    await app.waitFor("role:button[Prayer settings]");
    expect(app.enabled("id:save")).toBe(false);
    expect((await copies(dir)).length).toBe(1);
    await orphan(dir);
    await asked(dir);
  });

  run("an Import source changed on disk: the preview draws the file as it is now", async () => {
    const dir = await copyLibrary();
    const source = `${dir}/quelle.pdf`;
    await writeFile(source, pdf(1));
    const app = await start(dir);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(source)}`]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.waitFor("id:pdf-pane", { timeout: 20_000 });
    // One page: no page number.
    expect(app.shows("id:pdf-page-number")).toBe(false);
    await app.waitUntil(() => frames(app).filter((f) => f.id.startsWith("pdf-segment:")).length === 3);
    await oneCopy(dir, (c) => c.json.kind === "import" && JSON.stringify(c.json.data.files).includes("quelle.pdf"));
    await orphan(dir);
    await writeFile(source, pdf(2));
    const next = await asked(dir);
    await next.press("id:restore");
    await next.waitFor("id:import-workspace", { timeout: 10_000 });
    await next.waitFor("Page 1 of 2", { timeout: 20_000 });
    // The draft is the one that was read; its boxes are on the page the file now has first.
    const boxes = (a: App) => frames(a).filter((f) => f.id.startsWith("pdf-segment:")).length;
    await next.waitUntil(() => boxes(next) === 3);
    expect(next.texts("id:import-title").join(" ")).toContain("TROPARION");
  });
});

/** A small PDF with `pages` pages of text. */
function pdf(pages: number): string {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < pages; i++) {
    const text = "BT /F1 12 Tf 60 780 Td 18 TL (TROPARION) Tj T* T* (Herr, erbarme dich.) Tj T* T* (Amen.) Tj ET";
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

describe("many rows", () => {
  run("the newest first, five shown; Discard takes the ticked ones, also those not shown, and says how many", async () => {
    const { dir, left } = await crashed();
    for (let n = 1; n <= 6; n++) {
      const other = { ...left.json, path: `other-${n}.json`, title: `Other ${n}`, time: n, data: { ...left.json.data, base: null } };
      await writeFile(`${FOLDER}/gone0-many${n}~${n}.json`, JSON.stringify(other));
    }
    const app = await asked(dir);
    expect(listed(app)).toContain("Ostergebete");
    expect(listed(app)).not.toContain("Other 2");
    expect(listed(app)).toContain("Show more");
    // Unticked: it stays. The number counts the rows behind "Show more" too.
    await app.press(`id:restore-row:${ID}.json`);
    expect(checked(app, `${ID}.json`)).toBe("false");
    await app.press("id:discard-recovery");
    expect(app.texts().join(" ")).toContain("Discard 6 drafts");
    await app.press("text:Show more");
    expect(listed(app)).toContain("Other 1");
    // The pointer left the button, so it asks again.
    await confirm(app, "id:discard-recovery");
    await until(() => copies(dir), (list) => list.length === 1 && list[0]!.json.path === `${ID}.json`);
  });
});

describe("what happened in the app since", () => {
  run("unsaved work of its own: marked, restored over it, nothing lost", async () => {
    const { dir, before } = await crashed();
    const original = String(JSON.parse(before).book ?? "");
    const app = await asked(dir);
    await app.press("role:button[Close]");
    await openPrayer(app, ID);
    await book(app, "n");
    await askAgain(app);
    expect(listed(app)).toContain("edited again since");
    await restored(app);
    expect(await bookShown(app)).toBe(`${original}x`);
    await app.keyboard.press("mod+z");
    await app.wait(200);
    expect(await bookShown(app)).toBe(`${original}n`);
  });

  run("the Prayer renamed: the copy goes with it, and no file of the old name comes back", async () => {
    const { dir } = await crashed();
    const app = await asked(dir);
    await app.press("role:button[Close]");
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await fill(app, "label:File name", "ostern");
    await app.wait(600);
    await app.press("role:button[Close]");
    await app.keyboard.press("mod+s");
    await until(() => onDisk(dir, "ostern.json"), (text) => text !== null);
    await until(() => copies(dir), (list) => list.length === 1 && list[0]!.json.path === "ostern.json");
    await askAgain(app);
    expect(listed(app)).toContain("saved again since");
    await restored(app);
    await app.waitFor(NEWER);
    await confirm(app, "id:save-restored");
    await until(() => prayerOnDisk(dir, "ostern"), (p) => p.id === "ostern" && String(p.book).endsWith("x"));
    expect(await onDisk(dir, `${ID}.json`)).toBeNull();
  });

  run("the Prayer deleted: still offered; restored as deleted, and the user decides", async () => {
    const { dir } = await crashed();
    const app = await asked(dir);
    await app.press("role:button[Close]");
    await openPrayer(app, ID);
    await app.press("id:row-menu");
    await app.press("text:Delete…");
    await app.press("id:confirm");
    await until(() => onDisk(dir, `${ID}.json`), (text) => text === null);
    expect((await copies(dir)).length).toBe(1);
    await askAgain(app);
    await restored(app);
    await app.waitFor("Deleted outside the app");
    expect(await onDisk(dir, `${ID}.json`)).toBeNull();
    expect(app.shows("id:discard-mine")).toBe(true);
  });

  run("another Library: not asked about; back in its own, it is", async () => {
    const { dir } = await crashed();
    const other = await copyLibrary();
    let pick = other;
    const app = await start(other, { folder: () => pick });
    await app.wait(800);
    expect(app.shows("id:recovery-list")).toBe(false);
    await app.press("role:button[Library menu]");
    expect(app.shows("Restore unsaved changes…")).toBe(false);
    pick = dir;
    await app.press("text:Open library…");
    await app.waitFor("id:recovery-list", { timeout: 10_000 });
  });

  run("the Library opened under another path of the same folder", async () => {
    // recovery.sh makes the folder and a link to it.
    const real = `${APP}/target/recovery-test/linked/examples`;
    const app = await start(real);
    await openPrayer(app, ID);
    await book(app, "x");
    await oneCopy(real);
    await orphan(real);
    await restored(await asked(`${APP}/target/recovery-test/alias/examples`));
  });
});

describe("while restoring", () => {
  run("the disk takes nothing: the draft is there, said once, the old copy stays until a new one is written", async () => {
    const { dir, left } = await crashed();
    const app = await asked(dir);
    // A file where the folder was: nothing can be written or removed.
    const away = `${FOLDER}-away`;
    await rename(FOLDER, away);
    await writeFile(FOLDER, "");
    try {
      await restored(app);
      await app.waitFor("Unsaved changes are not backed up", { timeout: 10_000 });
      expect(String(await bookShown(app)).endsWith("x")).toBe(true);
      // The old copy is still the only one on the disk.
      const kept: string[] = [];
      for (const name of (await readdir(away)).filter((n) => n.endsWith(".json"))) {
        const text = await readFile(`${away}/${name}`, "utf8");
        if (text.includes(JSON.stringify(dir))) kept.push(text);
      }
      expect(kept).toEqual([left.text]);
    } finally {
      await unlink(FOLDER);
      await rename(away, FOLDER);
    }
    await book(app, "q");
    await until(() => copies(dir), (list) => list.length === 1 && String(list[0]!.json.data.prayer.book).endsWith("xq"), 15_000);
  });

});

