import { beforeEach, expect, it, vi } from "vitest";
import { readText, type LibraryMemory } from "@orthodox-prayer-toolkit/core";
import { react } from "./reactShim";
import { useImportDraft, type ImportDraftSession } from "../src/importDraft/useImportDraft";
import { useFirstDraft, type FirstDraft } from "../src/builtInModel/useFirstDraft";
import type { DecisionRuntime } from "../src/builtInModel/decisionRuntime";

vi.mock("react", async () => ({ ...(await import("./reactShim")).react }));
vi.mock("@orthodox-prayer-toolkit/editor/host", () => ({ isBrowserDev: () => false }));
const status = vi.hoisted(() => vi.fn(async () => ({ state: "installed" })));
vi.mock("../src/host", () => ({ getImportApi: () => ({ getModelStatus: status }) }));
vi.mock("../src/builtInModel/decisionRuntime", () => ({ builtInModelRuntime: () => runtime }));

const de = { lang: "de", variant: "standard" };
const text = "Herr, erbarme dich.";
let imports: ImportDraftSession;
let first: FirstDraft;
let typing: string | null;
let runtime: DecisionRuntime;
const add = () => imports.addLanguage({ source: readText("Lord, have mercy.", { id: "s2" }), origin: "", variant: { ...de, lang: "en" } });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

beforeEach(() => {
  typing = null;
  status.mockClear();
  runtime = { decide: vi.fn(() => new Promise<void>(() => {})), generate: async () => "" };
  react.mount(() => {
    imports = useImportDraft();
    first = useFirstDraft(imports, () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory, () => typing);
  });
  imports.start({ source: readText(text, { id: "s1" }), origin: "", variant: de });
});

it.each(["add", "order"])("shows Stop when %s restarts Kind questions after a failure", async (action) => {
  if (action === "order") add();
  runtime.decide = vi.fn().mockRejectedValueOnce(new Error("failed")).mockImplementation(() => new Promise(() => {}));
  await first.startIfAvailable();
  await settle();
  expect(first.error).toBe("failed");
  if (action === "add") {
    add();
    await first.startIfAvailable({ only: ["pair"] });
  } else first.pairInOrder({ op: "pairInOrder", block: "b1", variant: "v2", from: "b1" });
  await settle();
  expect(runtime.decide).toHaveBeenCalledTimes(2);
  expect(first.progress).not.toBeNull();
  first.stop();
  await settle();
  expect(first.stopped).toBe(true);
});

it("keeps the first status request through an edit and shows Stop for the new words", async () => {
  let release!: () => void;
  status.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ state: "installed" }); }));
  const ready = first.startIfAvailable();
  imports.edits.commit("b1", de, "Neue Worte.");
  await settle();
  release();
  await ready;
  await settle();
  expect(status).toHaveBeenCalledTimes(1);
  expect(runtime.decide).toHaveBeenCalledWith(expect.objectContaining({ kind: "role", items: [expect.objectContaining({ text: "Neue Worte." })] }), expect.anything(), expect.anything(), expect.anything());
  expect(first.progress).not.toBeNull();
  first.stop();
});

it("asks again after the last Block's typing ends with the original words", async () => {
  typing = "b1";
  runtime.decide = vi.fn<DecisionRuntime["decide"]>(async (batch, _, reply) => {
    reply(0, batch.options.map((o) => Number(o.id === "heading")));
  });
  await first.startIfAvailable();
  await settle();
  expect(runtime.decide).toHaveBeenCalledTimes(1);
  expect(first.unsorted).toBe(true);
  typing = null;
  imports.edits.commit("b1", de, text);
  await settle();
  expect(runtime.decide).toHaveBeenCalledTimes(2);
  expect(first.unsorted).toBe(false);
  expect(imports.currentDraft()!.blocks[0]!.kind).toBe("heading");
  expect(imports.canUndo).toBe(false);
});
