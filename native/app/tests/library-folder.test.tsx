/**
 * The Library's folders. One that is not there: said, nothing makes it, work
 * stays; back, it goes on. One moved in or out from outside is noticed.
 */
import { describe, expect, open, test } from "nsh/test";
import { mkdir, readFile, readdir, rename, writeFile } from "fs/promises";
import { openExamples, openPrayer, prayerOnDisk, scratchDir } from "./helpers";

const ID = "ostergebete";
const GONE = "The Library folder is not there";
const there = (path: string) =>
  readdir(path).then(
    () => true,
    () => false,
  );

describe("a Library folder that is not there", () => {
  test("is said, is never made again by any write, and goes on when it is back", async () => {
    const { app, dir } = await openExamples((_entry, options) => open("./gone-entry.tsx", options));
    await openPrayer(app, ID);
    await rename(dir, `${dir}-away`);
    await app.keyboard.press("mod+shift+8");
    await app.waitFor("text:Unsaved");
    await app.press("id:save");
    await app.waitFor("id:library-gone");
    expect(app.texts("id:library-gone").join(" ")).toContain(GONE);
    // The list and the work stay.
    expect(app.shows(`id:prayer:${ID}`)).toBe(true);
    expect(app.shows("text:Unsaved")).toBe(true);

    await app.keyboard.press("mod+shift+7");
    await app.waitUntil(() => app.storage().writes !== undefined);
    const said = JSON.parse(app.storage().writes!) as [string, string][];
    expect(said.length).toBe(13);
    for (const [name, message] of said) expect(`${name}: ${message}`).toBe(`${name}: ${GONE}`);
    expect(await there(dir)).toBe(false);

    await app.press("id:retry-library");
    await app.wait(300);
    expect(app.shows("id:library-gone")).toBe(true);
    expect(await there(dir)).toBe(false);

    await rename(`${dir}-away`, dir);
    await app.press("id:retry-library");
    await app.waitUntil(() => !app.shows("id:library-gone"));
    await app.press("id:save");
    await app.waitUntil(() => !app.shows("text:Unsaved"));
    expect((await prayerOnDisk(dir, ID)).description).toBe("typed while it was away");
  });
});

describe("a folder in the Library", () => {
  test("moved in and out from outside: the list follows", async () => {
    const { app, dir } = await openExamples(open);
    const outside = scratchDir("moved");
    await mkdir(`${outside}/sub`, { recursive: true });
    const prayer = JSON.parse(await readFile(`${dir}/${ID}.json`, "utf8"));
    await writeFile(`${outside}/sub/moved.json`, JSON.stringify({ ...prayer, id: "moved" }));
    await rename(`${outside}/sub`, `${dir}/sub`);
    await app.waitFor("id:prayer:moved");
    await rename(`${dir}/sub`, `${outside}/sub`);
    await app.waitUntil(() => !app.shows("id:prayer:moved"));
    expect(app.shows(`id:prayer:${ID}`)).toBe(true);
  });
});
