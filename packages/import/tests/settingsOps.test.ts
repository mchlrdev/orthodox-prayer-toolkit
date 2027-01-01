import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  createImportDraft,
  importDraftToPrayer,
  readText,
  removeSpeaker,
  renameSpeaker,
  setSpeakerLabel,
  validateImportDraft,
  type ImportDraft,
  type ImportOp,
} from "@orthodox-prayer-toolkit/core";
import { addNamedSpeaker } from "@orthodox-prayer-toolkit/editor/prayerEdit/speakers";
import { addKindOps, applyTemplateOps, createTakenSpeakers, speakerOps } from "../src/importDraft/settingsOps";

function draft(): ImportDraft {
  return createImportDraft({
    sources: [readText("Ehre sei dem Vater\n\nund dem Sohne\n\nund dem Geiste")],
    variant: { lang: "de", variant: "standard", title: "Ehre", license: "CC0", source: "Test" },
    meta: { id: "ehre" },
  });
}

function run(d: ImportDraft, ops: ImportOp[]): ImportDraft {
  const result = applyImportOps(d, ops);
  if (!result.ok) throw new Error(result.error);
  return result.draft;
}

describe("speakerOps", () => {
  const made = () => {
    const d = draft();
    const next = addNamedSpeaker(importDraftToPrayer(d), "Kantor 2", [])!.prayer;
    return run(d, speakerOps(d, next, { added: "kantor-2" }, "b2"));
  };

  it("makes a speaker, names it and gives it to the Block, in one batch", () => {
    const d = made();
    const prayer = importDraftToPrayer(d);
    expect(prayer.structure.map((b) => b.speaker)).toEqual([undefined, "kantor-2", undefined]);
    expect(prayer.variants[0]!.speakers).toEqual({ "kantor-2": { name: "Kantor 2" } });
    expect(validateImportDraft(d).ok).toBe(true);
  });

  it("keeps names per language", () => {
    const two = run(made(), [{ op: "addVariant", variant: { lang: "en", variant: "standard", title: "Glory" } }]);
    const prayer = importDraftToPrayer(two);
    const next = setSpeakerLabel(prayer, prayer.variants[1]!, "kantor-2", { name: "Chanter" });
    const d = run(two, speakerOps(two, next));
    expect(importDraftToPrayer(d).variants.map((v) => v.speakers?.["kantor-2"]?.name)).toEqual(["Kantor 2", "Chanter"]);
  });

  it("renames and removes on every Block, left-out ones too", () => {
    let d = made();
    d = run(d, [{ op: "setExcluded", segments: [d.sources[0]!.segments[1]!.id], excluded: true }]);
    const renamed = renameSpeaker(importDraftToPrayer(d), "kantor-2", "psalmist")!;
    d = run(d, speakerOps(d, renamed, { moved: { from: "kantor-2", to: "psalmist" } }));
    expect(d.blocks[1]!.speaker).toBe("psalmist");
    expect(Object.keys(d.variants[0]!.speakers!)).toEqual(["psalmist"]);
    d = run(d, speakerOps(d, removeSpeaker(importDraftToPrayer(d), "psalmist"), { moved: { from: "psalmist", to: null } }));
    expect(d.blocks[1]!.speaker).toBeUndefined();
    expect(d.variants[0]!.speakers).toBeUndefined();
  });
});

describe("Kind operations", () => {
  it("makes a Kind for the Block, renames and removes it", () => {
    let d = run(draft(), addKindOps({ id: "refrain", speaker: true }, { block: "b2" }));
    d = run(d, [{ op: "setSpeaker", block: "b2", speaker: "choir" }]);
    expect(importDraftToPrayer(d).structure[1]).toMatchObject({ kind: "refrain", speaker: "choir" });
    d = run(d, [{ op: "renameKind", from: "refrain", to: "antiphon" }]);
    expect(d.kinds).toEqual([{ id: "antiphon", speaker: true }]);
    expect(importDraftToPrayer(d).structure[1]).toMatchObject({ kind: "antiphon", speaker: "choir" });
    d = run(d, [{ op: "removeKind", kind: "antiphon" }]);
    expect(d.kinds).toEqual([]);
    expect(importDraftToPrayer(d).structure[1]).toMatchObject({ kind: "verse", speaker: "choir" });
    expect(validateImportDraft(d).ok).toBe(true);
  });

  it("refuses a name that is taken or not a Kind of the draft", () => {
    const d = run(draft(), [{ op: "declareKind", kind: { id: "a" } }, { op: "declareKind", kind: { id: "b" } }]);
    for (const op of [
      { op: "renameKind", from: "a", to: "b" },
      { op: "renameKind", from: "a", to: "verse" },
      { op: "renameKind", from: "verse", to: "c" },
      { op: "removeKind", kind: "heading" },
    ] as const) {
      expect(applyImportOps(d, [op]).ok).toBe(false);
    }
  });

  it("adds what a template has and the draft lacks", () => {
    const d = run(draft(), [{ op: "declareKind", kind: { id: "a" } }]);
    const ops = applyTemplateOps(d, { id: "t", label: "T", kinds: [{ id: "a" }, { id: "b", speaker: true }] });
    expect(ops).toEqual([{ op: "declareKind", kind: { id: "b", speaker: true } }]);
  });
});

describe("speakers a switch took", () => {
  const spoken = () =>
    run(draft(), [
      { op: "declareKind", kind: { id: "refrain", speaker: true } },
      { op: "setKind", target: { block: "b1" }, kind: "refrain" },
      { op: "setSpeaker", block: "b1", speaker: "people" },
    ]);

  it("come back in the draft they were taken from, not in the next one with the same Block ids", () => {
    const taken = createTakenSpeakers();
    const off = taken.switch(1, spoken(), "refrain", false);
    expect(off.lost).toBe(1);
    const without = run(spoken(), off.ops);
    expect(run(without, taken.switch(1, without, "refrain", true).ops).blocks[0]!.speaker).toBe("people");
    const next = taken.switch(2, without, "refrain", true);
    expect(run(without, next.ops).blocks[0]!.speaker).toBeUndefined();
  });
});
