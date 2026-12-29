/** Run like perf-print.test.tsx, on its own so that marks never interleave. */
import { expect, open, test, type App } from "nsh/test";
import { mkdir, readFile, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { APP, frames, scratchDir } from "./helpers";

const run = process.env.PRAYER_EDITOR_TIMING ? test : test.skip;

async function removeFixture(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) await removeFixture(path);
    else await unlink(path);
  }
  await rmdir(dir);
}

async function makeLibrary(dir: string, count: number) {
  const lorem = JSON.parse(await readFile(`${APP}/../../packages/app/tests/fixtures/perf/lorem-300.json`, "utf8"));
  const source = lorem.structure;
  lorem.id = "lorem-1170";
  lorem.variants[0].title = "Lorem prayer";
  lorem.structure = Array.from({ length: 1170 }, (_, i) => ({ ...source[i % source.length], id: `b${i}` }));
  await writeFile(`${dir}/lorem-1170.json`, JSON.stringify(lorem));
  for (let i = 1; i < count; i++) {
    const id = `prayer-${String(i).padStart(4, "0")}`;
    const col = { lang: "en", variant: "standard" };
    await writeFile(`${dir}/${id}.json`, JSON.stringify({
      id, type: "prayer", variants: [{ ...col, title: `Prayer ${i}`, license: "unknown", source: "test" }],
      structure: [{ id: "b1", kind: "verse", translations: [{ ...col, lines: ["Lord, have mercy."] }] }],
    }));
  }
}

for (const count of [500, 2000]) run(`perf Library of ${count}`, async () => {
  const dir = scratchDir(`perf-${count}`);
  const mark = (step: string) => console.log(`MARK library-${count}-${step} ${Date.now()}`);
  await mkdir(dir, { recursive: true });
  let opened: App | undefined;
  try {
    await makeLibrary(dir, count);
    const app = opened = await open("./PerfLibraryApp.tsx", {
      width: 1280, height: 840, colorScheme: "light",
      storage: {
        "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
        "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
        "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
      },
    });
    const ready = (name: string) => app.waitUntil(() => app.storage()[`perf-${name}`] === "done", { timeout: 30000 });
    await ready("all-read");
    await app.waitFor("text:Lorem prayer");
    mark("open");
    await app.press("id:prayer:lorem-1170");
    await app.waitFor("role:button[Prayer settings]");
    await app.wait(1200);
    const cell = frames(app).find(f => f.id.startsWith("cell:") && f.y > 200 && f.y < 600)!;
    await app.press(`id:${cell.id}`);
    await app.keyboard.press("x");
    await app.wait(900);
    mark("undo");
    await app.keyboard.press("mod+z");
    await app.wait(900);
    await app.keyboard.press("mod+f");
    await app.press("role:button[Toggle replace]");
    await app.type("id:replace-input", "sample");
    await app.clear("id:find-input");
    await app.type("id:find-input", "lore");
    await app.wait(500);
    mark("find");
    await app.type("id:find-input", "m");
    await ready("find");
    await app.press("role:button[Replace all]");
    await app.waitFor("text:Replace all?");
    mark("replace");
    await app.press("id:confirm");
    await app.wait(1200);
    await app.keyboard.press("escape");
    await app.waitFor("id:dirty-dot");
    mark("save");
    await app.keyboard.press("mod+s");
    await ready("save");
    await app.press("role:button[Pages]");
    await app.waitFor("id:export-pdf");
    await app.wait(2500);
    mark("pdf");
    await app.press("id:export-pdf");
    await app.waitFor("text:Exported", { timeout: 30000 });
    console.log(`TIMING picture pdf t ${Date.now()}`);
    await app.wait(20);
    mark("done");
    expect(new TextDecoder().decode((await readFile(`${dir}/book.pdf`)).slice(0, 5))).toBe("%PDF-");
  } finally {
    opened?.dispose();
    await removeFixture(dir);
  }
}, 300000);
