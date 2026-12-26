/** The chat's change "in every prayer": it reads what is open and unsaved, and says what it left out. */
import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { libraryPrayer } from "@orthodox-prayer-toolkit/editor/session/libraryPrayer";
import type { SessionDraft } from "@orthodox-prayer-toolkit/editor/session/types";
import type { ChatHost, ConfirmRequest } from "../src/builtInModel/chatHost";
import type { ChatRecord } from "../src/builtInModel/chatAbout";
import { runInstruction } from "../src/builtInModel/chatInstruction";
import { editLibraryPrayers, type PrayerEditRequest } from "../src/builtInModel/chatTools";
import type { DecisionRuntime } from "../src/builtInModel/decisionRuntime";

const prayer = (id: string, ...texts: string[]): Prayer => ({
  id,
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: id, license: "unknown", source: "test" }],
  structure: texts.map((text, i) => ({ id: `${id}-${i + 1}`, kind: "verse", translations: [{ lang: "de", variant: "standard", text }] })),
});

/** The wording settles everything here: a call to the model would be a fault. */
const noModel: DecisionRuntime = {
  decide: async () => {
    throw new Error("asked the model");
  },
  generate: async () => {
    throw new Error("asked the model");
  },
};

/** A Library on disk and the drafts over it, wired as the apps wire the chat. */
function library(disk: Record<string, string>, drafts: Record<string, Prayer>, open: string | null = null, runtime = noModel) {
  const entries = Object.keys(disk).map((path) => ({ path, id: path.replace(".json", "") }));
  const asked: ConfirmRequest[] = [];
  /** What happens while the question is on screen. */
  const world = { meanwhile: () => {}, beforeCheck: () => {} };
  /** A Library Prayer by its path, or by the id the catalog has. */
  const pathOf = (ref: string) => (entries.find((e) => e.path === ref) ?? entries.find((e) => e.id === ref))?.path;
  const api = {
    readText: async (_root: string, path: string) => {
      const text = disk[path];
      if (text === undefined) throw new Error("Missing file");
      return text;
    },
  };
  const readPrayer = async (ref: string) => {
    const path = pathOf(ref);
    if (!path) return null;
    const entry = { path };
    const open = drafts[entry.path];
    const draft = open && ({ prayer: open, dirty: true } as SessionDraft);
    const read = await libraryPrayer(api, "/lib", entry.path, draft, null);
    return "prayer" in read ? read.prayer : null;
  };
  const tools = {
    readPrayer,
    selectedPrayer: () => (open ? drafts[open]! : null),
    selectedPath: () => open,
    confirm: async (request: ConfirmRequest) => {
      asked.push(request);
      world.meanwhile();
      return true;
    },
    editPrayers: async (changes: Array<{ prayer: string; apply: (p: Prayer) => Prayer }>) => {
      let changed = 0;
      for (const { prayer: ref, apply } of changes) {
        const path = pathOf(ref)!;
        const current = drafts[path] ?? (disk[path] === undefined ? undefined : (JSON.parse(disk[path]!) as Prayer));
        if (!current) continue;
        const next = apply(current);
        if (next === current) continue;
        drafts[path] = next;
        changed++;
      }
      return changed;
    },
  };
  const host: ChatHost = {
    library: () => ({ entries }),
    readPrayer,
    importDraft: () => null,
    selectedPrayer: tools.selectedPrayer,
    selectedPath: tools.selectedPath,
    tool: async (_name, args) => {
      world.beforeCheck();
      try {
        return { ok: true, result: await editLibraryPrayers(tools, (args as { edits: PrayerEditRequest[] }).edits) };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    },
  };
  const run = (instruction = "Gib in allen Gebeten „Amen“ den Speaker Volk.", history: ChatRecord[] = [], language?: { lang: string; variant: string }) =>
    runInstruction({
      instruction,
      history,
      context: { view: "prayer", blocks: [], ...(language ? { language } : {}) },
      runtime,
      host,
      signal: new AbortController().signal,
    });
  return { run, asked, world, drafts };
}

const speakers = (p: Prayer) => p.structure.map((b) => b.speaker ?? null);
const onDisk = (p: Prayer) => JSON.stringify(p);

describe("a change in every prayer", () => {
  it("reads unsaved Prayers as they are: a new Block is found, a deleted one is not asked for", async () => {
    const added = prayer("added", "Herr.");
    const removed = prayer("removed", "Amen.", "Amen.");
    const lib = library(
      { "added.json": onDisk(added), "removed.json": onDisk(removed) },
      {
        "added.json": prayer("added", "Herr.", "Amen."),
        "removed.json": { ...removed, structure: removed.structure.slice(0, 1) },
      },
    );
    const answer = await lib.run();
    expect(answer).toMatchObject({ kind: "prayers", prayers: 2, blocks: 2 });
    expect(speakers(lib.drafts["added.json"]!)).toEqual([null, "people"]);
    expect(speakers(lib.drafts["removed.json"]!)).toEqual(["people"]);
  });

  it("does not read another language's words as the one shown where a Block has none", async () => {
    const two: Prayer = {
      ...prayer("two", "Amen."),
      structure: [
        { id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "Amen." }] },
        { id: "b2", kind: "verse", translations: [{ lang: "en", variant: "standard", text: "Amen." }] },
      ],
    };
    two.variants = [...two.variants, { ...two.variants[0]!, lang: "en" }];
    const lib = library({ "two.json": onDisk(two) }, {});
    await lib.run(undefined, [], { lang: "de", variant: "standard" });
    expect(speakers(lib.drafts["two.json"]!)).toEqual(["people", null]);
  });

  it("leaves out files that are no Prayer, and says how many", async () => {
    const lib = library({ "a.json": onDisk(prayer("a", "Amen.")), "half.json": "{ half", "other.json": "{}" }, {});
    const answer = await lib.run();
    expect(answer).toMatchObject({ kind: "prayers", prayers: 1, blocks: 1 });
    expect((answer as { summary: string }).summary).toContain("2 files could not be read and were left out.");
  });

  it("says so too when nothing is found", async () => {
    const lib = library({ "a.json": onDisk(prayer("a", "Herr.")), "half.json": "{ half" }, {});
    const answer = await lib.run();
    expect((answer as { text: string }).text).toBe("No block in the library starts with „Amen“. 1 file could not be read and was left out.");
  });

  it("changes the rest when a Block goes while the question is on screen", async () => {
    const disk = { "a.json": onDisk(prayer("a", "Amen.", "Amen.")), "b.json": onDisk(prayer("b", "Amen.")), "c.json": onDisk(prayer("c", "Amen.")) };
    const lib = library(disk, {});
    lib.world.meanwhile = () => {
      lib.drafts["a.json"] = prayer("a", "Amen.");
      delete (disk as Record<string, string>)["c.json"];
    };
    const answer = await lib.run();
    expect(answer).toMatchObject({ kind: "prayers", prayers: 2, blocks: 2 });
    expect((answer as { summary: string }).summary).toContain("2 blocks had changed meanwhile and were left as they are.");
    expect(speakers(lib.drafts["a.json"]!)).toEqual(["people"]);
    expect(speakers(lib.drafts["b.json"]!)).toEqual(["people"]);
  });

  it("does not say Done when there was nothing to do", async () => {
    const own = prayer("a", "Amen.");
    own.structure[0]!.speaker = "people";
    const lib = library({ "a.json": onDisk(own) }, {});
    const answer = await lib.run();
    expect((answer as { summary: string }).summary).toBe("Nothing changed: Speaker People is set already.");
  });

  it("asked why, keeps each Block with its Prayer", async () => {
    const lib = library({ "a.json": onDisk(prayer("a", "Herr.")), "b.json": onDisk(prayer("b", "Amen.")) }, {}, "a.json");
    lib.drafts["a.json"] = prayer("a", "Herr.");
    const first = await lib.run();
    const why = await lib.run("Warum hast du das gemacht?", [first.turn!]);
    expect(why.turn!.about.targets).toEqual(first.turn!.about.targets);
    expect(first.turn!.about.targets.map((t) => t.prayer)).toEqual(["b.json"]);
  });

  it("changes a Prayer whose File name is changed and not saved", async () => {
    const lib = library(
      { "old.json": onDisk(prayer("old", "Amen.")), "b.json": onDisk(prayer("b", "Amen.")) },
      { "old.json": prayer("new", "Amen.") },
      "old.json",
    );
    const answer = await lib.run();
    expect(answer).toMatchObject({ kind: "prayers", prayers: 2, blocks: 2 });
    expect(speakers(lib.drafts["old.json"]!)).toEqual(["people"]);
  });

  it("leaves out a Block that went before the question, and says so", async () => {
    const disk = { "a.json": onDisk(prayer("a", "Amen.", "Amen.")), "b.json": onDisk(prayer("b", "Amen.")) };
    const lib = library(disk, {});
    lib.world.beforeCheck = () => (lib.drafts["a.json"] = prayer("a", "Amen."));
    const answer = await lib.run();
    expect(answer).toMatchObject({ kind: "prayers", prayers: 2, blocks: 2 });
    expect((answer as { summary: string }).summary).toContain("1 block had changed meanwhile and was left as it is.");
  });

  it("leaves out a Block that cannot take the change, and says so", async () => {
    const mixed = prayer("a", "Amen.", "Amen.");
    mixed.structure[0] = { ...mixed.structure[0]!, kind: "heading" };
    const lib = library({ "a.json": onDisk(mixed), "b.json": onDisk(prayer("b", "Amen.")) }, {});
    const answer = await lib.run();
    expect(answer).toMatchObject({ kind: "prayers", prayers: 2, blocks: 2 });
    expect((answer as { summary: string }).summary).toContain("1 block cannot take it and was left as it is.");
    expect(speakers(lib.drafts["a.json"]!)).toEqual([null, "people"]);
  });

  it("says what it did, without pointing at an Undo elsewhere", async () => {
    const lib = library({ "a.json": onDisk(prayer("a", "Amen.")) }, {});
    const answer = await lib.run();
    expect((answer as { summary: string }).summary).toBe("Done: Speaker People for 1 block. Unsaved until you save.");
  });
});

describe("a change the model takes to mean the open Prayer only", () => {
  it("still ends where the quoted words are not there, and goes to no other Block", async () => {
    const open = prayer("open", "Amen.", "Herr.");
    /** "Only the open prayer", and yes to whatever Block it is offered. */
    const thisOne: DecisionRuntime = { ...noModel, decide: async (batch) => batch.items.map(() => [0.9, 0.1]) };
    const lib = library({ "open.json": onDisk(open) }, { "open.json": open }, "open.json", thisOne);
    const answer = await lib.run("Gib „Gloria“ den Speaker Volk.");
    expect(answer).toMatchObject({ kind: "none", text: "„Gloria“ is not in the text. Nothing changed." });
    expect(speakers(lib.drafts["open.json"]!)).toEqual([null, null]);
  });
});
