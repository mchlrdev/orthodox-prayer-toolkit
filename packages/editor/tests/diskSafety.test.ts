import { describe, expect, it } from "vitest";
import { patchCatalogPrayer } from "../src/catalog";
import { editDraft, putPrayerFromText, selectedDraft } from "../src/session/operations";
import { saveAllDirty, saveSelected } from "../src/session/savePrayers";
import { mergeOpResult } from "../src/session/opMerge";
import { persistPrayer, prayerFileText } from "../src/session/persistPrayer";
import type { PrayerSessionState } from "../src/session/types";
import { emptyCatalog, samplePrayer } from "./helpers";
import { memoryToolkit } from "./memoryToolkit";

const onDisk = (id: string, title = id) => prayerFileText(samplePrayer(id, title));

/** A Library with these Prayers open, `edited` ones with an unsaved title. */
function session(ids: string[], edited: string[] = ids) {
  const toolkit = memoryToolkit(Object.fromEntries(ids.map((id) => [`${id}.json`, onDisk(id)])));
  let catalog = emptyCatalog();
  for (const id of ids) catalog = patchCatalogPrayer(catalog, `${id}.json`, samplePrayer(id, id));
  let state: PrayerSessionState = {
    catalog,
    drafts: {},
    selectedPath: null,
    createDraft: null,
    createVariant: null,
    createTemplateId: null,
    pendingLeave: null,
    pendingDelete: null,
    pendingKindRename: null,
    migrationDismissed: false,
  };
  for (const id of ids) {
    state = putPrayerFromText(state, `${id}.json`, toolkit.files[`${id}.json`]!).state;
    if (edited.includes(id)) state = retitle(state, "mine");
  }
  return { toolkit, state };
}

function retitle(state: PrayerSessionState, title: string): PrayerSessionState {
  const next = structuredClone(selectedDraft(state)!.prayer);
  next.variants[0]!.title = title;
  return editDraft(state, next).state;
}

const titleIn = (text: string) => JSON.parse(text).variants[0].title as string;
const problems = (notices: { color: string; message: string }[]) =>
  notices.filter((n) => n.color === "accent").map((n) => n.message);

describe("saving never overwrites an outside change", () => {
  it("keeps the file, sets the conflict and writes only after the user kept theirs", async () => {
    const { toolkit, state } = session(["a"]);
    toolkit.files["a.json"] = onDisk("a", "theirs");

    const refused = await saveSelected(state, toolkit.api, state.selectedPath!);
    expect(titleIn(toolkit.files["a.json"]!)).toBe("theirs");
    const draft = refused.state.drafts["a.json"]!;
    expect(draft).toMatchObject({ dirty: true, diskConflict: "changed", diskText: onDisk("a", "theirs") });
    expect(problems(refused.notices)[0]).toContain("“mine” was changed outside");

    // Saving again with the question still open writes nothing either.
    const again = await saveSelected(refused.state, toolkit.api, refused.state.selectedPath!);
    expect(titleIn(toolkit.files["a.json"]!)).toBe("theirs");
    expect(problems(again.notices)).toHaveLength(1);
  });

  it("does not recreate a file deleted outside", async () => {
    const { toolkit, state } = session(["a"]);
    delete toolkit.files["a.json"];
    const refused = await saveSelected(state, toolkit.api, state.selectedPath!);
    expect(toolkit.files["a.json"]).toBeUndefined();
    expect(refused.state.drafts["a.json"]!.diskConflict).toBe("deleted");
    expect(refused.state.drafts["a.json"]!.diskText).toBeUndefined();
  });

  it("save all saves the others and lists the conflicts", async () => {
    const { toolkit, state } = session(["a", "b", "c"]);
    toolkit.files["a.json"] = onDisk("a", "theirs");
    // c is already flagged by the folder watcher: the disk text is known, the user has not decided.
    const theirs = onDisk("c", "theirs");
    toolkit.files["c.json"] = theirs;
    const flagged = {
      ...state,
      drafts: { ...state.drafts, "c.json": { ...state.drafts["c.json"]!, diskConflict: "changed" as const, diskText: theirs } },
    };
    const result = await saveAllDirty(flagged, toolkit.api);
    expect(titleIn(toolkit.files["b.json"]!)).toBe("mine");
    expect(titleIn(toolkit.files["a.json"]!)).toBe("theirs");
    expect(titleIn(toolkit.files["c.json"]!)).toBe("theirs");
    expect(result.state.drafts["b.json"]!.dirty).toBe(false);
    expect(result.state.drafts["a.json"]!.diskConflict).toBe("changed");
    const [message] = problems(result.notices);
    // Two of one title are told apart by their files, without ".json".
    expect(message).toContain("“mine” (a), “mine” (c) were changed");
  });

  it("does not rename over an outside change", async () => {
    const { toolkit, state } = session(["a"], []);
    const next = structuredClone(state.drafts["a.json"]!.prayer);
    next.id = "z";
    const edited = editDraft(state, next).state;
    toolkit.files["a.json"] = onDisk("a", "theirs");
    const refused = await saveSelected(edited, toolkit.api, edited.selectedPath!);
    expect(Object.keys(toolkit.files)).toEqual(["a.json"]);
    expect(titleIn(toolkit.files["a.json"]!)).toBe("theirs");
    expect(refused.state.drafts["a.json"]!.diskConflict).toBe("changed");
  });
});

describe("renaming on save", () => {
  it("case only: a failed second rename leaves the file under its old name", async () => {
    const toolkit = memoryToolkit({ "A.json": onDisk("a") });
    let calls = 0;
    const rename = toolkit.api.renameFile;
    toolkit.api.renameFile = async (root, from, to) => {
      if (++calls === 2) throw new Error("busy");
      await rename(root, from, to);
    };
    const result = await persistPrayer(toolkit.api, "/lib", "A.json", samplePrayer("a"), onDisk("a"));
    expect(result).toMatchObject({ ok: false, message: "busy" });
    expect(toolkit.files).toEqual({ "A.json": onDisk("a") });
  });

  it("case only: the name in between is one the Library lists, so a crash hides nothing", async () => {
    const toolkit = memoryToolkit({ "a.json": onDisk("a"), "a.layout.json": "{}" });
    const between: string[] = [];
    const rename = toolkit.api.renameFile;
    toolkit.api.renameFile = async (root, from, to) => {
      if (to.includes("renaming")) between.push(to);
      await rename(root, from, to);
    };
    await persistPrayer(toolkit.api, "/lib", "a.json", samplePrayer("A"), onDisk("a"));
    expect(between).toEqual([
      expect.stringMatching(/^a\.renaming-\d+\.json$/),
      expect.stringMatching(/^a\.renaming-\d+\.layout\.json$/),
    ]);
  });

  /** Another program writes `path` just before the app deletes it. */
  function changedBeforeDelete(toolkit: ReturnType<typeof memoryToolkit>, path: string, outside: string) {
    const { deleteFile, deleteText } = toolkit.api;
    const change = (p: string) => {
      if (p === path) toolkit.files[p] = outside;
    };
    toolkit.api.deleteFile = async (root, p) => {
      change(p);
      await deleteFile(root, p);
    };
    toolkit.api.deleteText = async (root, p, expected) => {
      change(p);
      return deleteText(root, p, expected);
    };
  }
  const renameToB = (toolkit: ReturnType<typeof memoryToolkit>) =>
    persistPrayer(toolkit.api, "/lib", "a.json", samplePrayer("b"), onDisk("a"));

  it("keeps an old file changed just before its delete, and takes the new one back", async () => {
    const toolkit = memoryToolkit({ "a.json": onDisk("a") });
    changedBeforeDelete(toolkit, "a.json", onDisk("a", "theirs"));
    const result = await renameToB(toolkit);
    expect(result).toMatchObject({ ok: false, disk: { text: onDisk("a", "theirs") } });
    expect(toolkit.files).toEqual({ "a.json": onDisk("a", "theirs") });
  });

  it("keeps both files and says so when the new one is not ours any more", async () => {
    const toolkit = memoryToolkit({ "a.json": onDisk("a") });
    changedBeforeDelete(toolkit, "a.json", onDisk("a", "theirs"));
    changedBeforeDelete(toolkit, "b.json", onDisk("b", "theirs"));
    const result = await renameToB(toolkit);
    expect(toolkit.files).toEqual({ "a.json": onDisk("a", "theirs"), "b.json": onDisk("b", "theirs") });
    expect(!result.ok && result.message).toContain("(“a”, “b”)");
  });

  it("reports a layout that could not be moved, with both paths", async () => {
    const toolkit = memoryToolkit({ "a.json": onDisk("a"), "a.layout.json": "{}" });
    const rename = toolkit.api.renameFile;
    toolkit.api.renameFile = async (root, from, to) => {
      if (from.endsWith(".layout.json")) throw new Error("It is in use.");
      return rename(root, from, to);
    };
    const result = await persistPrayer(toolkit.api, "/lib", "a.json", samplePrayer("b"), onDisk("a"));
    expect(result.ok).toBe(true);
    expect(result.ok && result.warning).toContain("a.layout.json");
    expect(result.ok && result.warning).toContain("b.layout.json");
  });
});

describe("an op that switches the Prayer", () => {
  it("keeps what was typed into the previous one while it ran", () => {
    const { state: start } = session(["a", "b"], []);
    // The op opened b and dropped the clean a it left.
    const openedA = { ...start, selectedPath: "a.json", drafts: { "a.json": start.drafts["a.json"]! } };
    const op = { ...openedA, selectedPath: "b.json", drafts: { "b.json": start.drafts["b.json"]! } };
    const typed = retitle(openedA, "typed");
    const merged = mergeOpResult(typed, openedA, { state: op, notices: [] });
    expect(merged.selectedPath).toBe("b.json");
    expect(merged.drafts["a.json"]?.prayer.variants[0]!.title).toBe("typed");
  });
});
