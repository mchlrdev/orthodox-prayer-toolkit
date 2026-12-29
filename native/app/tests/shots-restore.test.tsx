/**
 * Restoring unsaved work, in pictures: the question with one row and with
 * several, and the banner over a newer file. Its own run of tests/shots.sh,
 * with a data folder.
 */
import { open, test, type App } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { APP, copyLibrary } from "./helpers";

const picture = process.env.PRAYER_TOOLKIT_REAL_INPUT === "shots-restore" ? test : test.skip;
const FOLDER = `${APP}/target/shots-libs/data/recovery`;

/** `Recovery.mark` (FNV-1a and the length), for the copy of a file that did not change. */
function mark(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return `${hash.toString(16).padStart(16, "0")}-${bytes.length}`;
}

type Left = { id: string; title: string; age: number; changedSince?: boolean; import?: boolean };

/** Copies an app that stopped would have left of the Library `dir`. */
let n = 0;
async function leftovers(dir: string, lefts: readonly Left[]): Promise<void> {
  await mkdir(FOLDER, { recursive: true });
  for (const left of lefts) {
    const path = left.import ? "" : `${left.id}.json`;
    let data: object = {};
    if (!left.import) {
      const file = await readFile(`${dir}/${path}`, "utf8");
      const prayer = { ...JSON.parse(file), book: "x" };
      data = { prayer, edited: true, base: left.changedSince ? "0" : mark(file), layout: null };
    }
    const copy = { format: 1, kind: left.import ? "import" : "prayer", root: dir, path, id: left.id, title: left.title, time: Date.now() - left.age, data };
    await writeFile(`${FOLDER}/gone-picture${++n}~${n}.json`, JSON.stringify(copy));
  }
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const OSTERN: Left = { id: "ostergebete", title: "Ostergebete", age: MINUTE };

async function ask(theme: "light" | "dark", lefts: readonly Left[]): Promise<App> {
  const dir = await copyLibrary();
  await leftovers(dir, lefts);
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    colorScheme: theme,
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.appearance-prefs": JSON.stringify({ colorScheme: theme }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.press("text:examples");
  await app.waitFor("id:recovery-list", { timeout: 10_000 });
  await app.wait(600);
  return app;
}

for (const theme of ["light", "dark"] as const) {
  const shoot = (app: App, name: string) => app.screenshot(`${APP}/.nsh/shots/${name}-${theme}.png`);

  picture(`${theme}: one row`, async () => {
    await shoot(await ask(theme, [OSTERN]), "28-restore");
  });

  picture(`${theme}: several rows, one saved again since`, async () => {
    const app = await ask(theme, [
      { id: "tropar-prokopios", title: "Tropar des Großmärtyrers Prokopios", age: 3 * DAY, changedSince: true },
      { ...OSTERN, age: DAY },
      { id: "morgen", title: "Morgengebete", age: MINUTE, import: true },
    ]);
    await shoot(app, "29-restore-several");
  });

  picture(`${theme}: the banner over a newer file`, async () => {
    const app = await ask(theme, [{ ...OSTERN, changedSince: true }]);
    await app.press("id:restore");
    await app.waitFor("id:save-restored", { timeout: 10_000 });
    await app.wait(800);
    await shoot(app, "30-restore-banner");
  });
}
