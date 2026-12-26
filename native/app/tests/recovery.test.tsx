/**
 * Recovery copies in the app. Run by tests/recovery.sh, which gives the app a
 * data folder of its own. "A restart" here: the copies are given to an app that
 * does not run; the real kill is in crash.test.tsx.
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, readFile, readdir, rename, writeFile } from "fs/promises";
import { copyLibrary, fill, onDisk, openPrayer, prayerOnDisk, frames } from "./helpers";
import { book, bookShown, copies, crashed, FOLDER, ID, noCopy, oneCopy, orphan, start, until, type Copy } from "./recovery-helpers";

// What recovery.sh runs: the app only passes on environment variables it declares.
const MODE = process.env.PRAYER_TOOLKIT_REAL_INPUT;
const run = MODE === "recovery" ? test : test.skip;
describe("while the app runs", () => {
  run("a copy while unsaved; gone when saved, undone or given up", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await openPrayer(app, ID);
    const before = (await onDisk(dir, `${ID}.json`))!;
    await book(app, "x");
    const [copy] = await oneCopy(dir);
    expect(String(copy!.json.data.prayer.book).endsWith("x")).toBe(true);
    // Not a save: the Library holds what it held.
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);

    await app.keyboard.press("mod+s");
    await noCopy(dir);

    await book(app, "y");
    await oneCopy(dir);
    await app.keyboard.press("mod+z");
    await noCopy(dir);

    await book(app, "z");
    await oneCopy(dir);
    await app.quitRequest();
    await app.waitFor("id:discard-all");
    await app.press("id:discard-all");
    await app.wait(500);
    expect(app.quit()).toBe(true);
    await noCopy(dir);
  });

  run("a Library folder that goes away: the work and its copy stay", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await openPrayer(app, ID);
    await book(app, "x");
    await oneCopy(dir);
    await rename(dir, `${dir}-away`);
    await app.press("id:save");
    await app.waitFor("id:library-gone");
    await book(app, "y");
    await oneCopy(dir, (c) => String(c.json.data.prayer.book).includes("y"));
    await rename(`${dir}-away`, dir);
    await app.press("id:retry-library");
    await app.waitUntil(() => !app.shows("id:library-gone"));
    await app.press("id:save");
    await noCopy(dir);
  });

  run("a field not yet left is in the copy", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.press("role:button[Add field]");
    // A field's name is taken when the field is left.
    await fill(app, "label:Name", "waiting_name");
    await oneCopy(dir, (c) => "waiting_name" in (c.json.data.prayer.meta?.custom ?? {}));
  });

  run("an app that runs keeps its copies to itself", async () => {
    const dir = await copyLibrary();
    const first = await start(dir);
    await openPrayer(first, ID);
    await book(first, "x");
    const [mine] = await oneCopy(dir);
    const second = await start(dir);
    await second.wait(800);
    expect(second.shows("id:recovery-list")).toBe(false);
    expect((await copies(dir)).map((c) => c.name)).toEqual([mine!.name]);
  });
});

describe("after the app stopped", () => {
  run("Restore makes the unsaved draft, one Undo from the file", async () => {
    const { dir, before } = await crashed();
    const app = await start(dir);
    await app.waitFor("id:recovery-list", { timeout: 10_000 });
    const listed = app.texts("id:recovery-list").join("\n");
    expect(listed).toContain("Ostergebete");
    expect(/today \d\d:\d\d/.test(listed)).toBe(true);
    await app.press("id:restore");
    await app.waitFor("role:button[Prayer settings]", { timeout: 10_000 });
    await app.wait(400);
    expect(app.shows("id:recovery-list")).toBe(false);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
    expect(app.enabled("id:save")).toBe(true);
    expect(app.shows("id:disk-conflict")).toBe(false);
    expect(String(await bookShown(app)).endsWith("x")).toBe(true);
    // The new draft has a copy of its own; the old one is gone.
    await oneCopy(dir, (c) => !c.name.startsWith("gone"));

    await app.keyboard.press("mod+z");
    await noCopy(dir);
    expect(String(await bookShown(app)).endsWith("x")).toBe(false);
    await app.keyboard.press("mod+shift+z");
    await app.keyboard.press("mod+s");
    await until(() => prayerOnDisk(dir, ID), (p) => String(p.book).endsWith("x"));
    await noCopy(dir);
  });

  run("closing decides nothing, and new work leaves the old copy alone", async () => {
    const { dir, left } = await crashed();
    const app = await start(dir);
    await app.waitFor("id:recovery-list", { timeout: 10_000 });
    await app.press("role:button[Close]");
    await app.wait(300);
    await openPrayer(app, ID);
    await book(app, "new");
    const both = await until(() => copies(dir), (list) => list.length === 2);
    const old = both.find((c) => c.name.endsWith(left.name.split("~")[1]!))!;
    expect(old.text).toBe(left.text);
    await app.quitRequest();
    await app.waitFor("id:discard-all");
    await app.press("id:discard-all");
    await app.wait(500);
    // Asked again, by the next app. (A headless app that quit still holds its lock: its end, too.)
    const [still] = await oneCopy(dir);
    expect(still!.text).toBe(left.text);
    await orphan(dir);
    const next = await start(dir);
    await next.waitFor("id:recovery-list", { timeout: 10_000 });
  });

  run("saved in between: no question", async () => {
    const { dir, left } = await crashed();
    await writeFile(`${dir}/${ID}.json`, `${JSON.stringify(left.json.data.prayer, null, 2)}\n`);
    const app = await start(dir);
    await noCopy(dir);
    await app.wait(300);
    expect(app.shows("id:recovery-list")).toBe(false);
  });

  run("an Import draft, its missing source file said", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "PROBE\n\nHerr, erbarme dich.\n\nAmen.");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    const [left] = await oneCopy(dir, (c) => c.json.kind === "import");
    expect(left!.text).toContain("Herr, erbarme dich.");
    await orphan(dir);
    // As if it had come from a file that is gone by now.
    const [moved] = await copies(dir);
    const json = JSON.parse(moved!.text) as Copy["json"];
    const source = json.data.draft.sources[0] as { id: string };
    json.data.files = { [source.id]: { path: `${dir}/no-such.pdf` } };
    await writeFile(`${FOLDER}/${moved!.name}`, JSON.stringify(json));

    const next = await start(dir);
    await next.waitFor("id:restore", { timeout: 10_000 });
    expect(next.texts("id:recovery-list").join(" ")).toContain("Import");
    await next.press("id:restore");
    await next.waitFor("id:import-workspace", { timeout: 10_000 });
    await next.waitFor("The text stays.");
    // The source column, and the draft as its new copy has it.
    expect(next.texts("id:import-workspace").join(" ")).toContain("Herr, erbarme dich.");
    await oneCopy(dir, (c) => !c.name.startsWith("gone") && c.json.data.draft.blocks.length === 3);
    // A normal quit leaves none.
    await next.quitRequest();
    await next.waitFor("text:Discard this import?");
    await next.press("id:dialog:Discard this import? >> role:button[Discard]");
    await next.wait(600);
    expect(next.quit()).toBe(true);
    await noCopy(dir);
  });

  run("two Import drafts: one is restored, the other waits", async () => {
    const dir = await copyLibrary();
    const app = await start(dir);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "PROBE\n\nAmen.");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    const [left] = await oneCopy(dir, (c) => c.json.kind === "import");
    await orphan(dir);
    const other = JSON.stringify({ ...left!.json, id: "another" });
    await writeFile(`${FOLDER}/gone0-second~import.json`, other);

    const next = await start(dir);
    await next.waitFor("id:restore", { timeout: 10_000 });
    await next.press("id:restore");
    await next.waitFor("Another import is open. Save or discard it, then restore this one.", { timeout: 10_000 });
    // The restored draft has its new copy; the one that waits is untouched.
    await until(() => copies(dir), (list) => list.length === 2 && list.filter((c) => c.text === other || c.text === left!.text).length === 1);
  });

  run("a damaged copy and one of a newer app are put aside, once: each notice shows its file", async () => {
    const dir = await copyLibrary();
    await mkdir(FOLDER, { recursive: true });
    await writeFile(`${FOLDER}/gone0~damaged.json`, "{ half");
    await writeFile(`${FOLDER}/gone0~newer.json`, JSON.stringify({ format: 99, root: dir }));
    const shown: string[] = [];
    const app = await start(dir, { shown });
    await app.waitFor("It is damaged. It stays in the app’s folder.");
    await app.waitFor("A newer version of the app made it. It stays in the app’s folder.");
    expect(app.shows("id:recovery-list")).toBe(false);
    // The notices are stacked: the one on top takes the press, and goes with it.
    await app.press("id:toast-action >> nth=1");
    await app.waitUntil(() => shown.length === 1 && app.count("id:toast-action") === 1);
    const damagedFirst = !app.shows("It is damaged. It stays in the app’s folder.");
    await app.press("id:toast-action");
    await app.waitUntil(() => shown.length === 2);
    const [ofDamaged, ofNewer] = damagedFirst ? shown : [shown[1], shown[0]];
    const aside = await readdir(FOLDER);
    const damaged = `${FOLDER}/${aside.find((n) => n.endsWith("damaged.json.damaged"))}`;
    // Each notice's own button, its own file.
    expect(ofDamaged).toBe(damaged);
    expect(ofNewer).toBe(`${FOLDER}/${aside.find((n) => n.endsWith("newer.json.newer"))}`);
    for (let i = 0; i < 2; i++) {
      const next = await start(dir);
      await next.wait(800);
      expect(next.texts().join(" ")).not.toContain("Recovery copy left aside");
      expect(await readFile(damaged, "utf8")).toBe("{ half");
    }
  });
});

/** recovery.sh names a folder that cannot be used. */
const blocked = MODE === "recovery-blocked" ? test : test.skip;
blocked("a folder that cannot be written to: typing goes on, said once", async () => {
  const dir = await copyLibrary();
  const app = await start(dir);
  await openPrayer(app, ID);
  await book(app, "x");
  await app.waitFor("Unsaved changes are not backed up", { timeout: 10_000 });
  await book(app, "y");
  await app.wait(3000);
  expect(app.texts().filter((t) => t === "Unsaved changes are not backed up").length).toBe(1);
  expect(String(await bookShown(app)).endsWith("xy")).toBe(true);
  await app.keyboard.press("mod+s");
  await until(() => prayerOnDisk(dir, ID), (p) => String(p.book).endsWith("xy"));
  expect(frames(app).length).toBeGreaterThan(0);
});
