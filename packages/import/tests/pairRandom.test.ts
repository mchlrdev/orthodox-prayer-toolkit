/**
 * A translation that lines too many and too few have shifted, with the model's
 * answers coming in: one "Pair in order from here on" (or "Unpair") per fault
 * arrives at the right pairs, and no Block of the first language ever moves.
 */
import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  createImportDraft,
  decisionStep,
  draftBlockPlainText,
  draftBlockVisible,
  draftDoubtfulPairs,
  firstDraftBatches,
  readText,
  type DecisionBatch,
  type DecisionItem,
  type ImportDraft,
  type ImportOp,
} from "@orthodox-prayer-toolkit/core";
import { pairItems } from "../src/importDraft/editorOps";
import { random } from "./reactShim";

const SEEDS = Number(process.env.SEEDS ?? 500);

function apply(d: ImportDraft, ops: ImportOp[]): ImportDraft {
  const made = applyImportOps(d, ops);
  if (!made.ok) throw new Error(`${JSON.stringify(ops)}: ${made.error}`);
  return made.draft;
}

function run(seed: number): void {
  const pick = random(seed);
  const one = <T>(list: readonly T[]): T => list[pick(list.length)]!;
  const n = 4 + pick(8);
  // Some German paragraphs (headings) have no Greek; the Greek has lines of its own.
  const bare = new Set(Array.from({ length: n }, (_, i) => i).filter(() => pick(7) === 0));
  const german = Array.from({ length: n }, (_, i) => `D${i}`);
  const greek = german.flatMap((_, i) => (bare.has(i) ? [] : [`g${i}`]));
  const extras = pick(3);
  for (let extra = 0; extra < extras; extra++) greek.splice(pick(greek.length + 1), 0, `x${extra}`);
  let d = createImportDraft({ sources: [readText(german.join("\n\n"), { id: "s1" })], variant: { lang: "de", variant: "standard" } });
  d = apply(d, [
    { op: "addVariant", variant: { lang: "el", variant: "standard" } },
    { op: "addSource", source: readText(greek.join("\n\n"), { id: "s2" }), variant: "v2" },
    { op: "pairByOrder", variant: "v2" },
  ]);
  // Now and then a German paragraph is left out, with whatever stands beside it.
  const leftOut = pick(3) === 0 ? 1 : 0;
  if (leftOut) d = apply(d, [{ op: "setBlockExcluded", block: `b${1 + pick(n)}`, excluded: true }]);

  const text = (id: string, key: string) => draftBlockPlainText(d, d.blocks.find((b) => b.id === id)!, key);
  const germans = () => d.blocks.filter((b) => b.content.v1).map((b) => b.id);
  const order = germans();
  const shown = () => d.blocks.filter((b) => draftBlockVisible(d, b));
  const lineOf = (b: ImportDraft["blocks"][number]) => Number(text(b.id, "v1").slice(1));
  /** What a German Block should read; a Greek line hidden with a left-out Block cannot be had. */
  const want = (b: ImportDraft["blocks"][number]) => {
    const i = lineOf(b);
    return !bare.has(i) && shown().some((x) => text(x.id, "v2") === `g${i}`) ? `g${i}` : "";
  };
  const wrong = () => shown().filter((b) => b.content.v1 && text(b.id, "v2") !== want(b));
  const log: string[] = [];

  // The model's answers arrive whenever; one about a Block changed since is dropped, as in the app.
  type Question = { batch: DecisionBatch; item: DecisionItem; asked: ImportDraft["blocks"][number] };
  const questions: Question[] = [];
  const ask = (blocks?: ReadonlySet<string>) => {
    const batch = firstDraftBatches(d, "v2").find((b) => b.kind === "pair");
    for (const item of batch?.items ?? []) {
      if (!blocks || blocks.has(item.block)) questions.push({ batch: batch!, item, asked: d.blocks.find((b) => b.id === item.block)! });
    }
  };
  const answer = () => {
    const [next] = questions.splice(pick(questions.length), 1);
    if (!next || d.blocks.find((b) => b.id === next.item.block) !== next.asked) return;
    const different = wrong().some((b) => b.id === next.item.block);
    const step = decisionStep(d, next.batch, next.item, different ? [0.1, 0.9] : [0.9, 0.1]);
    if (!step) return;
    const before = d.blocks.map((b) => b.content);
    d = apply(d, step.ops);
    expect(d.blocks.map((b) => b.content), "the model parts nothing").toEqual(before);
  };
  /** With every answer in, the mark is on the first wrong pair the user did not pick. */
  const marked = () => {
    while (questions.length) answer();
    const first = wrong().find((b) => b.content.v2 && !b.origin.paired?.includes("v2"));
    expect(draftDoubtfulPairs(d), `seed ${seed}:\n${log.join("\n")}`).toEqual(first ? [{ block: first.id, variant: "v2" }] : []);
  };
  ask();
  // Sometimes all are in before the user starts.
  if (pick(2) === 0) marked();

  /** One per extra line, per paragraph without one and for a line left out with its paragraph; one to spare. */
  const limit = bare.size + extras + leftOut + 1;
  for (let presses = 0; wrong().length > 0; presses++) {
    const said = `seed ${seed}:\n${log.join("\n")}\n${d.blocks.map((b) => `${b.id} ${text(b.id, "v1")}|${text(b.id, "v2")}`).join("\n")}`;
    expect(presses, `too many presses, ${said}`).toBeLessThan(limit);
    while (questions.length && pick(3) === 0) answer();
    // The user reads from the top and puts the first wrong paragraph right.
    const at = wrong()[0]!;
    const meant = want(at) ? at : shown().find((b) => b.content.v1 && lineOf(b) > lineOf(at) && want(b));
    // "Pair in order from here on" lists the lines about a paragraph, its own among them.
    const listed = (b: ImportDraft["blocks"][number]) =>
      [b.id, ...pairItems(d, b, "v2").map((item) => item.from)].find((id) => text(id, "v2") === want(b));
    // Where this one should have none, the next one that has a line: that press may free this one too.
    const line = want(at) || !meant || text(meant.id, "v2") === want(meant) || !listed(meant) ? at : meant;
    if (want(line)) {
      const from = listed(line);
      expect(from, `not listed: ${want(line)} at ${line.id}, ${said}`).toBeDefined();
      log.push(`${line.id}: in order from ${want(line)}`);
      const before = d;
      d = apply(d, [{ op: "pairInOrder", block: line.id, variant: "v2", from: from! }]);
      // The pairs it made anew are asked about again.
      ask();
      if (pick(2) === 0) marked();
    } else {
      log.push(`${at.id}: Unpair`);
      d = apply(d, [{ op: "unpairVariant", block: at.id, variant: "v2" }]);
    }
    expect(germans(), `a German Block moved, ${log.join(", ")}`).toEqual(order);
  }
  marked();
}

describe("putting shifted pairs right", () => {
  it(`ends right over ${SEEDS} random drafts`, () => {
    for (let seed = 0; seed < SEEDS; seed++) run(seed);
  }, 600_000);
});

describe("one line too many, on either side", () => {
  const start = (german: string[], greek: string[]) =>
    apply(createImportDraft({ sources: [readText(german.join("\n\n"), { id: "s1" })], variant: { lang: "de", variant: "standard" } }), [
      { op: "addVariant", variant: { lang: "el", variant: "standard" } },
      { op: "addSource", source: readText(greek.join("\n\n"), { id: "s2" }), variant: "v2" },
      { op: "pairByOrder", variant: "v2" },
    ]);
  const rows = (d: ImportDraft) => d.blocks.map((b) => `${draftBlockPlainText(d, b, "v1")}|${draftBlockPlainText(d, b, "v2")}`);
  const inOrder = (d: ImportDraft, block: number, line: string) => {
    const from = d.blocks.find((b) => draftBlockPlainText(d, b, "v2") === line)!.id;
    return apply(d, [{ op: "pairInOrder", block: d.blocks[block]!.id, variant: "v2", from }]);
  };

  it("where the model calls every pair different, parts none and is put right in one press", () => {
    let d = start(["A", "B", "C", "D"], ["x", "a", "b", "c", "d"]);
    const before = rows(d);
    const batch = firstDraftBatches(d).find((b) => b.kind === "pair")!;
    for (const item of batch.items) d = apply(d, decisionStep(d, batch, item, [0.1, 0.9])!.ops);
    expect(rows(d)).toEqual(before);
    expect(draftDoubtfulPairs(d)).toEqual([{ block: "b1", variant: "v2" }]);
    d = inOrder(d, 0, "a");
    expect(rows(d)).toEqual(["|x", "A|a", "B|b", "C|c", "D|d"]);
    expect(draftDoubtfulPairs(d)).toEqual([]);
  });

  it("takes one press each for a line too many further up and one missing further down", () => {
    // Even in number: a line too many after A, E has none.
    let d = start(["A", "B", "C", "D", "E", "F"], ["a", "x", "b", "c", "d", "f"]);
    d = inOrder(d, 1, "b");
    expect(rows(d)).toEqual(["A|a", "|x", "B|b", "C|c", "D|d", "E|f", "F|"]);
    d = inOrder(d, 6, "f");
    expect(rows(d)).toEqual(["A|a", "|x", "B|b", "C|c", "D|d", "E|", "F|f"]);
  });

  it("lists the nearest first, the one above before the one below", () => {
    const d = start(["A", "B", "C"], ["a", "b", "c"]);
    expect(pairItems(d, d.blocks[1]!, "v2").map((item) => draftBlockPlainText(d, item.other, "v2"))).toEqual(["a", "c"]);
  });
});
