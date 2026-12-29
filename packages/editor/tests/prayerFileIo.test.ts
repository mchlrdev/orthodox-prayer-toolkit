import { describe, expect, it, vi } from "vitest";
import { catalogOf, samplePrayer, stubApi } from "./helpers";
import { emptySessionState } from "../src/session/operations";
import {
  exportPrayerFile,
  importPrayerFile,
  resolveImportedPrayerPath,
} from "../src/session/prayerFileIo";

describe("resolveImportedPrayerPath", () => {
  it("names the file from the prayer id, not the source name", () => {
    const content = JSON.stringify(samplePrayer());
    expect(resolveImportedPrayerPath("copy.json", content)).toEqual({
      ok: true,
      path: "morning.json",
      id: "morning",
    });
  });

  it("keeps the source basename when JSON has no id", () => {
    expect(resolveImportedPrayerPath("draft.json", "{}\n")).toEqual({
      ok: true,
      path: "draft.json",
      id: null,
    });
  });

  it("rejects reserved library filenames", () => {
    const result = resolveImportedPrayerPath("manifest.json", "{}\n");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/manifest\.json/);
  });

  it("rejects ids that would leave the library root", () => {
    const result = resolveImportedPrayerPath(
      "evil.json",
      JSON.stringify({ id: "../secret" }),
    );
    expect(result.ok).toBe(false);
  });
});

describe("exportPrayerFile", () => {
  it("saves the on-disk prayer JSON under {id}.json", async () => {
    const raw = `${JSON.stringify(samplePrayer(), null, 2)}\n`;
    const saveExport = vi.fn(async () => "/tmp/morning.json");
    const api = stubApi({
      readText: async () => raw,
      saveExport,
    });
    const state = { ...emptySessionState(), catalog: catalogOf({
      "morning.json": samplePrayer(),
    }) };
    const entry = state.catalog!.entries[0]!;
    const result = await exportPrayerFile(state, api, entry);
    expect(result.exportedPath).toBe("/tmp/morning.json");
    expect(saveExport).toHaveBeenCalledWith("morning.json", raw);
    expect(result.notices[0]?.title).toBe("Copy saved");
  });

  it("exports the unsaved draft instead of disk when dirty", async () => {
    const saveExport = vi.fn(async () => "/tmp/morning.json");
    const readText = vi.fn(async () => {
      throw new Error("disk should not be read for a dirty draft");
    });
    const api = stubApi({ readText, saveExport });
    const prayer = samplePrayer();
    prayer.variants[0]!.title = "Unsaved";
    const catalog = catalogOf({ "morning.json": samplePrayer() });
    const state = {
      ...emptySessionState(),
      catalog,
      selectedPath: "morning.json",
      drafts: {
        "morning.json": {
          prayer,
          errors: [],
          visibleVariants: [{ lang: "de", variant: "standard" }],
          dirty: true,
        },
      },
    };
    const result = await exportPrayerFile(
      state,
      api,
      catalog.entries[0]!,
    );
    expect(readText).not.toHaveBeenCalled();
    const [, content] = saveExport.mock.calls[0]!;
    expect(JSON.parse(content as string).variants[0].title).toBe("Unsaved");
    expect(result.exportedPath).toBe("/tmp/morning.json");
  });
});

describe("importPrayerFile", () => {
  it("takes in no prayer with an empty title", async () => {
    const prayer = samplePrayer("blank", "  ");
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({ writeText, pickPrayerJson: async () => ({ name: "blank.json", content: JSON.stringify(prayer) }) });
    const state = { ...emptySessionState(), catalog: catalogOf({}) };
    const result = await importPrayerFile(state, api);
    expect(result.notices).toEqual([{ color: "accent", title: "Cannot import", message: "The de / standard title is empty." }]);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies the picked JSON into the library and selects it", async () => {
    const incoming = `${JSON.stringify(samplePrayer(), null, 2)}\n`;
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({
      pickPrayerJson: async () => ({ name: "copy.json", content: incoming }),
      writeText,
    });
    const state = {
      ...emptySessionState(),
      catalog: catalogOf({ "evening.json": { ...samplePrayer(), id: "evening" } }),
    };
    const result = await importPrayerFile(state, api);
    expect(writeText).toHaveBeenCalledWith("/lib", "morning.json", incoming);
    expect(result.state.selectedPath).toBe("morning.json");
    expect(result.state.catalog?.entries.map((e) => e.path).sort()).toEqual([
      "evening.json",
      "morning.json",
    ]);
    expect(result.notices[0]).toEqual({
      color: "dark",
      title: "Imported",
      message: result.state.drafts["morning.json"]!.prayer.variants[0]!.title,
    });
  });

  it("copies an old-format file unchanged and migrates it in memory", async () => {
    const old = samplePrayer();
    old.structure[0]!.kind = "refrain";
    const incoming = `${JSON.stringify(old, null, 2)}\n`;
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({
      pickPrayerJson: async () => ({ name: "morning.json", content: incoming }),
      writeText,
    });
    const state = { ...emptySessionState(), catalog: catalogOf({}) };
    const result = await importPrayerFile(state, api);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("/lib", "morning.json", incoming);
    const draft = result.state.drafts["morning.json"]!;
    expect(draft.prayer.kinds).toEqual([{ id: "refrain" }]);
    expect(draft.dirty).toBe(false);
    const entry = result.state.catalog!.entries.find((e) => e.path === "morning.json")!;
    expect(entry.valid).toBe(true);
    expect(entry.needsMigration).toBe(true);
  });

  it("does nothing when the picker is cancelled", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({
      pickPrayerJson: async () => null,
      writeText,
    });
    const state = { ...emptySessionState(), catalog: catalogOf({}) };
    const result = await importPrayerFile(state, api);
    expect(writeText).not.toHaveBeenCalled();
    expect(result.notices).toEqual([]);
    expect(result.state).toBe(state);
  });

  it("refuses to overwrite an existing prayer file", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({
      pickPrayerJson: async () => ({
        name: "morning.json",
        content: JSON.stringify(samplePrayer()),
      }),
      writeText,
    });
    const state = {
      ...emptySessionState(),
      catalog: catalogOf({ "morning.json": samplePrayer() }),
    };
    const result = await importPrayerFile(state, api);
    expect(writeText).not.toHaveBeenCalled();
    expect(result.notices[0]?.title).toBe("Already in the Library");
  });

  it("refuses an id that already exists under another filename", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({
      pickPrayerJson: async () => ({
        name: "morning.json",
        content: JSON.stringify(samplePrayer()),
      }),
      writeText,
    });
    const catalog = catalogOf({ "old-morning.json": samplePrayer() });
    const state = { ...emptySessionState(), catalog };
    const result = await importPrayerFile(state, api);
    expect(writeText).not.toHaveBeenCalled();
    expect(result.notices[0]?.message).toContain("has this file name");
  });
});
