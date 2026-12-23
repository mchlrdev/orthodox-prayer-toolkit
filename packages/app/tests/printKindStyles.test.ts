import { describe, expect, it } from "vitest";
import type { StyleMap } from "@orthodox-prayer-toolkit/core";
import { reusePrintStyles } from "../src/print/printKindStyles";

const fresh = (): StyleMap => ({
  verse: { fontSize: "1rem", fontWeight: "400" },
  title: { fontSize: "1.5rem", initialCap: "true" },
});

describe("reusePrintStyles", () => {
  it("returns the previous map when nothing changed", () => {
    const prev = fresh();
    expect(reusePrintStyles(prev, fresh())).toBe(prev);
  });

  it("renews only the Kind that changed", () => {
    const prev = fresh();
    const next = fresh();
    next.verse = { ...next.verse, fontWeight: "700" };
    const out = reusePrintStyles(prev, next);
    expect(out).not.toBe(prev);
    expect(out.title).toBe(prev.title);
    expect(out.verse).toBe(next.verse);
  });

  it("notices a removed initial", () => {
    const prev = fresh();
    const next = fresh();
    delete next.title.initialCap;
    const out = reusePrintStyles(prev, next);
    expect(out.title).toBe(next.title);
    expect(out.verse).toBe(prev.verse);
  });

  it("notices added and removed Kinds", () => {
    const prev = fresh();
    const added = { ...fresh(), refrain: { fontSize: "1rem" } };
    expect(reusePrintStyles(prev, added)).not.toBe(prev);
    const removed = fresh();
    delete removed.title;
    const out = reusePrintStyles(prev, removed);
    expect(out).not.toBe(prev);
    expect(Object.keys(out)).toEqual(["verse"]);
  });

  it("passes the first map through", () => {
    const next = fresh();
    expect(reusePrintStyles(null, next)).toBe(next);
  });
});
