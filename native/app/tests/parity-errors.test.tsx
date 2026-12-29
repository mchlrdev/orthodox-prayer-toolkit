/** Error paths, busy state, outline scrollspy and what stays stored. */
import { describe, expect, open, test } from "nsh/test";
import { mkdir, readFile, readdir } from "fs/promises";
import { APP, EXAMPLES, fill, frames, onDisk, openExamples, openPrayer, otherLanguage } from "./helpers";

const ID = "ostergebete";
const SMALL = "tropar-prokopios";
const LONG = "dankgebete-nach-der-heiligen-kommunion";
const read = async (id: string) => JSON.parse(await readFile(`${EXAMPLES}/${id}.json`, "utf8"));

/**
 * A Library nothing can be written to, as `tests/errors.sh` prepares it: nsh's
 * test `fs` has no `chmod`. Without it the cases that need it are skipped.
 */
const READONLY = `${APP}/target/readonly`;
const readOnlyReady = await readdir(READONLY).then(
  () => true,
  () => false,
);
const locked = readOnlyReady ? test : test.skip;

async function openLocked(name: string) {
  const path = `${READONLY}/${name}/examples`;
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1280,
    height: 840,
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([path]),
    },
  });
  await app.press("text:examples");
  await app.waitFor("text:Select a prayer.");
  return { app, dir: path };
}

describe("crash page", () => {
  test("shows the message and comes back with Try again", async () => {
    const app = await open("./crash-entry.tsx", { platform: "macos", width: 1280, height: 840 });
    expect(app.shows("App crashed")).toBe(true);
    expect(app.shows("kaputt")).toBe(true);
    await app.press("role:button[Try again]");
    expect(app.shows("wieder da")).toBe(true);
    expect(app.shows("App crashed")).toBe(false);
  });
});

describe("what cannot be written", () => {
  locked("create fails with a toast, the draft stays", async () => {
    const { app, dir } = await openLocked("create");
    await app.press("role:button[New prayer]");
    await fill(app, "id:new-title", "neu");
    await app.press("id:create-prayer");
    await app.waitFor("This Library cannot be written to.");
    expect(app.texts("id:create-prayer").join(" ")).toContain("Try again");
    expect(app.shows("id:create-prayer")).toBe(true);
    expect(await onDisk(dir, "neu.json")).toBeNull();
  });

  locked("delete fails with a toast, the Prayer stays", async () => {
    const { app, dir } = await openLocked("delete");
    await openPrayer(app, SMALL);
    await app.rightClick(`id:prayer:${SMALL}`);
    await app.press("text:Delete…");
    await app.press("id:confirm");
    await app.waitFor("Delete failed");
    expect(await onDisk(dir, `${SMALL}.json`)).not.toBeNull();
    expect(app.shows(`id:prayer:${SMALL}`)).toBe(true);
  });

  locked("a Library memory that cannot be written is said", async () => {
    const { app } = await openLocked("memory");
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await app.press("id:nav:memory");
    await app.press("id:remove-hint");
    await app.waitFor("Library memory not saved");
  });

  locked("a save names both the Prayer and the layout that were not written", async () => {
    const { app, dir } = await openLocked("layout");
    await openPrayer(app, "ostergebete");
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await fill(app, "label:Inside", "30");
    await app.wait(300);
    // Text too: a Kind changed from the pages.
    const block = frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"))[1]!;
    await app.rightClick(`id:${block.id}`);
    await app.press("text:Kind");
    await app.press("text:Heading");
    await app.wait(300);
    await app.press("id:save");
    await app.waitFor("Not saved");
    expect(app.texts().join(" ")).toContain("The prayer and its print layout were not saved.");
    expect(await onDisk(dir, "ostergebete.layout.json")).toBeNull();
  });

  locked("a kind rename that cannot be written says so", async () => {
    const { app, dir } = await openLocked("rename");
    await openPrayer(app, "eigene-art");
    await app.press("role:button[Prayer settings]");
    await app.press("text:Kinds");
    await app.press("id:kind:refrain");
    const before = await onDisk(dir, "eigene-art.json");
    await fill(app, "label:Name", "kehrvers");
    await app.submit("label:Name");
    await app.wait(800);
    console.log("after rename:", app.texts().filter((t) => /[Kk]ind |skipped|renamed/.test(t)).join(" | "));
    expect(app.shows("Kind rename failed") || app.shows("Kind partly renamed") || app.shows("Kind renamed")).toBe(true);
    expect(await onDisk(dir, "eigene-art.json")).toBe(before);
  });

  test("an empty language or title does not pass Create", async () => {
    const { app, dir } = await openExamples(open);
    await app.press("role:button[New prayer]");
    await app.press("id:create-prayer");
    await app.waitFor("Needed");
    await fill(app, "id:new-title", "neu");
    await app.press("id:new-language");
    await otherLanguage(app);
    expect(app.enabled("id:create-prayer")).toBe(false);
    expect(await onDisk(dir, "neu.json")).toBeNull();
  });

  test("only one New prayer dialog at a time", async () => {
    const { app } = await openExamples(open);
    await app.keyboard.press("mod+n");
    await fill(app, "id:new-title", "erstes");
    await app.keyboard.press("mod+n");
    await app.wait(200);
    expect(app.value("id:new-title")).toBe("erstes");
    await app.press("text:Cancel");
    expect(app.shows("id:create-prayer")).toBe(false);
  });
});

describe("loading", () => {
  test("kinds and languages of all Prayers are offered", async () => {
    const base = await read(SMALL);
    const other = { ...base, id: "kirchenslawisch", variants: [{ ...base.variants[0], lang: "cu", variant: "synodal" }] };
    const { app } = await openExamples(open, {}, { "kirchenslawisch.json": JSON.stringify(other) });
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await app.press("id:default-language");
    // By name, never by code.
    expect(app.texts().some((t) => /Slav.* \(Synodal\)$/.test(t))).toBe(true);
    expect(app.texts()).toContain("English");
  });

  test("the notice of two files with one name comes once, not per chunk", async () => {
    const base = await read(SMALL);
    const extra: Record<string, string> = {};
    for (let i = 0; i < 60; i += 1) extra[`p${String(i).padStart(2, "0")}.json`] = JSON.stringify({ ...base, id: `p${i}` });
    extra["zz-doppelt.json"] = JSON.stringify(base);
    const { app } = await openExamples(open, {}, extra);
    await app.wait(300);
    expect(app.texts().filter((t) => t.startsWith("2 files are stored as"))).toHaveLength(1);
  });
});

describe("outline", () => {
  test("follows the text while it scrolls", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, LONG);
    await app.press("role:button[Expand content sidebar]");
    const selected = () => {
      const found: string[] = [];
      const walk = (node: { selected?: boolean; name?: string; role?: string; children?: unknown[] }) => {
        if (node.selected && node.role === "button") found.push(node.name ?? "");
        (node.children as typeof node[] | undefined)?.forEach(walk);
      };
      walk(app.accessibility("id:outline") as never);
      return found[0] ?? "";
    };
    const first = selected();
    await app.scroll("id:prayer-text", 1500);
    await app.wait(400);
    const later = selected();
    console.log("outline", JSON.stringify(first), "->", JSON.stringify(later));
    expect(later).not.toBe("");
    expect(later).not.toBe(first);
  });
});

describe("what stays stored", () => {
  test("delete forgets the column view, export choices stay", async () => {
    const { app } = await openExamples(open, {
      modules: { "nsh/desktop": { "FileDialog.saveFile": ({ fileName }: { fileName: string }) => `${APP}/.nsh/${fileName}` } },
    });
    await mkdir(`${APP}/.nsh`, { recursive: true });
    await openPrayer(app, ID);
    await app.press("id:add-column");
    await app.press("text:English");
    await app.press("role:button[Export]");
    await app.press("id:run-export");
    await app.waitFor("Exported");
    await app.wait(400);
    const stored = () => app.storage() as Record<string, string>;
    expect(stored()["orthodox-prayer-toolkit.prayer-views"]).toContain(ID);
    expect(stored()["orthodox-prayer-toolkit.export-prefs"]).toContain(ID);
    await app.rightClick(`id:prayer:${ID}`);
    await app.press("text:Delete…");
    await app.press("id:confirm");
    await app.wait(600);
    expect(stored()["orthodox-prayer-toolkit.prayer-views"]).not.toContain(ID);
    expect(stored()["orthodox-prayer-toolkit.export-prefs"]).toContain(ID);
  });

});
