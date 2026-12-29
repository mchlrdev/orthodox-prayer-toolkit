import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "../src/host";
import {
  collectCatalog,
  entriesUsingKind,
  mergeCatalogs,
  patchCatalogPrayer,
  patchCatalogText,
  removeCatalogPath,
  scanCatalogFile,
  scanLibraryCatalog,
  type LibraryCatalog,
} from "../src/catalog";
import { emptyCatalog, stubEntry, stubApi } from "./helpers";

const BODY = "UNIQUE_PRAYER_BODY_MARKER";

function prayer(id: string, kind: string, title = `Title ${id}`): Prayer {
  return {
    id,
    type: "prayer",
    tone: null,
    variants: [
      {
        lang: "de",
        variant: "standard",
        title,
        license: "unknown",
        source: "test",
      },
    ],
    structure: [
      {
        id: "b1",
        kind,
        translations: [
          { lang: "de", variant: "standard", text: `${BODY} ${id}` },
        ],
      },
    ],
    meta: {},
  };
}

function fakeToolkit(
  files: Record<string, string>,
  overrides: Partial<PrayerToolkitApi> = {},
): PrayerToolkitApi {
  return stubApi({
    listJsonFiles: async () => Object.keys(files),
    readText: async (_root, path) => {
      const text = files[path];
      if (text === undefined) throw new Error(`Missing file: ${path}`);
      return text;
    },
    ...overrides,
  });
}

async function allYields(
  gen: AsyncIterable<LibraryCatalog>,
): Promise<LibraryCatalog[]> {
  const out: LibraryCatalog[] = [];
  for await (const catalog of gen) out.push(mergeCatalogs(catalog, out.at(-1) ?? null));
  return out;
}

describe("scanLibraryCatalog", () => {
  it("yields one complete catalog for an empty library", async () => {
    const yields = await allYields(scanLibraryCatalog("/lib", fakeToolkit({})));
    expect(yields).toHaveLength(1);
    const catalog = yields[0]!;
    expect(catalog.scanComplete).toBe(true);
    expect(catalog.entries).toEqual([]);
    expect(catalog).not.toHaveProperty("kinds");
    expect(catalog.variants).toEqual([]);
    expect(catalog.root).toBe("/lib");
  });

  it("yields stubs then a complete catalog for two valid prayers", async () => {
    const files = {
      "alpha.json": JSON.stringify(prayer("alpha", "verse")),
      "beta.json": JSON.stringify(prayer("beta", "rubric")),
    };
    const yields = await allYields(
      scanLibraryCatalog("/lib", fakeToolkit(files)),
    );
    expect(yields).toHaveLength(2);

    const stubs = yields[0]!;
    expect(stubs.scanComplete).toBe(false);
    expect(stubs.entries.map((e) => e.path)).toEqual([
      "alpha.json",
      "beta.json",
    ]);
    expect(stubs.entries.every((e) => e.scanned === false)).toBe(true);
    expect(stubs.entries.every((e) => e.title === null)).toBe(true);
    expect(stubs.entries.every((e) => e.kinds.length === 0)).toBe(true);

    const complete = yields[1]!;
    expect(complete.scanComplete).toBe(true);
    expect(complete.entries.every((e) => e.scanned)).toBe(true);
    expect(complete.entries.map((e) => e.title)).toEqual([
      "Title alpha",
      "Title beta",
    ]);
    expect(complete.entries.map((e) => e.kinds)).toEqual([["verse"], ["rubric"]]);
    expect(complete.variants).toEqual([{ lang: "de", variant: "standard" }]);
    expect(complete).not.toHaveProperty("validPrayers");
    expect(JSON.stringify(complete)).not.toContain(BODY);
    for (const entry of complete.entries) {
      expect(entry).not.toHaveProperty("structure");
      expect(entry).not.toHaveProperty("prayer");
    }
  });

  it("fills scanned across multiple yields when chunkSize is 1", async () => {
    const files = {
      "a.json": JSON.stringify(prayer("a", "verse")),
      "b.json": JSON.stringify(prayer("b", "rubric")),
      "c.json": JSON.stringify(prayer("c", "heading")),
    };
    const yields = await allYields(
      scanLibraryCatalog("/lib", fakeToolkit(files), { chunkSize: 1 }),
    );
    expect(yields).toHaveLength(4);
    expect(yields[0]!.entries.filter((e) => e.scanned)).toHaveLength(0);
    expect(yields[1]!.entries.filter((e) => e.scanned)).toHaveLength(1);
    expect(yields[2]!.entries.filter((e) => e.scanned)).toHaveLength(2);
    expect(yields[3]!.entries.filter((e) => e.scanned)).toHaveLength(3);
    expect(yields[3]!.scanComplete).toBe(true);
    expect(yields[3]!.entries.flatMap((e) => e.kinds).sort()).toEqual(["heading", "rubric", "verse"]);
  });

  it("marks invalid JSON as scanned and invalid", async () => {
    const catalog = await collectCatalog(
      scanLibraryCatalog("/lib", fakeToolkit({ "bad.json": "{not json" })),
    );
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.entries[0]).toMatchObject({
      path: "bad.json",
      id: null,
      scanned: true,
      valid: false,
      kinds: [],
      variants: [],
    });
    expect(catalog.entries[0]!.errors[0]?.message).toMatch(/Invalid JSON/);
    expect(catalog.scanComplete).toBe(true);
  });

});

describe("patchCatalogPrayer", () => {
  it("updates title and kinds without keeping the body", () => {
    const patched = patchCatalogPrayer(emptyCatalog(), "a.json", prayer("a", "rubric", "Patched"));
    expect(patched.entries[0]).toMatchObject({ title: "Patched", kinds: ["rubric"], scanned: true });
    expect(JSON.stringify(patched)).not.toContain(BODY);
  });

});

describe("removeCatalogPath", () => {
  it("drops the entry", async () => {
    const catalog = await collectCatalog(
      scanLibraryCatalog(
        "/lib",
        fakeToolkit({
          "a.json": JSON.stringify(prayer("a", "verse")),
          "b.json": JSON.stringify(prayer("b", "rubric")),
        }),
      ),
    );
    const next = removeCatalogPath(catalog, "a.json");
    expect(next.entries.map((e) => e.path)).toEqual(["b.json"]);
    expect(next.entries.flatMap((e) => e.kinds)).toEqual(["rubric"]);
  });
});

describe("entriesUsingKind", () => {
  it("uses catalog metadata, not disk", async () => {
    const files = {
      "a.json": JSON.stringify(prayer("a", "verse")),
      "b.json": JSON.stringify(prayer("b", "rubric")),
    };
    const catalog = await collectCatalog(
      scanLibraryCatalog("/lib", fakeToolkit(files)),
    );
    files["a.json"] = "deleted-from-disk";
    const using = entriesUsingKind(catalog, "verse");
    expect(using.map((e) => e.path)).toEqual(["a.json"]);
    expect(entriesUsingKind(catalog, "heading")).toEqual([]);
  });
});

describe("scanCatalogFile", () => {
  it("turns a stub into a scanned entry", async () => {
    const files = {
      "a.json": JSON.stringify(prayer("a", "verse")),
      "b.json": JSON.stringify(prayer("b", "rubric")),
    };
    const gen = scanLibraryCatalog("/lib", fakeToolkit(files));
    const first = await gen.next();
    const stubs = first.value!;
    expect(stubs.entries.find((e) => e.path === "a.json")?.scanned).toBe(false);

    const next = await scanCatalogFile(stubs, fakeToolkit(files), "a.json");
    const entry = next.entries.find((e) => e.path === "a.json");
    expect(entry?.scanned).toBe(true);
    expect(entry?.title).toBe("Title a");
    expect(entry?.kinds).toEqual(["verse"]);
    expect(next.entries.find((e) => e.path === "b.json")?.scanned).toBe(false);
    expect(next.scanComplete).toBe(false);
    expect(next.entries.flatMap((e) => e.kinds)).toEqual(["verse"]);

    await gen.return(undefined);
  });

  it("keeps scanComplete when scanning a leftover stub", async () => {
    const files: Record<string, string> = {
      "a.json": JSON.stringify(prayer("a", "verse")),
    };
    const complete = await collectCatalog(
      scanLibraryCatalog("/lib", fakeToolkit(files)),
    );
    files["extra.json"] = JSON.stringify(prayer("extra", "heading"));
    const withStub: LibraryCatalog = {
      ...complete,
      scanComplete: true,
      entries: [
        ...complete.entries,
        stubEntry("extra.json"),
      ],
    };
    const next = await scanCatalogFile(
      withStub,
      fakeToolkit(files),
      "extra.json",
    );
    expect(next.scanComplete).toBe(true);
    expect(next.entries.find((e) => e.path === "extra.json")?.scanned).toBe(
      true,
    );
    expect(next.entries.flatMap((e) => e.kinds).sort()).toEqual(["heading", "verse"]);
  });
});

describe("patchCatalogText", () => {
  it("marks invalid JSON without storing the prayer body", () => {
    const catalog = { ...emptyCatalog(false), entries: [stubEntry("a.json")] };
    const next = patchCatalogText(catalog, "a.json", "{not json");
    expect(next.entries[0]?.scanned).toBe(true);
    expect(next.entries[0]?.valid).toBe(false);
    expect(JSON.stringify(next)).not.toContain("{not json");
  });
});

describe("mergeCatalogs", () => {
  it("keeps a scanned entry over a later stub from the scan", () => {
    const scanned = patchCatalogPrayer(
      emptyCatalog(false),
      "a.json",
      prayer("a", "verse", "Opened"),
    );
    const stubs = { ...scanned, entries: [stubEntry("a.json"), stubEntry("b.json")] };
    const merged = mergeCatalogs(stubs, { ...scanned, entries: [...scanned.entries, stubEntry("b.json")] });
    expect(merged.entries.find((e) => e.path === "a.json")?.title).toBe(
      "Opened",
    );
    expect(merged.entries.find((e) => e.path === "a.json")?.scanned).toBe(true);
    expect(merged.entries.find((e) => e.path === "b.json")?.scanned).toBe(
      false,
    );
  });

  it("does not restore a renamed path from a late chunk", () => {
    const morning = patchCatalogPrayer(
      emptyCatalog(true),
      "morning.json",
      prayer("morning", "verse", "Morgen"),
    );
    const evening = patchCatalogPrayer(
      removeCatalogPath(morning, "morning.json"),
      "evening.json",
      prayer("evening", "verse", "Abend"),
    );
    const merged = mergeCatalogs(morning, evening);
    expect(merged.entries.map((e) => e.path)).toEqual(["evening.json"]);
  });
});

it("fills only remaining stubs, then refreshes from a new listing", async () => {
  const { applyCatalogChunk, emptySessionState } = await import("../src/session");
  const files: Record<string, string> = {};
  for (let i = 10; i < 70; i++) files[`p${i}.json`] = JSON.stringify(prayer(`p${i}`, "verse"));
  const scan = scanLibraryCatalog("/lib", fakeToolkit(files), { chunkSize: 30 });
  const listing = (await scan.next()).value as LibraryCatalog;
  let state = applyCatalogChunk(emptySessionState(), listing, { replace: true }).state;
  const first = (await scan.next()).value as LibraryCatalog;
  expect(first.entries).toHaveLength(30);
  state = applyCatalogChunk(state, first).state;
  let catalog = removeCatalogPath(removeCatalogPath(state.catalog!, "p50.json"), "p51.json");
  catalog = patchCatalogPrayer(catalog, "new.json", prayer("new", "verse"));
  catalog = patchCatalogPrayer(catalog, "p52.json", prayer("p52", "heading", "Saved"));
  state = applyCatalogChunk({ ...state, catalog }, (await scan.next()).value).state;
  const entries = state.catalog!.entries;
  expect(entries).toHaveLength(59);
  expect(entries.some(e => ["p50.json", "p51.json"].includes(e.path))).toBe(false);
  expect(entries.find(e => e.path === "p52.json")).toMatchObject({ title: "Saved", kinds: ["heading"] });
  delete files["p10.json"];
  files["p52.json"] = JSON.stringify(prayer("p52", "rubric", "Outside"));
  let replace = true;
  for await (const chunk of scanLibraryCatalog("/lib", fakeToolkit(files))) {
    state = applyCatalogChunk(state, chunk, { replace }).state;
    replace = false;
  }
  expect(state.catalog!.entries.some(e => e.path === "p10.json")).toBe(false);
  expect(state.catalog!.entries.find(e => e.path === "p52.json")?.title).toBe("Outside");
});
