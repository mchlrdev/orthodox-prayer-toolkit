/**
 * Parity points that need the platform's own input:
 *   PRAYER_TOOLKIT_LIBRARY=<a copy of examples> nsh test tests/parity-mac.test.tsx --target macos --headless
 */
import { expect, open, test } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { APP, pressCell, cells } from "./helpers";

const SEEN = { "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }) };

test("Find starts with the words selected in the text", async () => {
  if (!process.env.PRAYER_TOOLKIT_LIBRARY) throw new Error("set PRAYER_TOOLKIT_LIBRARY to a copy of examples");
  const app = await open("../App.tsx", { width: 1280, height: 840, colorScheme: "light", storage: SEEN });
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await app.press("id:prayer:ostergebete");
  await app.waitFor("role:button[Prayer settings]");
  await app.wait(600);
  await pressCell(app, cells(app)[0]!.id, 20, 8);
  await app.keyboard.press("mod+left");
  await app.keyboard.press("mod+shift+right");
  await app.keyboard.press("mod+f");
  await app.wait(400);
  const query = app.value("id:find-input") ?? "";
  console.log("query", JSON.stringify(query));
  expect(query.length).toBeGreaterThan(3);
  await app.screenshot(`${APP}/.nsh/shots/find-selection.png`);
});

/** A Prayer whose only Block has the id every new Prayer starts with. */
const lone = (id: string, text: string) =>
  `${JSON.stringify(
    {
      id,
      type: "prayer",
      variants: [{ lang: "de", variant: "standard", title: id, license: "unknown", source: "test" }],
      structure: [{ id: "v1", kind: "verse", translations: [{ lang: "de", variant: "standard", text }] }],
      meta: {},
    },
    null,
    2,
  )}\n`;

test("typing stays with its Prayer when Block ids repeat", async () => {
  const dir = process.env.PRAYER_TOOLKIT_LIBRARY;
  if (!dir) throw new Error("set PRAYER_TOOLKIT_LIBRARY to a copy of examples");
  await writeFile(`${dir}/aaa.json`, lone("aaa", "Erstes"));
  await writeFile(`${dir}/bbb.json`, lone("bbb", "Zweites"));
  const app = await open("../App.tsx", { width: 1280, height: 840, colorScheme: "light", storage: SEEN });
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await app.press("id:prayer:aaa");
  await app.waitFor("role:button[Prayer settings]");
  await app.wait(600);
  await pressCell(app, cells(app)[0]!.id, 200, 10);
  await app.keyboard.press("mod+right");
  await app.keyboard.press("q");
  // Away before the pause that would commit it.
  await app.press("id:prayer:bbb");
  await app.wait(100);
  await app.keyboard.press("z");
  await app.wait(600);
  await app.keyboard.press("mod+shift+s");
  await app.wait(600);
  expect(JSON.parse(await readFile(`${dir}/aaa.json`, "utf8")).structure[0].translations[0].lines).toEqual(["Erstesq"]);
  expect(await readFile(`${dir}/bbb.json`, "utf8")).toBe(lone("bbb", "Zweites"));
});
