/** SVG and PDF pictures: chosen, shown on the pages and vector in the exported PDF. */
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { frames, openExamples, openPrayer, scratchDir } from "./helpers";
import { pdf, SVG } from "./pictures";

/** The app on the pages; the file dialogs answer with `picked` and `target`. */
async function openPages(files: Record<string, string>) {
  const dir = scratchDir("pictures");
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(`${dir}/${name}`, text);
  const chosen = { picked: "", target: `${dir}/out.pdf` };
  const { app } = await openExamples(open, {
    modules: { "nsh/desktop": { "FileDialog.openFile": () => chosen.picked, "FileDialog.saveFile": () => chosen.target } },
  });
  await openPrayer(app, "ostergebete");
  await app.press("role:button[Pages]");
  await app.waitFor("id:page:1");
  await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
  await app.wait(200);
  return { app, dir, chosen };
}

const insertsShown = (app: App) => frames(app).filter((f) => f.id.startsWith("insert:"));
const problems = (app: App) => app.texts("id:print-problems").join();

async function addImage(app: App) {
  await app.press("id:print-insert");
  await app.press("text:Image…");
  await app.wait(900);
}

/** The exported book, and how often `what` stands in it. */
async function exported(app: App, path: string) {
  await app.press("id:export-pdf");
  await app.wait(1500);
  const text = Buffer.from(await readFile(path)).toString("latin1");
  return (what: string) => text.split(what).length - 1;
}

describe("vector pictures", () => {
  test("an SVG goes on the page and into the PDF as drawing", async () => {
    const { app, dir, chosen } = await openPages({ "cross.svg": SVG });
    chosen.picked = `${dir}/cross.svg`;
    await addImage(app);
    expect(insertsShown(app).length).toBe(1);
    const [mark] = insertsShown(app);
    // 3 by 2, as the drawing says.
    expect(mark!.width / mark!.height).toBeCloseTo(1.5, 1);
    expect(app.shows("id:print-problems")).toBe(false);
    const count = await exported(app, chosen.target);
    expect(count("/Subtype/Image")).toBe(0);
  });

  test("a PDF goes on the page and is embedded in the PDF", async () => {
    const { app, dir, chosen } = await openPages({ "sign.pdf": pdf() });
    chosen.picked = `${dir}/sign.pdf`;
    await addImage(app);
    const [mark] = insertsShown(app);
    expect(mark!.width / mark!.height).toBeCloseTo(1.5, 1);
    expect(app.shows("id:print-problems")).toBe(false);
    const count = await exported(app, chosen.target);
    expect(count("/Subtype/Form")).toBeGreaterThan(0);
  });

  test("one that cannot be read is named in the problems", async () => {
    const { app, dir, chosen } = await openPages({ "torn.pdf": "%PDF-1.7\nnothing" });
    chosen.picked = `${dir}/torn.pdf`;
    await addImage(app);
    expect(problems(app)).toContain("1 problem");
    await app.press("id:print-problems");
    expect(app.shows("text:Image cannot be read")).toBe(true);
  });
});
