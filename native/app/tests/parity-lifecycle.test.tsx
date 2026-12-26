import { describe, expect, open, test } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { APP, EXAMPLES, onDisk, openExamples, openPrayer, prayerOnDisk, fill } from "./helpers";

const ID = "tropar-prokopios";

describe("create, save, rename, delete", () => {
  test("new prayer: file name from the title, template content, toast, selected", async () => {
    const { app, dir } = await openExamples(open);
    await app.press("role:button[New prayer]");
    await app.waitFor("id:create-prayer");
    expect(app.value("id:new-title")).toBe("");
    await fill(app, "id:new-title", "Neues Gebet");
    await app.press("id:new-details");
    expect(app.value("id:new-file-name")).toBe("neues-gebet");
    await app.press("id:create-prayer");
    await app.waitFor("Created");
    const made = await prayerOnDisk(dir, "neues-gebet");
    expect(made.type).toBe("prayer");
    expect(made.variants).toHaveLength(1);
    expect(made.variants[0]).toMatchObject({ lang: "de", variant: "standard", title: "Neues Gebet", license: "unknown", source: "draft" });
    expect(made.structure).toHaveLength(1);
    expect((await onDisk(dir, "neues-gebet.json"))!.endsWith("\n")).toBe(true);
    expect(app.shows("role:button[Prayer settings]")).toBe(true);
  });

  test("new prayer: an id that exists is not overwritten", async () => {
    const { app, dir } = await openExamples(open);
    const before = await onDisk(dir, `${ID}.json`);
    await app.press("role:button[New prayer]");
    await app.waitFor("id:create-prayer");
    await fill(app, "id:new-title", "Tropar Prokopios");
    await app.waitFor(`“${ID}” is already in the Library.`);
    await app.press("id:create-prayer");
    await app.wait(300);
    expect(app.shows("id:create-prayer")).toBe(true);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
  });

  test("edit marks dirty, Save writes and clears", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    expect(app.enabled("id:save")).toBe(false);
    const count = (await prayerOnDisk(dir, ID)).structure.length;
    await app.press("id:add-block");
    expect(app.shows("text:Unsaved")).toBe(true);
    expect(app.shows("id:dirty-dot")).toBe(true);
    await app.press("id:save");
    await app.waitFor("Saved");
    expect((await prayerOnDisk(dir, ID)).structure).toHaveLength(count + 1);
    expect(app.shows("text:Unsaved")).toBe(false);
    expect(app.shows("id:dirty-dot")).toBe(false);
  });

  test("Cmd+S saves, Cmd+Z undoes", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    const count = (await prayerOnDisk(dir, ID)).structure.length;
    await app.press("id:add-block");
    await app.keyboard.press("mod+z");
    await app.wait(100);
    expect(app.shows("text:Unsaved")).toBe(false);
    await app.keyboard.press("mod+shift+z");
    await app.wait(100);
    await app.keyboard.press("mod+s");
    await app.waitFor("Saved");
    expect((await prayerOnDisk(dir, ID)).structure).toHaveLength(count + 1);
  });

  test("renaming the file name moves the file and the selection", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await fill(app, "id:field-id", "tropar neu");
    await app.submit("id:field-id");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect(await onDisk(dir, `${ID}.json`)).toBeNull();
    expect((await prayerOnDisk(dir, "tropar neu")).id).toBe("tropar neu");
    expect(app.shows("id:prayer:tropar neu")).toBe(true);
  });

  test("a rename onto an existing file is refused", async () => {
    const { app, dir } = await openExamples(open);
    const other = await onDisk(dir, "ostergebete.json");
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await fill(app, "id:field-id", "ostergebete");
    await app.submit("id:field-id");
    await app.press("role:button[Close]");
    await app.press("id:save");
    await app.waitFor("Cannot save");
    expect(await onDisk(dir, "ostergebete.json")).toBe(other);
    expect(await onDisk(dir, `${ID}.json`)).not.toBeNull();
  });

  test("delete asks first and removes the file", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.rightClick(`id:prayer:${ID}`);
    await app.press("text:Delete…");
    expect(app.shows("Delete prayer?")).toBe(true);
    await app.press("id:confirm");
    await app.waitFor("Moved to Trash");
    expect(await onDisk(dir, `${ID}.json`)).toBeNull();
    expect(app.shows(`id:prayer:${ID}`)).toBe(false);
    expect(app.shows("Select a prayer.")).toBe(true);
  });

  test("Import copies a Prayer file byte for byte and opens it; a collision is refused", async () => {
    const source = `${APP}/target/test-import.json`;
    const prayer = JSON.parse(await readFile(`${EXAMPLES}/${ID}.json`, "utf8"));
    await writeFile(source, JSON.stringify({ ...prayer, id: "importiert" }));
    const { app, dir } = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFile": () => source } } });
    const add = async () => {
      await app.press("role:button[Library menu]");
      await app.press("text:Import…");
      await app.press("id:choose-file");
      await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
      await app.press("id:import-submit");
    };
    await add();
    await app.waitFor("Imported");
    expect(await onDisk(dir, "importiert.json")).toBe(await readFile(source, "utf8"));
    await add();
    await app.waitFor("“Tropar des Großmärtyrers Prokopios” has this file name.");
  });
});

test("an emptied file name under closed details is shown when Create refuses it", async () => {
  const { app } = await openExamples(open);
  await app.press("role:button[New prayer]");
  await fill(app, "id:new-title", "Neu");
  await app.press("id:new-details");
  await app.clear("label:File name");
  await app.press("id:new-details");
  await app.press("id:create-prayer");
  await app.waitFor("text:Enter a file name.");
  // Said once, at the field.
  expect(app.shows("id:new-file-name")).toBe(true);
  const said = app.texts("role:alert");
  expect(said).toEqual(["Enter a file name."]);
});
