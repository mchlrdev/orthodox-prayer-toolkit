// @vitest-environment jsdom
/** "Replace" goes on to the next hit: never again into what was just put in. */
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { useFindReplace } from "../src/findReplace/useFindReplace";
import { samplePrayer } from "./helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const column = { lang: "de", variant: "standard" };
const block = (id: string, text: string) => ({ id, kind: "verse", translations: [{ ...column, text }] });
let done: (() => void) | undefined;
afterEach(() => done?.());

async function finder(query: string, replaceWith: string, ...texts: string[]) {
  vi.useFakeTimers();
  const start: Prayer = { ...samplePrayer(), structure: texts.map((t, i) => block(`b${i + 1}`, t)) };
  let find!: ReturnType<typeof useFindReplace>;
  let prayer!: Prayer;
  let switchPrayer!: (path: string) => void;
  function Probe() {
    const [current, set] = useState(start);
    const [path, setPath] = useState("a.json");
    switchPrayer = setPath;
    prayer = current;
    find = useFindReplace({ prayer: current, prayerPath: path, visibleVariants: [column], onChange: set, scrollRootRef: { current: null } });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  done = () => {
    void act(() => root.unmount());
    vi.useRealTimers();
  };
  await act(async () => root.render(createElement(Probe)));
  await act(async () => find.patch({ open: true, query, replaceWith }));
  await act(async () => void vi.advanceTimersByTime(200));
  return {
    get find() { return find; },
    switchPrayer: () => act(async () => switchPrayer("b.json")),
    replace: () => act(async () => find.replaceCurrent()),
    // A verse keeps lines.
    texts: () => prayer.structure.map((b) => String(b.translations[0]!.lines ?? b.translations[0]!.text)),
    at: () => find.currentMatch && [find.currentMatch.blockId, find.currentMatch.start],
  };
}

describe("Replace", () => {
  it("does not replace inside what it just put in", async () => {
    const f = await finder("Herr", "Herrn", "Herr, Herr.");
    await f.replace();
    expect(f.at()).toEqual(["b1", 7]);
    await f.replace();
    expect(f.texts()).toEqual(["Herrn, Herrn."]);
  });

  it("moves on where only the case changes, and round to the first at the end", async () => {
    const f = await finder("gott", "Gott", "gott", "und gott");
    await f.replace();
    expect(f.at()).toEqual(["b2", 4]);
    await f.replace();
    expect(f.texts()).toEqual(["Gott", "und Gott"]);
    expect(f.at()).toEqual(["b1", 0]);
  });
});

it("cannot replace while the query is settling", async () => {
  const f = await finder("old", "new", "old word");
  await act(async () => f.find.patch({ query: "word" }));
  await f.replace();
  await act(async () => f.find.requestReplaceAll());
  expect(f.texts()).toEqual(["old word"]);
  expect(f.find.replaceAllOpen).toBe(false);
  await act(async () => void vi.advanceTimersByTime(150));
  await f.replace();
  expect(f.texts()).toEqual(["old new"]);
});

it.each(["query", "text", "Prayer"])("drops confirmation on changed %s", async change => {
  const f = await finder("old", "new", "old old word");
  await act(async () => f.find.requestReplaceAll());
  expect(f.find.replaceAllOpen).toBe(true);
  if (change === "Prayer") await f.switchPrayer();
  else if (change === "text") await f.replace();
  else await act(async () => f.find.patch({ query: "word" }));
  await act(async () => void vi.advanceTimersByTime(200));
  expect(f.find.replaceAllOpen).toBe(false);
  const before = f.texts();
  await act(async () => f.find.confirmReplaceAll());
  expect(f.texts()).toEqual(before);
  expect(f.find.replaceAllOpen).toBe(false);
});
