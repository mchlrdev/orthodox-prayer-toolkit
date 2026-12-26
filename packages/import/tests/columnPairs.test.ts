/** A second language from a column: rows of a table, or heights on a page, say what belongs together. */
import { describe, expect, it } from "vitest";
import { applyImportOps, createImportDraft, draftBlockPlainText, readText, type ImportDraft, type ImportOp, type Source, type SourceSegment } from "@orthodox-prayer-toolkit/core";
import { addColumnOps, addLanguageOps, freePair, pairOps } from "../src/importDraft/editorOps";
import { segmentsAbove } from "../src/importDraft/sourceView";
import { random } from "./reactShim";

/** The pairs after adding the second column: "left|right", a missing side empty. */
function paired(segments: SourceSegment[], format: Source["format"] = "docx"): string[] {
  const draft = createImportDraft({ sources: [{ id: "s1", format, name: "book", segments }], variant: { lang: "de", variant: "standard" } });
  const result = applyImportOps(draft, addColumnOps(draft, { column: 1, origin: "", variant: { lang: "en", variant: "standard" } }));
  if (!result.ok) throw new Error(result.error);
  const d = result.draft;
  return d.blocks.map((b) => ["v1", "v2"].map((v) => draftBlockPlainText(d, b, v)).join("|"));
}

/** Rows of a table: a cell per language, "" for an empty one; a string alone spans both. */
function table(...rows: Array<[string, string] | string>): SourceSegment[] {
  let n = 0;
  return rows.flatMap((row, at) => {
    const cells = typeof row === "string" ? [{ text: row, column: undefined }] : row.map((text, i) => ({ text, column: i + 1 }));
    return cells.flatMap(({ text, column }) =>
      text ? [{ id: `s1-${++n}`, text, look: column ? { column } : {}, row: at + 1 }] : [],
    );
  });
}

describe("a two-language table", () => {
  it.each([
    ["at the start", table(["Eins", ""], ["Zwei", "Two"], ["Drei", "Three"]), ["Eins|", "Zwei|Two", "Drei|Three"]],
    ["in the middle", table(["Eins", "One"], ["Zwei", ""], ["Drei", "Three"]), ["Eins|One", "Zwei|", "Drei|Three"]],
    ["twice in a row", table(["Eins", "One"], ["Zwei", ""], ["Drei", ""], ["Vier", "Four"]), ["Eins|One", "Zwei|", "Drei|", "Vier|Four"]],
    ["on the left", table(["Eins", "One"], ["", "Two"], ["Drei", "Three"]), ["Eins|One", "|Two", "Drei|Three"]],
    ["under a merged cell", table(["Eins", "One"], "Über beide", ["Drei", "Three"]), ["Eins|One", "Über beide|", "Drei|Three"]],
    ["on the left, under a heading", table(["Eins", "One"], "Über beide", ["", "Two"], ["Drei", "Three"]), ["Eins|One", "Über beide|", "|Two", "Drei|Three"]],
    ["on both sides in turn", table(["Eins", "One"], ["Zwei", ""], ["", "Three"], ["Vier", "Four"]), ["Eins|One", "Zwei|", "|Three", "Vier|Four"]],
  ])("keeps its rows with a gap %s", (_name, segments, pairs) => {
    expect(paired(segments)).toEqual(pairs);
  });

  it("stands row by row as the document has it, for random tables", () => {
    for (let seed = 0; seed < 300; seed++) {
      const next = random(seed);
      const rows: Array<[string, string] | string> = [];
      const expected: string[] = [];
      // The first row has both, or there would be no second column to add.
      for (let r = 0; r < 2 + next(8); r++) {
        const kind = r === 0 ? 0 : next(4);
        if (kind === 3) rows.push(`H${r}`);
        else rows.push([kind === 2 ? "" : `L${r}`, kind === 1 ? "" : `R${r}`]);
        expected.push(kind === 3 ? `H${r}|` : `${kind === 2 ? "" : `L${r}`}|${kind === 1 ? "" : `R${r}`}`);
      }
      expect(paired(table(...rows)), `seed ${seed}: ${JSON.stringify(rows)}`).toEqual(expected);
    }
  });
});

/** Two columns of a page, in reading order: the left column, then the right one. `y` in points. */
function page(left: Array<[string, number]>, right: Array<[string, number]>): SourceSegment[] {
  let n = 0;
  return [left, right].flatMap((column, i) =>
    column.map(([text, y]) => ({ id: `s1-${++n}`, text, look: {}, area: { page: 1, column: i, x: 40 + i * 300, y, width: 240, height: 30 } })),
  );
}

describe("a two-column PDF", () => {
  it.each([
    ["at the start", page([["Eins", 100], ["Zwei", 150], ["Drei", 200]], [["Two", 152], ["Three", 201]]), ["Eins|", "Zwei|Two", "Drei|Three"]],
    ["in the middle", page([["Eins", 100], ["Zwei", 150], ["Drei", 200]], [["One", 101], ["Three", 198]]), ["Eins|One", "Zwei|", "Drei|Three"]],
    ["twice in a row", page([["Eins", 100], ["Zwei", 150], ["Drei", 200], ["Vier", 250]], [["One", 100], ["Four", 250]]), ["Eins|One", "Zwei|", "Drei|", "Vier|Four"]],
    ["on the left, where it stays between its neighbours", page([["Eins", 100], ["Drei", 200]], [["One", 100], ["Two", 150], ["Three", 200]]), ["Eins|One", "|Two", "Drei|Three"]],
  ])("keeps its heights with a gap %s", (_name, segments, pairs) => {
    expect(paired(segments, "pdf")).toEqual(pairs);
  });
});

describe("pairing by hand with three languages", () => {
  const step = (d: ImportDraft, ops: ImportOp[]) => {
    const result = applyImportOps(d, ops);
    if (!result.ok) throw new Error(result.error);
    return result.draft;
  };
  const add = (d: ImportDraft, lang: string, text: string, id: string) => step(d, addLanguageOps(d, readText(text, { id }), { lang, variant: "standard", origin: "" }));
  const start = createImportDraft({ sources: [readText("Eins\n\nZwei", { id: "s1" })], variant: { lang: "de", variant: "standard" } });
  const three = add(add(start, "en", "One\n\nTwo", "s2"), "fr", "Un\n\nDeux", "s3");
  const words = (d: ImportDraft) => d.blocks.map((b) => Object.keys(b.content).sort().join("+"));
  const choose = (d: ImportDraft, id: string) => {
    const block = d.blocks.find((b) => b.id === id)!;
    return step(d, pairOps(d, freePair(d, block)!));
  };

  it("gives a parted language back from the Block it left, and from below", () => {
    const parted = step(three, [{ op: "unpairVariant", block: "b1", variant: "v2" }]);
    expect(words(parted)).toEqual(["v1+v3", "v2", "v1+v2+v3"]);
    // From the Block that lacks it, the lone one below; from the lone one, the Block above.
    expect(words(choose(parted, "b1"))).toEqual(["v1+v2+v3", "v1+v2+v3"]);
    const lone = parted.blocks.find((b) => Object.keys(b.content).join() === "v2")!.id;
    expect(words(choose(parted, lone))).toEqual(["v1+v2+v3", "v1+v2+v3"]);
  });

  it("pairs a lone Block with one below when none above lacks its language", () => {
    let d = step(three, [{ op: "unpairVariant", block: "b2", variant: "v3" }]);
    d = step(d, [{ op: "moveBlock", block: d.blocks.at(-1)!.id, to: 0 }]);
    expect(words(d)).toEqual(["v3", "v1+v2+v3", "v1+v2"]);
    expect(words(choose(d, d.blocks[0]!.id))).toEqual(["v1+v2+v3", "v1+v2+v3"]);
  });
});

describe("a two-column page with a heading across it", () => {
  it("keeps a translation that stands alone below the heading there", () => {
    const at = (text: string, column: number | undefined, y: number): SourceSegment => ({
      id: `s1-${text}`,
      text,
      look: {},
      area: { page: 1, ...(column === undefined ? {} : { column }), x: 40 + (column ?? 0) * 300, y, width: 240, height: 30 },
    });
    const segments = [at("Eins", 0, 50), at("One", 1, 50), at("Titel", undefined, 100), at("Zwei", 0, 200), at("Only", 1, 150), at("Two", 1, 200)];
    expect(paired(segments, "pdf")).toEqual(["Eins|One", "Titel|", "|Only", "Zwei|Two"]);
  });
});

describe("“Start here”", () => {
  const two = page([["Titel links", 50], ["Vorher links", 100], ["Ab hier links", 150]], [["Vorher rechts", 100], ["Ab hier rechts", 151]]);
  const texts = (ids: string[]) => ids.map((id) => two.find((s) => s.id === id)!.text);

  it("leaves out what stands above on the page, not what comes before in reading order", () => {
    const right = two.find((s) => s.text === "Ab hier rechts")!;
    expect(texts(segmentsAbove(two, [right.id]))).toEqual(["Titel links", "Vorher links", "Vorher rechts"]);
  });

  it("goes by reading order where the columns run on from one into the other", () => {
    // Text flowing over two columns: hardly a paragraph stands level with one.
    const run = page([["Eins", 50], ["Zwei", 100], ["Drei", 150]], [["Vier", 50], ["Fünf", 120], ["Sechs", 190]]);
    const at = (text: string) => run.find((s) => s.text === text)!.id;
    expect(segmentsAbove(run, [at("Fünf")]).map((id) => run.find((s) => s.id === id)!.text)).toEqual(["Eins", "Zwei", "Drei", "Vier"]);
  });

  it("takes pages before whole, and goes by order where nothing says where text stands", () => {
    const later = [...two, { id: "s1-9", text: "Seite zwei", look: {}, area: { page: 2, x: 40, y: 20, width: 240, height: 30 } }];
    expect(segmentsAbove(later, ["s1-9"])).toHaveLength(5);
    const plain = readText("Eins\n\nZwei\n\nDrei", { id: "p" }).segments;
    expect(segmentsAbove(plain, [plain[2]!.id])).toEqual([plain[0]!.id, plain[1]!.id]);
  });
});
