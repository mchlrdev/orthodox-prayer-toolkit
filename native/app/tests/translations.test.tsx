/** Translations as in the old app: a language code and an edition, typed freely; no names, no list. */
import { describe, expect, open, test } from "nsh/test";
import { openExamples, openPrayer, prayerOnDisk } from "./helpers";

const ID = "tropar-prokopios";

describe("translations", () => {
  test("columns are named by code and edition; a new one is typed", async () => {
    const { app, dir } = await openExamples(open);
    await openPrayer(app, ID);
    expect(app.texts()).toContain("de / standard");
    await app.press("id:add-column");
    if (app.shows("text:New translation…")) await app.press("text:New translation…");
    expect(app.shows("text:Language Code")).toBe(true);
    expect(app.value("id:new-translation-edition")).toBe("standard");
    await app.type("id:new-translation-code", "cu");
    await app.clear("id:new-translation-edition");
    await app.type("id:new-translation-edition", "kyiv");
    await app.press("id:new-translation-add");
    expect(app.shows("id:chip:cu::kyiv")).toBe(true);
    expect(app.texts()).toContain("cu / kyiv");
    await app.press("id:save");
    await app.waitFor("Saved");
    expect((await prayerOnDisk(dir, ID)).variants.at(-1)).toMatchObject({ lang: "cu", variant: "kyiv" });
  });
});
