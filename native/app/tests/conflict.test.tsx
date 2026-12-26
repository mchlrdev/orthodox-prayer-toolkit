/** A Prayer changed outside while it has unsaved changes: a version is chosen, nothing is written before. */
import { describe, expect, open, test, type App } from "nsh/test";
import { writeFile } from "fs/promises";
import { fill, openExamples, openPrayer, prayerOnDisk } from "./helpers";
import { bookShown } from "./recovery-helpers";

const ID = "ostergebete";
const ours = async (dir: string) => String((await prayerOnDisk(dir, ID)).book).endsWith("x");

async function conflicted(): Promise<{ app: App; dir: string }> {
  const { app, dir } = await openExamples(open);
  await openPrayer(app, ID);
  await app.press("role:button[Prayer settings]");
  await app.type("label:Book", "x");
  await app.wait(700);
  await app.press("role:button[Close]");
  prayer = await prayerOnDisk(dir, ID);
  await writeFile(`${dir}/${ID}.json`, JSON.stringify({ ...prayer, book: "theirs" }));
  await app.waitFor("id:disk-conflict", { timeout: 10_000 });
  return { app, dir };
}

let prayer: { occasion?: string } = {};
async function until(holds: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 40 && !(await holds()); i++) await new Promise((r) => setTimeout(r, 100));
  return holds();
}

describe("changed outside the app", () => {
  test("text and print layout both changed: one Use the file takes both, one Undo brings both back", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.type("label:Book", "x");
    await app.wait(700);
    await app.press("role:button[Close]");
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await fill(app, "label:Inside", "30");
    await app.wait(700);
    await app.press("role:button[Pages] >> nth=0");
    await app.waitFor("id:prayer-text");
    const theirs = { ...(await prayerOnDisk(dir, ID)), book: "theirs" };
    await writeFile(`${dir}/${ID}.json`, JSON.stringify(theirs));
    await writeFile(
      `${dir}/${ID}.layout.json`,
      JSON.stringify({ formatVersion: 1, editions: [{ id: "main", name: "Main", page: { marginInside: 40 } }] }),
    );
    await app.waitFor("id:disk-conflict", { timeout: 10_000 });
    // The pages read the layout file: its conflict is known.
    await app.press("role:button[Pages]");
    await app.waitFor("id:print-pane");
    await app.wait(700);
    const both = async () => [String(await bookShown(app)), String(app.value("label:Inside"))];
    await app.press("id:take-other");
    await app.waitUntil(() => app.value("label:Inside") === "40 mm");
    await app.wait(300);
    expect(app.shows("id:disk-conflict")).toBe(false);
    expect((await both())[0]).toBe("theirs");
    await app.keyboard.press("mod+z");
    await app.wait(400);
    const [book, inside] = await both();
    expect([book.endsWith("x"), inside]).toEqual([true, "30 mm"]);
  });

  test("⌘S writes nothing and goes to the choice", async () => {
    const { app, dir } = await conflicted();
    expect(app.enabled("id:save")).toBe(false);
    await app.keyboard.press("mod+s");
    await app.wait(400);
    expect((await prayerOnDisk(dir, ID)).book).toBe("theirs");
    // The first button has the keys now.
    await app.keyboard.press("enter");
    expect(await until(() => ours(dir))).toBe(true);
  });

  test("File > Save in the menu bar is dimmed like the toolbar's", async () => {
    let menu: { label?: string; submenu?: { label?: string; disabled?: boolean }[] }[] = [];
    const save = () => menu.find((m) => m.label === "File")?.submenu?.find((i) => i.label === "Save");
    const { app, dir } = await openExamples(open, {
      modules: { "nsh/desktop": { "Menu.setApplicationMenu": (next: typeof menu) => void (menu = next) } },
    });
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.type("label:Book", "x");
    await app.wait(700);
    await app.press("role:button[Close]");
    expect(save()!.disabled).toBe(false);
    const prayer = await prayerOnDisk(dir, ID);
    await writeFile(`${dir}/${ID}.json`, JSON.stringify({ ...prayer, book: "theirs" }));
    await app.waitFor("id:disk-conflict", { timeout: 10_000 });
    await app.wait(200);
    expect(save()!.disabled).toBe(true);
  });

  test("⌘S with a dialog open writes nothing either", async () => {
    const { app, dir } = await conflicted();
    await app.press("role:button[Prayer settings]");
    await app.type("label:Occasion", "y");
    await app.keyboard.press("mod+s");
    await app.wait(600);
    const disk = await prayerOnDisk(dir, ID);
    expect([disk.book, disk.occasion]).toEqual(["theirs", prayer.occasion]);
  });

  test("Save all leaves it out and names it", async () => {
    const { app, dir } = await conflicted();
    await app.keyboard.press("mod+shift+s");
    await app.wait(600);
    expect((await prayerOnDisk(dir, ID)).book).toBe("theirs");
    expect(app.texts().some((t) => t.includes("Ostergebete” was changed outside the app."))).toBe(true);
    expect(app.shows("id:disk-conflict")).toBe(true);
  });

  test("quit with Save all: it stays, the other file is not written over", async () => {
    const { app, dir } = await conflicted();
    await app.quitRequest();
    await app.waitFor("id:save-all");
    await app.press("id:save-all");
    await app.wait(1000);
    expect(app.quit()).toBe(false);
    expect((await prayerOnDisk(dir, ID)).book).toBe("theirs");
    expect(app.shows("id:disk-conflict")).toBe(true);
  });

  test("Use the other version takes the file", async () => {
    const { app, dir } = await conflicted();
    await app.press("id:take-other");
    await app.wait(400);
    expect(app.shows("id:disk-conflict")).toBe(false);
    await app.press("role:button[Prayer settings]");
    expect(app.value("label:Book")).toBe("theirs");
    expect((await prayerOnDisk(dir, ID)).book).toBe("theirs");
  });
});
