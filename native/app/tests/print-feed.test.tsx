import { expect, test } from "nsh/test";
import { createPrintFeed, type PrintSource } from "../src/print/printFeed";

test("reopening Pages reuses unchanged Blocks but sends a complete book", () => {
  const column = { lang: "de", variant: "standard" };
  const block = (id: string, text: string) => ({ id, kind: "heading", translations: [{ ...column, text }] });
  const first = block("a", "One");
  const source: PrintSource = {
    root: "root", document: "root\np\nmain", columns: [column], styles: {}, layout: {},
    prayer: {
      id: "p", type: "prayer", variants: [{ ...column, title: "Test", license: "l", source: "s" }],
      structure: [first, block("b", "Two")],
    },
  };
  const before = createPrintFeed()(source);
  const next = { ...source, prayer: { ...source.prayer, structure: [first, block("b", "Three")] } };
  const reopened = createPrintFeed()(next);
  const row = (result: typeof before, id: string) => result.input.rows.find((r) => r.id === id);
  expect(row(before, "a")).toBeTruthy();
  expect(row(reopened, "a") === row(before, "a")).toBe(true);
  expect(row(reopened, "b") === row(before, "b")).toBe(false);
  const fresh = createPrintFeed()({ ...next, document: "other" });
  expect(reopened.input).toEqual(fresh.input);
  expect(reopened.message?.rows).toEqual(fresh.input.rows);
  expect(row(reopened, "a") === row(fresh, "a")).toBe(false);
});
