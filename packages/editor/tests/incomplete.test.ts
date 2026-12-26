// @vitest-environment jsdom
/** A Library that cannot be read whole: it opens, says what it cannot read, and claims nothing about the rest. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { STYLES_PATH } from "./memoryToolkit";

import { startSession } from "./sessionHarness";

const a = samplePrayer("a", "a");
const own = { ...samplePrayer("b", "b"), structure: [{ ...a.structure[0]!, kind: "hymn" }], kinds: [{ id: "hymn" }] };
const STYLES = JSON.stringify({ hymn: { color: "#111111" }, gone: { color: "#222222" } });
let app: Awaited<ReturnType<typeof startSession>>;
beforeEach(() => vi.resetModules());
afterEach(() => app.unmount());

const start = (files: Record<string, string>, change?: (toolkit: Parameters<NonNullable<Parameters<typeof startSession>[1]>>[0]) => void) =>
  startSession(files, change);

describe("one file that cannot be read", () => {
  it("is marked, and the scan ends", async () => {
    app = await start({ "a.json": prayerFileText(a), "locked.json": "x" }, (toolkit) => {
      const read = toolkit.api.readTexts;
      toolkit.api.readTexts = async (root, paths) => read(root, paths.filter((p) => p !== "locked.json"));
    });
    expect(app.session.library!.scanComplete).toBe(true);
    const locked = app.session.library!.entries.find((e) => e.path === "locked.json")!;
    expect(locked).toMatchObject({ valid: false, readable: false, scanned: true });
    expect(locked.errors[0]!.message).toBe("The file cannot be read.");
  });
});

describe("a Kind rename over files whose Kinds are unknown", () => {
  const files = { "b.json": prayerFileText(own), "a.json": prayerFileText(a), "cut.json": '{"structure":[{"kind":"hymn"', "locked.json": "x" };
  const locked = (toolkit: Parameters<NonNullable<Parameters<typeof startSession>[1]>>[0]) => {
    const read = toolkit.api.readTexts;
    toolkit.api.readTexts = async (root, paths) => read(root, paths.filter((p) => p !== "locked.json"));
  };

  it("is refused and names them", async () => {
    app = await start(files, locked);
    await app.open("b.json");
    app.notices.length = 0;
    await act(async () => app.session.requestKindRename("hymn", "chant"));
    expect(app.toolkit.files["b.json"]).toBe(prayerFileText(own));
    expect(app.session.pendingKindRename).toBeNull();
    expect(app.notices).toEqual([
      { color: "accent", title: "Cannot rename kind", message: "Fix first: “cut” (damaged), “locked” (cannot be read)" },
    ]);
  });

  it("that could not rewrite every Prayer is partly done", async () => {
    const other = { ...own, id: "c" };
    app = await start({ "b.json": prayerFileText(own), "c.json": prayerFileText(other) });
    await act(async () => app.session.requestKindRename("hymn", "chant"));
    app.toolkit.failWrites.add("c.json");
    app.notices.length = 0;
    await act(async () => app.session.confirmKindRename());
    expect(app.notices[0]).toMatchObject({ color: "accent", title: "Kind partly renamed" });
    expect(app.notices[0]!.message).toContain("skipped: “b”");
  });
});

describe("a Kind rename and library files changed outside", () => {
  const b = prayerFileText(own);

  it("writes no Prayer before it has seen that the styles changed, and works the next time", async () => {
    app = await start({ "b.json": b, [STYLES_PATH]: STYLES });
    const theirs = JSON.stringify({ hymn: { color: "accent" } });
    app.toolkit.files[STYLES_PATH] = theirs;
    await act(async () => void (await app.session.requestKindRename("hymn", "chant")));
    expect(app.toolkit.files["b.json"]).toBe(b);
    expect(app.toolkit.files[STYLES_PATH]).toBe(theirs);
    expect(app.notices.at(-1)!.message).toBe("The kind styles file was changed outside the app. Try again.");
    await act(async () => void (await app.session.requestKindRename("hymn", "chant")));
    expect(JSON.parse(app.toolkit.files["b.json"]!).structure[0].kind).toBe("chant");
    expect(JSON.parse(app.toolkit.files[STYLES_PATH]!)).toEqual({ chant: { color: "accent" } });
  });

  it("that stopped half-way can be finished", async () => {
    app = await start({ "b.json": b, "c.json": prayerFileText({ ...own, id: "c" }) });
    await act(async () => void (await app.session.requestKindRename("hymn", "chant")));
    app.toolkit.failWrites.add("c.json");
    await act(async () => void (await app.session.confirmKindRename()));
    expect(app.session.unfinishedKindRename).toEqual({ from: "hymn", to: "chant" });
    app.toolkit.failWrites.clear();
    await act(async () => void (await app.session.requestKindRename("hymn", "chant")));
    expect(JSON.parse(app.toolkit.files["c.json"]!).structure[0].kind).toBe("chant");
    expect(app.session.unfinishedKindRename).toBeNull();
  });
});

describe("one folder that cannot be read", () => {
  const files = { "a.json": prayerFileText(a), [STYLES_PATH]: STYLES };
  const locked = (toolkit: Parameters<NonNullable<Parameters<typeof startSession>[1]>>[0]) => {
    const list = toolkit.api.listJsonFiles;
    toolkit.api.listJsonFiles = async (root) => [...(await list(root)), "locked/"];
  };

  it("is said once, and no style is called unused", async () => {
    app = await start(files, locked);
    expect(app.session.library!.entries.map((e) => e.path)).toEqual(["a.json"]);
    expect(app.notices.map((n) => n.message)).toEqual(["The folder “locked” cannot be read."]);
    expect(app.session.unusedStyleKeys).toEqual([]);
  });

  it("that is the Library itself goes by its name", async () => {
    app = await start(files, (toolkit) => {
      const list = toolkit.api.listJsonFiles;
      toolkit.api.listJsonFiles = async (root) => [...(await list(root)), "./"];
    });
    expect(app.notices.map((n) => n.message)).toEqual(["The folder “lib” cannot be read."]);
  });

  it("no Kind is renamed across a Library that is not whole", async () => {
    app = await start({ ...files, "b.json": prayerFileText(own) }, locked);
    await app.open("b.json");
    app.notices.length = 0;
    await act(async () => app.session.requestKindRename("hymn", "chant"));
    expect(app.toolkit.files["b.json"]).toBe(prayerFileText(own));
    expect(app.notices.map((n) => n.message)).toEqual(["The folder “locked” cannot be read, so the Kind was not renamed."]);
  });
});

describe("a folder that cannot be read since the update was asked", () => {
  it("stops the format update before anything is written", async () => {
    const old = JSON.stringify({ ...own, kinds: undefined, formatVersion: undefined });
    app = await start({ "b.json": old });
    expect(app.session.migrationStatus).not.toBeNull();
    const list = app.toolkit.api.listJsonFiles;
    app.toolkit.api.listJsonFiles = async (root) => [...(await list(root)), "locked/"];
    app.notices.length = 0;
    await act(async () => void (await app.session.migrateLibrary()));
    expect(app.toolkit.files["b.json"]).toBe(old);
    expect(app.notices.map((n) => n.message)).toEqual(["The folder “locked” cannot be read."]);
  });
});

describe("a Kind removed only in an unsaved draft", () => {
  async function removed() {
    app = await start({ "b.json": prayerFileText(own), "a.json": prayerFileText(a), [STYLES_PATH]: STYLES });
    await app.open("b.json");
    await act(async () => app.session.updateDraft({ ...own, structure: [{ ...own.structure[0]!, kind: "verse" }], kinds: [] }));
  }

  it("is still in use: its file has it", async () => {
    await removed();
    expect(app.session.unusedStyleKeys).toEqual(["gone"]);
  });

  it("is renamed in the file too, and Discard finds the new name", async () => {
    await removed();
    await act(async () => app.session.requestKindRename("hymn", "chant"));
    expect(JSON.parse(app.toolkit.files["b.json"]!).structure[0].kind).toBe("chant");
    expect(app.session.draftAt("b.json")!.prayer.structure[0]!.kind).toBe("verse");
    expect(app.session.draftAt("b.json")!.saved!.structure[0]!.kind).toBe("chant");
  });
});
