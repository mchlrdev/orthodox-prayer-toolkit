/**
 * A title of only spaces. A Prayer already on disk with one opens and can be
 * edited (a warning); nothing is written with one, and a title emptied in the
 * settings keeps the old one until something is typed.
 */
import { describe, expect, open, test } from "nsh/test";
import { fill, onDisk, openExamples, openPrayer, prayerOnDisk } from "./helpers";

const BLANK = JSON.stringify({
  id: "leer",
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "   ", license: "unknown", source: "test" }],
  structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "Amen." }] }],
});

describe("a Prayer on disk with a title of spaces", () => {
  test("opens and is edited; Save is refused until the title is given", async () => {
    const { app, dir } = await openExamples(open, {}, { "leer.json": BLANK });
    await openPrayer(app, "leer");
    await app.waitFor("id:issues");
    expect(app.texts("id:issues").join()).toContain("1 issue");
    await app.press("id:issues");
    await app.waitFor("Fix these before saving.");
    expect(app.shows("role:button[The de / standard title is empty.]")).toBe(true);
    await app.keyboard.press("escape");

    await app.press("id:add-block");
    await app.wait(300);
    await app.keyboard.press("mod+s");
    await app.waitFor("text:“leer”: The de / standard title is empty.");
    expect(await onDisk(dir, "leer.json")).toBe(BLANK);

    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:language:0");
    await fill(app, "label:Title", "Leere");
    await app.press("role:button[Close]");
    await app.wait(300);
    await app.keyboard.press("mod+s");
    await app.wait(600);
    expect((await prayerOnDisk(dir, "leer")).variants[0]!.title).toBe("Leere");
  });
});

describe("a title emptied in Prayer settings", () => {
  test("says so at the field and keeps the old one", async () => {
    const { app, dir } = await openExamples(open);
    const before = await onDisk(dir, "ostergebete.json");
    await openPrayer(app, "ostergebete");
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:language:0");
    await app.clear("label:Title");
    // Past the idle commit, then on to the next field.
    await app.wait(1200);
    await app.type("label:Source", "");
    await app.waitFor("text:Required");
    await app.press("role:button[Close]");
    await app.wait(300);
    expect(await app.enabled("id:save")).toBe(false);
    expect(await onDisk(dir, "ostergebete.json")).toBe(before);
  });
});
