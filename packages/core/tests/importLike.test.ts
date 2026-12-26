import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  assignStyleGroups,
  createImportDraft,
  decidedBy,
  draftBlockPlainText,
  draftChanges,
  handEdit,
  likeBlocks,
  readText,
  suggestLike,
  type Decided,
  type ImportDraft,
  type ImportOp,
  type SegmentLook,
  type Source,
  type SuggestionLimits,
} from "../src/index.js";

const NO_LIMITS: SuggestionLimits = { decided: new Map(), dismissed: [] };

/** One segment per entry: text, and what it looks like. */
function source(lines: Array<string | [string, SegmentLook]>): Source {
  return assignStyleGroups({
    id: "s1",
    format: "html",
    name: "example.org/prayer",
    segments: lines.map((line, i) => {
      const [text, look] = typeof line === "string" ? [line, {}] : line;
      return { id: `s1-${i + 1}`, text, look };
    }),
  });
}

function draftOf(s: Source): ImportDraft {
  return createImportDraft({ sources: [s], variant: { lang: "de", variant: "standard" } });
}

const pasted = (text: string) => draftOf(readText(text));

function run(draft: ImportDraft, ops: ImportOp[], by: "model" | "human" = "human"): ImportDraft {
  const result = applyImportOps(draft, ops, by === "model" ? { by, confidence: 0.7 } : { by });
  if (!result.ok) throw new Error(result.error);
  return result.draft;
}

/** Make the change by hand and ask what to offer, as the app does. */
function offer(before: ImportDraft, ops: ImportOp[], limits: SuggestionLimits = NO_LIMITS) {
  const after = run(before, ops);
  const edit = handEdit(before, after);
  if (!edit) return null;
  const decided = decidedBy(limits.decided, draftChanges(before, after));
  return suggestLike(before, after, edit, { ...limits, decided });
}

const RED: SegmentLook = { italic: true, color: "#cc0000" };
const BODY: SegmentLook = { size: 12 };

/** A litany: petitions before a refrain, in a language no rule knows. */
const LITANY = `Qa zorun meta.

Ulim tora vo.

Sena palu kiro.

Ulim tora vo.

Dovi nala sum.

Ulim tora vo.

Kresh ambo tel.

Ulim tora vo.

Fino.`;

describe("likeBlocks", () => {
  it("is the Blocks of the same look, as All N like it counts them", () => {
    const draft = draftOf(source([["One", RED], ["Two", BODY], ["Three", RED], ["Four", BODY], ["Five", RED]]));
    expect(likeBlocks(draft, "b1")).toEqual(["b1", "b3", "b5"]);
  });

  it("keeps different printed labels of one look apart", () => {
    const draft = pasted("Sum: one two\n\nDor: three\n\nSum: four five\n\nsix seven");
    expect(likeBlocks(draft, "b1")).toEqual(["b1", "b3"]);
    expect(likeBlocks(draft, "b2")).toEqual(["b2"]);
  });

  it("tells plain lines apart by their place beside a refrain", () => {
    const draft = pasted(LITANY);
    expect(likeBlocks(draft, "b3")).toEqual(["b1", "b3", "b5", "b7"]);
    expect(likeBlocks(draft, "b4")).toEqual(["b2", "b4", "b6", "b8"]);
  });

  it("is only the Block itself when nothing sets it apart", () => {
    const draft = pasted("one two\n\nthree four\n\nfive six");
    expect(likeBlocks(draft, "b2")).toEqual(["b2"]);
  });
});

describe("suggestions", () => {
  it("offers the Kind for the other lines of the same look", () => {
    const draft = draftOf(
      source([["Alpha", RED], ["some words here", BODY], ["Beta", RED], ["more words", BODY], ["Gamma", RED]]),
    );
    const found = offer(draft, [{ op: "setKind", target: { block: "b1" }, kind: "heading" }]);
    expect(found?.block).toBe("b1");
    expect(found?.targets).toEqual(["b3", "b5"]);
    expect(found?.ops).toEqual([
      { op: "setKind", target: { block: "b3" }, kind: "heading" },
      { op: "setKind", target: { block: "b5" }, kind: "heading" },
    ]);
  });

  it("offers nothing for plain text with nothing to compare", () => {
    const draft = pasted("one two\n\nthree four\n\nfive six\n\nseven");
    expect(offer(draft, [{ op: "setKind", target: { block: "b2" }, kind: "heading" }])).toBeNull();
  });

  it("offers a speaker for the lines with the same printed label", () => {
    const draft = pasted("Zed: one\n\nwords\n\nZed: two\n\nZed: three\n\nQu: four");
    const found = offer(draft, [{ op: "setSpeaker", block: "b1", speaker: "priest" }]);
    expect(found?.targets).toEqual(["b3", "b4"]);
    expect(found?.ops[0]).toEqual({ op: "setSpeaker", block: "b3", speaker: "priest" });
  });

  it("offers a speaker for the answers of a litany", () => {
    const found = offer(pasted(LITANY), [{ op: "setSpeaker", block: "b2", speaker: "choir" }]);
    expect(found?.targets).toEqual(["b4", "b6", "b8"]);
  });

  it("leaves out what the user decided before, and what would not change", () => {
    let draft = pasted("Zed: one\n\nZed: two\n\nZed: three\n\nZed: four\n\nZed: five");
    draft = run(draft, [{ op: "setSpeaker", block: "b2", speaker: "deacon" }]);
    draft = run(draft, [{ op: "setSpeaker", block: "b3", speaker: "priest" }], "model");
    const decided = new Map<string, ReadonlySet<Decided>>([["b4", new Set<Decided>(["speaker"])]]);
    // b2 was decided by hand, b3 has it already, b4 the user touched: only b5 is left.
    expect(offer(draft, [{ op: "setSpeaker", block: "b1", speaker: "priest" }], { decided, dismissed: [] })).toBeNull();
    const open = offer(draft, [{ op: "setSpeaker", block: "b1", speaker: "priest" }]);
    expect(open?.targets).toEqual(["b4", "b5"]);
  });

  it("offers nothing for one other Block, a bulk change, typing or a split", () => {
    const two = pasted("Zed: one\n\nZed: two");
    expect(offer(two, [{ op: "setSpeaker", block: "b1", speaker: "priest" }])).toBeNull();
    const three = pasted("Zed: one two\n\nZed: two\n\nZed: three");
    expect(
      offer(three, [
        { op: "setSpeaker", block: "b1", speaker: "priest" },
        { op: "setSpeaker", block: "b2", speaker: "priest" },
      ]),
    ).toBeNull();
    expect(offer(three, [{ op: "setText", block: "b1", variant: "v1", content: "Zed: one two more" }])).toBeNull();
    expect(offer(three, [{ op: "split", block: "b1", variant: "v1", at: 9 }])).toBeNull();
  });

  it("offers to leave out, and to restore, what looks the same", () => {
    const small: SegmentLook = { size: 8 };
    const draft = draftOf(
      source([["a b c d e f", BODY], ["home", small], ["g h i j k l", BODY], ["print", small], ["share", small]]),
    );
    const found = offer(draft, [{ op: "deleteBlock", block: "b2" }]);
    expect(found?.targets).toEqual(["b4", "b5"]);
    const left = run(draft, [...found!.ops, { op: "deleteBlock", block: "b2" }]);
    const back = offer(left, [{ op: "setExcluded", segments: ["s1-2"], excluded: false }]);
    expect(back?.targets).toEqual(["b4", "b5"]);
    const restored = run(left, back!.ops);
    expect(restored.excluded).toEqual(["s1-2"]);
  });

  it("offers to take off the same printed label", () => {
    const draft = pasted("Ref: one\n\nRef: two\n\nRef: three\n\nfour");
    const found = offer(draft, [{ op: "setText", block: "b1", variant: "v1", content: "one" }]);
    expect(found?.edit.what).toBe("label");
    expect(found?.targets).toEqual(["b2", "b3"]);
    const done = run(draft, found!.ops);
    expect(draftBlockPlainText(done, done.blocks[1]!, "v1")).toBe("two");
  });

  it("offers the same inline annotation for bracketed passages", () => {
    const draft = pasted("Amen (thrice)\n\nwords (twice) here\n\nplain line\n\nmore (once)");
    const found = offer(draft, [{ op: "setNote", block: "b1", variant: "v1", start: 5, end: 13, note: true }]);
    expect(found?.targets).toEqual(["b2", "b4"]);
    expect(found?.ops[0]).toEqual({ op: "setNote", block: "b2", variant: "v1", note: true, start: 6, end: 13 });
  });

  it("stops for a dismissed context, and for the draft after three", () => {
    const draft = draftOf(source([["Alpha", RED], ["the body text is the longest of this page", BODY], ["Beta", RED], ["Gamma", RED]]));
    const ops: ImportOp[] = [{ op: "setKind", target: { block: "b1" }, kind: "heading" }];
    const { key } = offer(draft, ops)!;
    expect(offer(draft, ops, { decided: new Map(), dismissed: [key] })).toBeNull();
    // The same context with another Kind is the same kind of change.
    expect(
      offer(draft, [{ op: "setKind", target: { block: "b3" }, kind: "annotation" }], {
        decided: new Map(),
        dismissed: [key],
      }),
    ).toBeNull();
    expect(offer(draft, ops, { decided: new Map(), dismissed: ["x", "y", "z"] })).toBeNull();
  });

  /** Work of the search's sort (strings, look-ups), of a fixed size: what this machine does just now. */
  const work = () => {
    const seen = new Map<string, number[]>();
    for (let i = 0; i < 2500; i++) {
      const text = `  Deacon: petition ${i}, Lord, have mercy.  `.replace(/\s+/g, " ").trim().toLowerCase();
      const key = text.replace(/\d+/g, "#");
      const found = seen.get(key);
      if (found) found.push(i);
      else seen.set(key, [i]);
    }
    return seen.size;
  };

  it("answers 1000 Blocks at once", () => {
    const lines: Array<[string, SegmentLook]> = [];
    for (let i = 0; i < 1000; i++) {
      lines.push(i % 4 === 0 ? [`Heading ${i}`, RED] : i % 2 ? ["Lord, have mercy.", BODY] : [`Deacon: petition ${i}`, BODY]);
    }
    const draft = draftOf(source(lines));
    const times: number[] = [];
    const yardstick: number[] = [];
    for (let round = 0; round < 15; round++) {
      // A new draft object each round, as after an edit: nothing is cached.
      const before = { ...draft };
      const after = run(before, [{ op: "setKind", target: { block: "b1" }, kind: "heading" }]);
      const start = performance.now();
      const edit = handEdit(before, after)!;
      const found = suggestLike(before, after, edit, NO_LIMITS);
      const between = performance.now();
      expect(work()).toBe(1);
      yardstick.push(performance.now() - between);
      times.push(between - start);
      expect(found?.targets.length).toBe(249);
    }
    // Against work of the same rounds, so that other programs slow both; the best round of each.
    // Calm on an Apple M3: 2.4 (2 ms); 6 is about 5 ms there; a search that compares every Block with every other is far past 6.
    expect(Math.min(...times) / Math.min(...yardstick)).toBeLessThan(6);
  });
});
