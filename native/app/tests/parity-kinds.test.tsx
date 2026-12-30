import { describe, expect, open, test } from "nsh/test";
import { cells, onDisk, openExamples, openPrayer, prayerOnDisk, fill } from "./helpers";

const ID = "tropar-prokopios";
const styles = async (dir: string) => JSON.parse((await onDisk(dir, ".orthodox-prayer-toolkit/styles.json"))!);

/** Library settings → Kind styles, where a new Kind is made. */
async function addKind(app: Awaited<ReturnType<typeof open>>, id: string) {
  await app.press("role:button[Kind styles]");
  await app.press("text:Add kind");
  await fill(app, "id:new-kind", id);
  await app.submit("id:new-kind");
  await app.waitFor(`id:style:${id}`);
  await app.press("role:button[Close]");
}

/** Gives the first Block a Kind from the floating bar. */
async function give(app: Awaited<ReturnType<typeof open>>, kind: string) {
  await app.hover(`id:${cells(app)[0]!.id}`);
  await app.waitFor("id:kind-trigger");
  await app.press("id:kind-trigger");
  await app.press(`role:button[${kind}]`);
}

async function withKind() {
  const { app, dir } = await openExamples(open);
  await openPrayer(app, ID);
  await addKind(app, "antwort");
  return { app, dir };
}

describe("kinds", () => {
  test("add: in the Library's list, declared in a Prayer once a Block takes it", async () => {
    const { app, dir } = await withKind();
    expect(Object.keys(await styles(dir))).toContain("antwort");
    expect(JSON.stringify((await prayerOnDisk(dir, ID)).kinds ?? [])).not.toContain("antwort");
    await give(app, "antwort");
    // The bar says so at once.
    await app.waitFor("role:button[Kind of block 1: antwort]");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect(JSON.stringify((await prayerOnDisk(dir, ID)).kinds)).toContain("antwort");
  });

  test("a style change is written to styles.json at once", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.press("role:button[Kind styles]");
    await app.press("id:style:verse");
    const before = (await styles(dir)).verse.fontWeight ?? "400";
    await app.press("text:Bold");
    await app.wait(300);
    expect((await styles(dir)).verse.fontWeight).not.toBe(before);
  });

  test("rename and delete a custom kind", async () => {
    const { app } = await withKind();
    await give(app, "antwort");
    const edit = async (name: string) => {
      await app.hover(`id:${cells(app)[0]!.id}`);
      await app.press("id:kind-trigger");
      await app.press(`role:button[Edit kind ${name}]`);
    };
    await edit("antwort");
    await fill(app, "id:kind-name", "erwiderung");
    await app.press("role:button[Done]");
    await app.waitFor("Kind renamed");
    await edit("erwiderung");
    await app.press("id:delete-kind");
    await app.wait(400);
    await app.press("id:delete-kind");
    await app.wait(300);
    expect(app.shows("role:button[Kind of block 1: erwiderung]")).toBe(false);
  });

  test("block chrome: the picker changes the Kind and its pencil opens Edit kind", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    await app.hover(`id:${cells(app)[0]!.id}`);
    await app.waitFor("id:kind-trigger");
    await app.press("id:kind-trigger");
    await app.press("role:button[Heading]");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect((await prayerOnDisk(dir, ID)).structure[0].kind).toBe("heading");
    await app.hover(`id:${cells(app)[0]!.id}`);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind Verse]");
    expect(app.shows("Edit kind “Verse”")).toBe(true);
  });

  test("block chrome: move and delete, undone by Cmd+Z", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, "ostergebete");
    const order = async () => (await prayerOnDisk(dir, "ostergebete")).structure.map((b: { id: string }) => b.id);
    const before = await order();
    await app.hover(`id:${cells(app)[0]!.id}`);
    await app.press("id:bar-down");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect((await order())[1]).toBe(before[0]);
    await app.hover(`id:${cells(app)[0]!.id}`);
    await app.press("id:bar-remove");
    expect(app.enabled("id:save")).toBe(true);
    // Undone: the draft is what the file holds again.
    await app.keyboard.press("mod+z");
    await app.wait(200);
    expect(app.enabled("id:save")).toBe(false);
    expect(await order()).toHaveLength(before.length);
  });
});
