/** "Pair in order from here on": translations move, the first language never does. */
import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  createImportDraft,
  draftBlockPlainText,
  draftDoubtfulPairs,
  readText,
  type ImportDraft,
  type ImportOp,
} from "../src/index.js";

const apply = (d: ImportDraft, ops: ImportOp[]) => {
  const made = applyImportOps(d, ops);
  if (!made.ok) throw new Error(made.error);
  return made.draft;
};

/** German, then each further language paired by order, as the import does. */
function paired(german: string[], ...others: string[][]): ImportDraft {
  let d = createImportDraft({ sources: [readText(german.join("\n\n"), { id: "s1" })], variant: { lang: "de", variant: "standard" } });
  others.forEach((paragraphs, i) => {
    d = apply(d, [
      { op: "addVariant", variant: { lang: ["el", "fr"][i]!, variant: "standard" } },
      { op: "addSource", source: readText(paragraphs.join("\n\n"), { id: `s${i + 2}` }), variant: `v${i + 2}` },
      { op: "pairByOrder", variant: `v${i + 2}` },
    ]);
  });
  return d;
}

/** One line per Block: "de|el|fr", a missing language empty. */
const rows = (d: ImportDraft) => d.blocks.map((b) => d.variants.map((v) => draftBlockPlainText(d, b, v.key)).join("|"));
const german = (d: ImportDraft) => d.blocks.filter((b) => b.content.v1).map((b) => b.id);
/** `block` takes the line that reads `line`, and what follows takes what follows. */
const inOrder = (d: ImportDraft, block: string, line: string, variant = "v2") => {
  const from = d.blocks.find((b) => draftBlockPlainText(d, b, variant) === line)!.id;
  const next = apply(d, [{ op: "pairInOrder", block, variant, from }]);
  expect(german(next), "no German Block moves").toEqual(german(d));
  return next;
};

describe("pair in order from here on", () => {
  it("puts a shift from the top right in one go; the line too many stands above", () => {
    expect(rows(inOrder(paired(["A", "B", "C"], ["x", "a", "b", "c"]), "b1", "a"))).toEqual(["|x", "A|a", "B|b", "C|c"]);
  });

  it("starts in the middle and leaves what is above alone", () => {
    expect(rows(inOrder(paired(["A", "B", "C", "D"], ["a", "x", "b", "c", "d"]), "b2", "b"))).toEqual(["A|a", "|x", "B|b", "C|c", "D|d"]);
  });

  it("takes a line from the Block above, where the second language lacks one", () => {
    const d = paired(["A", "B", "C", "D"], ["a", "c", "d"]);
    expect(rows(d)).toEqual(["A|a", "B|c", "C|d", "D|"]);
    expect(rows(inOrder(d, "b3", "c"))).toEqual(["A|a", "B|", "C|c", "D|d"]);
  });

  it("takes loose and paired lines alike, in the source's order", () => {
    let d = paired(["A", "B", "C", "D"], ["x", "a", "b", "c"]);
    d = apply(d, [{ op: "unpairVariant", block: "b2", variant: "v2" }, { op: "unpairVariant", block: "b3", variant: "v2" }]);
    expect(rows(d)).toEqual(["A|x", "B|", "|a", "C|", "|b", "D|c"]);
    expect(rows(inOrder(d, "b1", "a"))).toEqual(["|x", "A|a", "B|b", "C|c", "D|"]);
  });

  it("leaves what is left over on its own, after the last Block", () => {
    expect(rows(inOrder(paired(["A", "B"], ["a", "x", "b", "y"]), "b2", "b"))).toEqual(["A|a", "|x", "B|b", "|y"]);
    expect(rows(inOrder(paired(["A", "B"], ["a", "b", "c", "d"]), "b1", "a"))).toEqual(["A|a", "B|b", "|c", "|d"]);
  });

  it("passes left-out Blocks and leaves the other translations", () => {
    let d = paired(["A", "B", "weg", "C"], ["x", "a", "b", "c"], ["un", "deux", "weg", "trois"]);
    d = apply(d, [{ op: "setBlockExcluded", block: "b3", excluded: true }]);
    const third = (x: ImportDraft) => x.blocks.filter((b) => b.content.v1).map((b) => draftBlockPlainText(x, b, "v3"));
    const next = inOrder(d, "b1", "a");
    expect(rows(next).filter((r) => r.startsWith("A|"))).toEqual(["A|a|un"]);
    expect(third(next)).toEqual(third(d));
  });

  it("marks only the pair picked as the user's; those after it are new pairs, to be checked", () => {
    const d = inOrder(paired(["A", "B", "C"], ["x", "a", "b", "c"]), "b1", "a");
    expect(d.blocks.filter((b) => b.content.v1).map((b) => b.origin.paired)).toEqual([["v2"], undefined, undefined]);
  });

  it("re-pairs one the user paired by hand, which is then as new as the others", () => {
    let d = paired(["A", "B", "C"], ["a", "x", "b", "c"]);
    d = apply(d, [{ op: "unpairVariant", block: "b2", variant: "v2" }]);
    const from = d.blocks.find((b) => draftBlockPlainText(d, b, "v2") === "x" && !b.content.v1)!.id;
    d = apply(d, [{ op: "pairVariant", block: "b2", variant: "v2", from, hand: true }]);
    expect(d.blocks.find((b) => b.id === "b2")!.origin.paired).toEqual(["v2"]);
    d = inOrder(d, "b1", "x");
    expect(d.blocks.find((b) => b.id === "b2")!.origin.paired).toBeUndefined();
  });

  it("lets a paragraph stand without one: those after it take the lines from its own on", () => {
    const d = paired(["A", "B", "C", "D"], ["a", "c", "d"]);
    const next = apply(d, [{ op: "pairInOrder", block: "b2", variant: "v2" }]);
    expect(rows(next)).toEqual(["A|a", "B|", "C|c", "D|d"]);
    expect(next.blocks.map((b) => b.origin.paired)).toEqual([undefined, undefined, undefined, undefined]);
    expect(applyImportOps(next, [{ op: "pairInOrder", block: "b2", variant: "v2" }]).ok, "it has none to give on").toBe(false);
  });

  it("refuses the first language and a Block that is no line", () => {
    const d = paired(["A", "B"], ["a"]);
    expect(applyImportOps(d, [{ op: "pairInOrder", block: "b1", variant: "v1", from: "b2" }]).ok).toBe(false);
    expect(applyImportOps(d, [{ op: "pairInOrder", block: "b1", variant: "v2", from: "b2" }]).ok).toBe(false);
  });
});

describe("a pair the sorting doubts", () => {
  const doubt = (d: ImportDraft, ...blocks: string[]) => apply(d, blocks.map((block): ImportOp => ({ op: "doubtPair", block, variant: "v2" })));
  const base = () => paired(["A", "B", "C"], ["x", "a", "b"]);

  it("is kept as it is, and only the first one is to check", () => {
    const d = doubt(base(), "b2", "b1", "b3");
    expect(rows(d)).toEqual(rows(base()));
    expect(draftDoubtfulPairs(d)).toEqual([{ block: "b1", variant: "v2" }]);
  });

  it("goes on to the next once the user says it is right, or its pair changes", () => {
    let d = doubt(base(), "b1", "b2", "b3");
    d = apply(d, [{ op: "confirm", block: "b1", what: "pair", variant: "v2" }]);
    expect(draftDoubtfulPairs(d)).toEqual([{ block: "b2", variant: "v2" }]);
    d = apply(d, [{ op: "setKind", target: { block: "b2" }, kind: "heading" }]);
    expect(draftDoubtfulPairs(d), "a Kind says nothing about the pair").toEqual([{ block: "b2", variant: "v2" }]);
    expect(draftDoubtfulPairs(inOrder(d, "b2", "b"))).toEqual([]);
  });
});

describe("parting a translation upwards", () => {
  it("puts it above its Block", () => {
    const d = apply(paired(["A", "B"], ["a", "b"]), [{ op: "unpairVariant", block: "b2", variant: "v2", above: true }]);
    expect(rows(d)).toEqual(["A|a", "|b", "B|"]);
  });
});
