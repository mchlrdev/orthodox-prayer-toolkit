/**
 * Times the print view in a release build on lorem-1170, two columns. Skipped
 * unless timing is on:
 *   PRAYER_EDITOR_TIMING=1 nsh test tests/perf-print.test.tsx --release --target macos --headless -v > /tmp/perf.log 2>&1
 *   python3 tests/perf-summary.py /tmp/perf.log
 */
import { open, test, type App } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { APP, copyLibrary, EXAMPLES, frames } from "./helpers";

const mark = (name: string) => console.log(`MARK ${name} ${Date.now()}`);
const run = process.env.PRAYER_EDITOR_TIMING ? test : test.skip;
const BLOCKS = 1170;

const blocks = (app: App) => frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"));

run("perf print lorem-1170", async () => {
  const lorem = JSON.parse(await readFile(`${APP}/../../packages/app/tests/fixtures/perf/lorem-300.json`, "utf8"));
  const source = lorem.structure;
  lorem.id = "lorem-1170";
  lorem.structure = Array.from({ length: BLOCKS }, (_, i) => ({ ...source[i % source.length], id: `b${i}` }));
  const dir = await copyLibrary({ "lorem-1170.json": JSON.stringify(lorem) });
  const styles = ".orthodox-prayer-toolkit/styles.json";
  await mkdir(`${dir}/.orthodox-prayer-toolkit`, { recursive: true });
  await writeFile(`${dir}/${styles}`, await readFile(`${EXAMPLES}/${styles}`, "utf8"));
  // A release build ignores PRAYER_TOOLKIT_LIBRARY: open it as a recent one.
  const app = await open("./PerfLibraryApp.tsx", {
    width: 1280,
    height: 840,
    colorScheme: "light",
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.wait(1000);
  await app.press(`text:${dir.split("/").pop()}`);
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await app.press("id:prayer:lorem-1170");
  await app.waitFor("role:button[Prayer settings]", { timeout: 30000 });
  await app.wait(1000);
  await app.press("id:add-column");
  await app.waitFor("text:English");
  await app.press("text:English");
  await app.wait(2000);

  const toggle = () => app.press("role:button[Pages] >> nth=0");
  mark("print-open");
  await toggle();
  await app.wait(4000);
  mark("book-pdf");
  await app.press("id:export-pdf");
  await app.waitFor("text:Exported");
  await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
  await app.wait(1500);

  // A field takes each value as it arrives: pasted whole, one value is one change.
  const set = async (step: string, field: string, value: string) => {
    await app.clear(field);
    await app.wait(200);
    mark(step);
    await app.paste(field, { text: value });
  };
  for (let i = 0; i < 5; i++) {
    await set("print-margin", "label:Inside", String(20 + i));
    await app.wait(1500);
  }
  await app.press(`id:${blocks(app)[1]!.id}`);
  await app.waitFor("label:Size");
  await app.wait(800);
  for (let i = 0; i < 5; i++) {
    await set("print-size", "label:Size", String(11.5 + i / 2));
    await app.wait(2000);
  }

  for (let i = 0; i < 3; i++) {
    mark("to-text");
    await toggle();
    await app.wait(2000);
    const cell = frames(app).filter((f) => f.id.startsWith("cell:") && f.y > 250 && f.height > 30)[0]!;
    await app.press(`id:${cell.id}`);
    await app.wait(300);
    await app.keyboard.press("x");
    await app.wait(600);
    mark("print-switch");
    await toggle();
    await app.wait(2500);
  }
  // Typing on the pages: a caret into a Block in view, then keys.
  const shown = blocks(app).filter((f) => f.y > 200 && f.y < 600)[0]!;
  await app.press(`id:${shown.id}`, { position: { x: shown.width / 2, y: 6 } });
  await app.wait(1500);
  for (let i = 0; i < 20; i++) {
    mark("page-key");
    await app.keyboard.press(i % 6 === 5 ? "space" : "x");
    await app.wait(250);
  }
  mark("done");
}, 300000);
