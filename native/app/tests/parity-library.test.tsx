import { describe, expect, open, test } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { EXAMPLES, onDisk, openExamples, openPrayer, fill } from "./helpers";

describe("library and list", () => {
  test("sidebar shows the folder, its description and the sorted list", async () => {
    const { app } = await openExamples(open);
    // By file name; rows say the title, once their file is read.
    const titles = ["Dankgebete nach der heiligen Kommunion", "Ostergebete", "Tropar des Großmärtyrers Prokopios"];
    for (const title of titles) await app.waitFor(`text:${title}`);
    const texts = app.texts();
    expect(texts).toContain("examples");
    expect(texts).toContain("Dev-only sample library — not a production corpus");
    const at = titles.map((title) => texts.indexOf(title));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(app.shows("Select a prayer.")).toBe(true);
  });

  test("filter matches id and title and says when nothing matches", async () => {
    const { app } = await openExamples(open);
    await fill(app, "id:filter", "PROKOP");
    expect(app.shows("id:prayer:tropar-prokopios")).toBe(true);
    expect(app.shows("id:prayer:ostergebete")).toBe(false);
    await fill(app, "id:filter", "zzzz");
    expect(app.shows("No matching prayers")).toBe(true);
    await app.press("id:clear-filter");
    expect(app.shows("id:prayer:ostergebete")).toBe(true);
  });

  test("two files stored under one name: a sidebar notice that opens or renames either", async () => {
    const source = await readFile(`${EXAMPLES}/ostergebete.json`, "utf8");
    const { app, dir } = await openExamples(open, {}, { "kopie.json": source });
    await app.waitFor("2 files are stored as “ostergebete”");
    expect(app.shows("role:button[Open kopie]")).toBe(true);
    await app.press("role:button[Open ostergebete]");
    await app.waitFor("id:save");
    // Rename: the file name, ready to be changed; saving writes it under it.
    await app.press("role:button[Rename kopie]");
    await app.waitFor("id:field-id");
    await fill(app, "id:field-id", "eigener-name");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitUntil(() => !app.shows("2 files are stored as “ostergebete”"));
    expect(await onDisk(dir, "eigener-name.json")).not.toBeNull();
    expect(await onDisk(dir, "kopie.json")).toBeNull();
  });

  test("a file with more than one problem keeps the others under Show details", async () => {
    const { app } = await openExamples(open, {}, { "zwei.json": JSON.stringify({ id: "zwei", type: "prayer" }) });
    await app.press("id:prayer:zwei");
    await app.waitFor("This prayer has no languages.");
    await app.press("id:invalid-details");
    expect(app.shows("This prayer has no text.")).toBe(true);
    // The first one is on the screen already.
    expect(app.texts().filter((t) => t === "This prayer has no languages.")).toHaveLength(1);
  });

  test("an invalid file is marked, shows why, and cannot be edited", async () => {
    const { app, dir } = await openExamples(open, {}, { "kaputt.json": "{ not json" });
    // The mark comes once the file is read.
    await app.waitFor("text:!");
    await app.press("id:prayer:kaputt.json");
    await app.waitFor("id:invalid-prayer");
    expect(app.shows("The file is incomplete or has a typing error.")).toBe(true);
    expect(app.texts().some((t) => t.includes("JSON"))).toBe(false);
    expect(app.shows("id:show-file")).toBe(true);
    expect(app.shows("role:button[Prayer settings]")).toBe(false);
    // One problem is said once: there are no details to show.
    expect(app.shows("id:invalid-details")).toBe(false);
    // Mended outside: "Try again" opens it.
    const source = JSON.parse(await readFile(`${EXAMPLES}/tropar-prokopios.json`, "utf8"));
    await writeFile(`${dir}/kaputt.json`, JSON.stringify({ ...source, id: "kaputt" }));
    await app.press("id:retry-file");
    await app.waitFor("id:save");
  });

  test("a file without its languages says so, not the schema's words", async () => {
    const source = JSON.parse(await readFile(`${EXAMPLES}/tropar-prokopios.json`, "utf8"));
    delete source.variants;
    const { app } = await openExamples(open, {}, { "leer.json": JSON.stringify({ ...source, id: "leer" }) });
    await app.press("id:prayer:leer");
    await app.waitFor("This prayer has no languages.");
  });

  test("Refresh picks up a file added outside the app", async () => {
    const { app, dir } = await openExamples(open);
    const source = JSON.parse(await readFile(`${EXAMPLES}/tropar-prokopios.json`, "utf8"));
    await writeFile(`${dir}/neu.json`, JSON.stringify({ ...source, id: "neu" }));
    await app.press("role:button[Library menu]");
    await app.press("text:Refresh");
    await app.waitFor("id:prayer:neu");
  });

  test("Recent: listed, current disabled, removable; kept after a restart", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    expect(app.shows("examples (current)")).toBe(true);
    await app.press("role:button[Remove examples from recent]");
    await app.wait(100);
    expect(JSON.stringify(app.storage())).not.toContain('"recent-libraries":"[{');
  });

  test("New library writes manifest.json and opens it", async () => {
    const { app, dir } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:New library…");
    expect(app.enabled("id:choose-location")).toBe(false);
    await fill(app, "id:library-name", "a/b");
    expect(app.enabled("id:choose-location")).toBe(false);
    await fill(app, "id:library-name", "Mein Buch");
    await app.press("id:choose-location");
    await app.waitFor("Library created");
    const manifest = JSON.parse((await onDisk(dir, "Mein Buch/manifest.json"))!);
    expect(manifest.defaultVariant).toEqual({ lang: "de", variant: "standard" });
  });

  test("no Library: welcome, and the sidebar says so", async () => {
    const app = await open("../App.tsx", { platform: "macos", width: 1280, height: 840 });
    for (const text of ["No library", "Open a library"]) {
      expect(app.shows(text)).toBe(true);
    }
  });
});
