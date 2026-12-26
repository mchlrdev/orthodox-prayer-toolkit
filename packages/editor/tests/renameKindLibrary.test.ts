import { describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { catalogOf, stubApi } from "./helpers";
import {
  planKindRename,
  prayerHasKind,
  renameKindAcrossLibrary,
} from "../src/session/renameKindLibrary";

const col = { lang: "de", variant: "standard" };

function prayer(id: string, kinds: string[]): Prayer {
  return {
    id,
    type: "prayer",
    tone: null,
    variants: [
      {
        lang: "de",
        variant: "standard",
        title: id,
        license: "unknown",
        source: "test",
      },
    ],
    structure: kinds.map((kind, i) => ({
      id: `b${i}`,
      kind,
      translations: [],
    })),
    meta: {},
  };
}

function fakeApi(files: Record<string, Prayer>) {
  const store = { ...files };
  return stubApi({
    listJsonFiles: async () => Object.keys(store),
    readText: async (_root, path) => JSON.stringify(store[path]),
    writeText: async (_root, path, content) => {
      store[path] = JSON.parse(content) as Prayer;
    },
    exists: async (_root, path) => path in store,
  });
}

describe("prayerHasKind", () => {
  it("detects used and declared kinds", () => {
    expect(prayerHasKind(prayer("a", ["verse", "rubric"]), "rubric")).toBe(
      true,
    );
    expect(prayerHasKind(prayer("a", ["verse"]), "rubric")).toBe(false);
    expect(
      prayerHasKind({ ...prayer("a", ["verse"]), kinds: [{ id: "rubric" }] }, "rubric"),
    ).toBe(true);
  });
});

describe("planKindRename", () => {
  it("lists disk prayers that use the kind", async () => {
    const files = {
      "a.json": prayer("a", ["rubric"]),
      "b.json": prayer("b", ["strophe"]),
      "c.json": prayer("c", ["rubric", "heading"]),
    };
    const api = fakeApi(files);
    const plan = await planKindRename(
      api,
      catalogOf(files),
      "rubric",
      "instruction",
      { drafts: {} },
    );
    expect(plan.affectedPaths.sort()).toEqual(["a.json", "c.json"]);
  });

  it("uses catalog kinds and does not read unrelated files", async () => {
    const files = {
      "a.json": prayer("a", ["rubric"]),
      "b.json": prayer("b", ["strophe"]),
    };
    const api = fakeApi(files);
    const readSpy = vi.spyOn(api, "readText");
    const listSpy = vi.spyOn(api, "listJsonFiles");
    const plan = await planKindRename(
      api,
      catalogOf(files),
      "rubric",
      "instruction",
      { drafts: {} },
    );
    expect(plan.affectedPaths).toEqual(["a.json"]);
    expect(readSpy).not.toHaveBeenCalled();
    expect(listSpy).not.toHaveBeenCalled();
  });

  it("reads unscanned stubs only", async () => {
    const scanned = { "a.json": prayer("a", ["verse"]) };
    const stubs = { "c.json": prayer("c", ["rubric"]) };
    const api = fakeApi({ ...scanned, ...stubs });
    const readSpy = vi.spyOn(api, "readText");
    const plan = await planKindRename(
      api,
      catalogOf(scanned, Object.keys(stubs)),
      "rubric",
      "instruction",
      { drafts: {} },
    );
    expect(plan.affectedPaths).toEqual(["c.json"]);
    expect(readSpy.mock.calls.map((c) => c[1])).toEqual(["c.json"]);
  });

  it("counts the file under a draft that no longer has the Kind", async () => {
    const files = {
      "a.json": prayer("a", ["rubric"]),
      "b.json": prayer("b", ["rubric"]),
    };
    const dirtyB = prayer("b", ["verse"]);
    const api = fakeApi(files);
    const readSpy = vi.spyOn(api, "readText");
    const plan = await planKindRename(
      api,
      catalogOf(files),
      "rubric",
      "instruction",
      {
        drafts: {
          "b.json": {
            prayer: dirtyB,
            errors: [],
            visibleVariants: [col],
            dirty: true,
          },
        },
      },
    );
    expect(plan.affectedPaths).toEqual(["a.json", "b.json"]);
    expect(readSpy).not.toHaveBeenCalled();
  });

  it("refuses built-in preset kinds", async () => {
    const files = { "a.json": prayer("a", ["verse"]) };
    const api = fakeApi(files);
    const plan = await planKindRename(api, catalogOf(files), "verse", "strophe", {
      drafts: {},
    });
    expect(plan.affectedPaths).toEqual([]);
  });
});

describe("renameKindAcrossLibrary", () => {
  it("rewrites all affected prayers", async () => {
    const store = {
      "a.json": prayer("a", ["rubric"]),
      "b.json": prayer("b", ["rubric"]),
    };
    const api = fakeApi(store);
    const writeSpy = vi.spyOn(api, "writeText");
    const catalog = catalogOf(store);

    const plan = await planKindRename(api, catalog, "rubric", "instruction", {
      drafts: {},
    });
    const result = await renameKindAcrossLibrary(api, catalog, plan, {
      drafts: {},
    });

    expect(result.written.map((w) => w.path).sort()).toEqual(["a.json", "b.json"]);
    expect(writeSpy).toHaveBeenCalledTimes(2);

    const rewritten = JSON.parse(
      await api.readText("/lib", "a.json"),
    ) as Prayer;
    expect(rewritten.structure.every((b) => b.kind === "instruction")).toBe(
      true,
    );
  });

  it("updates an open draft and unsaved map", async () => {
    const open = prayer("open", ["rubric"]);
    const files = { "open.json": open };
    const api = fakeApi(files);
    const catalog = catalogOf(files);
    const drafts = {
      "open.json": {
        prayer: open,
        errors: [],
        visibleVariants: [col],
        dirty: true,
      },
    };
    const plan = await planKindRename(api, catalog, "rubric", "instruction", {
      drafts,
    });
    const result = await renameKindAcrossLibrary(api, catalog, plan, {
      drafts,
    });

    expect(result.drafts["open.json"]?.prayer.structure[0]?.kind).toBe(
      "instruction",
    );
    expect(result.drafts["open.json"]?.dirty).toBe(true);
  });

  it("does not rewrite built-in preset kinds", async () => {
    const store = {
      "a.json": prayer("a", ["verse"]),
    };
    const api = fakeApi(store);
    const writeSpy = vi.spyOn(api, "writeText");
    const result = await renameKindAcrossLibrary(
      api,
      catalogOf(store),
      { from: "verse", to: "strophe", affectedPaths: ["a.json"], affectedTemplates: [] },
      { drafts: {} },
    );

    expect(result.written).toEqual([]);
    expect(writeSpy).not.toHaveBeenCalled();
    expect(
      (JSON.parse(await api.readText("/lib", "a.json")) as Prayer).structure[0]
        ?.kind,
    ).toBe("verse");
  });
});
