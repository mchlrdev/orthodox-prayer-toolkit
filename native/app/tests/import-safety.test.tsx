/** Import: nothing is mixed up between files. */
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, writeFile } from "fs/promises";
import { APP, openExamples, scratchDir } from "./helpers";

const url = (path: string) => `file://${encodeURI(path)}`;

async function openImport(app: App): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
}

describe("another file in the Import dialog", () => {
  test("one that cannot be read leaves the earlier file as it was, and says which it is", async () => {
    const { app } = await openExamples(open);
    const at = scratchDir("files");
    await mkdir(at, { recursive: true });
    await writeFile(`${at}/empty.txt`, "");
    await openImport(app);
    await app.dropFiles("id:import-drop", [url(`${APP}/tests/fixtures/import/page.pdf`)]);
    await app.waitFor("text:page.pdf", { timeout: 20_000 });
    await app.dropFiles("id:import-drop", [url(`${at}/empty.txt`)]);
    await app.waitFor("role:alert", { timeout: 20_000 });
    expect(app.texts("role:alert").join(" ")).toBe("“empty.txt”: No text found in this file.");
    expect(app.shows("text:page.pdf")).toBe(true);
    expect(app.shows("text:empty.txt")).toBe(false);
    expect(app.enabled("id:import-submit")).toBe(true);
  });
});
