/** A sorting answer that arrives after the user's own change holds while the words it is about stand. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyImportOps, draftBlockPlainText, draftBlockVisible, readText, type LibraryMemory } from "@orthodox-prayer-toolkit/core";
import { react } from "./reactShim";

vi.mock("react", async () => ({ ...(await import("./reactShim")).react }));
// What is found when no runtime is handed in: the stand-in, unless a test says not installed.
const model = vi.hoisted(() => ({ state: "installed" }));
vi.mock("../src/host", async (original) => ({
  ...(await original<object>()),
  getImportApi: () => ({ getModelStatus: async () => { if (model.state === "broken") throw new Error("Status unavailable"); return { state: model.state }; } }),
}));

import { availableRuntime, useFirstDraft, type FirstDraft } from "../src/builtInModel/useFirstDraft";
import { standInRuntime } from "./standInModel";
import { useImportDraft, type ImportDraftSession } from "../src/importDraft/useImportDraft";

const DE = "Gebet unser\n\nHerr, erbarme dich.\n\nEhre sei dem Vater.";

const found = async () => (model.state === "installed" ? standInRuntime() : availableRuntime());

/** A draft being sorted; `meanwhile` runs once, before the first answer about `about`. */
async function sorting(about: string, choice: string, meanwhile: (imports: ImportDraftSession) => void, language = false, typing?: string) {
  let imports!: ImportDraftSession;
  let first!: FirstDraft;
  react.mount(() => {
    imports = useImportDraft();
    first = useFirstDraft(imports, () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory, () => typing ?? null, found);
  });
  const col = { lang: "de", variant: "standard" };
  imports.start({ source: readText(DE, { id: "s1" }), origin: "test", variant: col });
  if (language) imports.addLanguage({ source: readText("Our prayer\n\nLord, have mercy.\n\nGlory be.", { id: "s2" }), origin: "test", variant: { lang: "en", variant: "standard" } });
  let done = false;
  /** The words first asked about: the stand-in says `choice` of those only. */
  let words: string | undefined;
  await first.start({
    ...(language ? { only: ["pair" as const] } : {}),
    runtime: {
      decide: async (batch, prompt, onItem) => {
        for (let i = prompt.first; i < prompt.first + prompt.count; i++) {
          const item = batch.items[i]!;
          if (item.block === about) words ??= item.text;
          if (!done && item.block === about) {
            done = true;
            meanwhile(imports);
          }
          onItem(i, batch.options.map((o) => (item.block === about && item.text === words && o.id === choice ? 1 : 0)));
        }
      },
      generate: async () => "",
    },
  });
  expect(done).toBe(true);
  const draft = imports.currentDraft()!;
  return { imports, draft, block: (id: string) => draft.blocks.find((b) => b.id === id) };
}

const DE_COL = { lang: "de", variant: "standard" };

describe("a sorting answer after the user's change", () => {
  it("does not leave out a paragraph the user has retyped", async () => {
    const { draft, block } = await sorting("b2", "exclude", (imports) => imports.edits.commit("b2", DE_COL, "Herr, erbarme dich unser."));
    expect(draftBlockVisible(draft, block("b2")!)).toBe(true);
    expect(draftBlockPlainText(draft, block("b2")!, "v1")).toBe("Herr, erbarme dich unser.");
  });

  it("does not leave out what the user has merged into it", async () => {
    const { draft, block } = await sorting("b2", "exclude", (imports) =>
      imports.edits.join("b2", DE_COL, "forward", "Herr, erbarme dich."),
    );
    expect(draftBlockVisible(draft, block("b2")!)).toBe(true);
  });

  it("still counts where Undo gave the words back", async () => {
    const { draft, block } = await sorting("b3", "exclude", (imports) => {
      imports.edits.commit("b3", DE_COL, "Ehre.");
      imports.undo();
    });
    expect(draftBlockVisible(draft, block("b3")!)).toBe(false);
  });

  it("does not part a pair the user made again", async () => {
    const { block } = await sorting(
      "b2",
      "different",
      (imports) => {
        imports.apply([{ op: "unpairVariant", block: "b2", variant: "v2" }]);
        const lone = imports.currentDraft()!.blocks.find((b) => !b.content.v1)!.id;
        imports.apply([{ op: "pairVariant", block: "b2", variant: "v2", from: lone }]);
      },
      true,
    );
    expect(Object.keys(block("b2")!.content)).toEqual(["v1", "v2"]);
  });

  it("leaves the paragraph alone whose words are being typed", async () => {
    const { draft, block } = await sorting("b2", "exclude", () => {}, false, "b2");
    expect(draftBlockVisible(draft, block("b2")!)).toBe(true);
  });

  it("still counts where the user changed something else", async () => {
    const { draft, block } = await sorting("b2", "exclude", (imports) => imports.edits.commit("b3", DE_COL, "Ehre sei dem Sohne."));
    expect(draftBlockVisible(draft, block("b2")!)).toBe(false);
  });
});

describe("opening Save while the sorting runs", () => {
  it("ends the asking, and it goes on when Save is closed", async () => {
    let imports!: ImportDraftSession;
    let first!: FirstDraft;
    react.mount(() => {
      imports = useImportDraft();
      first = useFirstDraft(imports, () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory, undefined, found);
    });
    imports.start({ source: readText(DE, { id: "s1" }), origin: "test", variant: DE_COL });
    let asked = 0;
    const runtime = {
      decide: async (batch: { options: Array<{ id: string }> }, prompt: { first: number; count: number }, onItem: (i: number, p: number[]) => void) => {
        asked++;
        first.pause();
        for (let i = prompt.first; i < prompt.first + prompt.count; i++) onItem(i, batch.options.map((o) => (o.id === "exclude" ? 1 : 0)));
      },
      generate: async () => "",
    };
    await first.start({ runtime });
    await Promise.resolve();
    expect([asked, first.progress]).toEqual([1, null]);
    expect(imports.currentDraft()!.blocks.every((b) => draftBlockVisible(imports.currentDraft()!, b))).toBe(true);
    first.unpause();
    // It goes on (with the app's runtime, here the stand-in).
    await vi.waitFor(() => expect(imports.currentDraft()!.blocks.some((b) => b.origin.kind.by === "model")).toBe(true));
  });
});

describe("without the model", () => {
  beforeEach(() => void (model.state = "missing"));
  afterEach(() => void (model.state = "installed"));
  const open = () => {
    let imports!: ImportDraftSession;
    let first!: FirstDraft;
    react.mount(() => {
      imports = useImportDraft();
      first = useFirstDraft(imports, () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory, undefined, found);
    });
    imports.start({ source: readText(DE, { id: "s1" }), origin: "test", variant: DE_COL });
    return () => first;
  };

  it("shows a model status failure", async () => {
    model.state = "broken";
    const first = open();
    await first().startIfAvailable();
    await Promise.resolve();
    expect(first().error).toBe("Status unavailable");
  });
  it("does not say a sorting stopped that never began", async () => {
    const first = open();
    await first().startIfAvailable();
    first().pause();
    first().unpause();
    await Promise.resolve();
    expect([first().progress, first().error, first().unchecked]).toEqual([null, null, false]);
  });

  it("says in the pane's words what is missing", async () => {
    const first = open();
    await expect(first().start()).rejects.toThrow("Download the Built-in model to sort.");
  });
});

describe("a second start while the sorting runs", () => {
  async function running(meanwhile: (imports: ImportDraftSession, first: FirstDraft) => void) {
    let imports!: ImportDraftSession;
    let first!: FirstDraft;
    react.mount(() => {
      imports = useImportDraft();
      first = useFirstDraft(imports, () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory, undefined, found);
    });
    imports.start({ source: readText(DE, { id: "s1" }), origin: "test", variant: DE_COL });
    const asked: string[] = [];
    let done = false;
    const runtime = {
      decide: async (batch: { kind: string; options: Array<{ id: string }>; items: Array<{ block: string }> }, prompt: { first: number; count: number }, onItem: (i: number, p: number[]) => void) => {
        for (let i = prompt.first; i < prompt.first + prompt.count; i++) {
          asked.push(`${batch.kind} ${batch.items[i]!.block}`);
          if (!done) {
            done = true;
            meanwhile(imports, first);
          }
          onItem(i, batch.options.map((o) => (o.id === "exclude" ? 1 : 0)));
        }
      },
      generate: async () => "",
    };
    await first.start({ runtime });
    await new Promise((r) => setTimeout(r, 0));
    return { imports, first, asked, runtime };
  }

  it("leaves a draft begun meanwhile alone", async () => {
    const { imports } = await running((imports) => {
      imports.start({ source: readText("Ein anderes\n\nGebet heute.\n\nAmen.", { id: "s9" }), origin: "test", variant: DE_COL });
    });
    const draft = imports.currentDraft()!;
    expect(draft.blocks.every((b) => draftBlockVisible(draft, b))).toBe(true);
  });

  it("asks the first questions too when pairs are asked for meanwhile", async () => {
    let again: Promise<void> | undefined;
    const run = await running((imports, first) => {
      imports.addLanguage({ source: readText("Our prayer\n\nLord, have mercy.\n\nGlory be.", { id: "s2" }), origin: "test", variant: { lang: "en", variant: "standard" } });
      again = first.start({ only: ["pair"], runtime: { decide: async (b, p, onItem) => { for (let i = p.first; i < p.first + p.count; i++) { run_asked.push(`${b.kind} ${b.items[i]!.block}`); onItem(i, b.options.map(() => 0)); } }, generate: async () => "" } });
    });
    await again;
    expect(run_asked.filter((q) => q.startsWith("role"))).not.toEqual([]);
    expect(run_asked.filter((q) => q.startsWith("pair"))).not.toEqual([]);
    void run;
  });
  const run_asked: string[] = [];
});

describe("sorting controls", () => {
  it.each(["idle", "asking", "paused", "stopped", "failed"])("from %s", async (state) => {
    const results: Record<string, string> = {};
    for (const action of ["start", "stop", "pause", "unpause", "resume", "fail", "dismiss", "pairs", "close"]) {
      let imports!: ImportDraftSession;
      let first!: FirstDraft;
      react.mount(() => {
        imports = useImportDraft();
        first = useFirstDraft(imports, () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory, undefined, found);
      });
      imports.start({ source: readText(DE, { id: "s1" }), origin: "test", variant: DE_COL });
      let fail = () => {};
      const start = () => void first.start({ runtime: {
        decide: () => new Promise<void>((_, reject) => { fail = () => reject(new Error("failed")); }),
        generate: async () => "",
      } }).catch(() => undefined);
      const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
      if (state !== "idle") start();
      if (state === "paused") first.pause();
      if (state === "stopped") first.stop();
      if (state === "failed") fail();
      await settle();
      const actions: Record<string, () => void> = {
        start, stop: first.stop, pause: first.pause, unpause: first.unpause, resume: first.resume,
        fail, dismiss: first.dismissError, pairs: () => void first.startIfAvailable({ only: ["pair"] }), close: imports.discard,
      };
      actions[action]!();
      await settle();
      results[action] = first.error ?? (first.progress ? "asking" : first.stopped ? "stopped" : first.unsorted ? "waiting" : "idle");
      first.stop();
      await settle();
    }
    expect(results).toMatchSnapshot();
  });
});

describe("the current step", () => {
  function session() {
    let drafts!: ImportDraftSession;
    react.mount(() => { drafts = useImportDraft(); });
    drafts.start({ source: readText(DE, { id: "s1" }), origin: "test", variant: DE_COL });
    const answer = () => drafts.amend((d) => {
      const result = applyImportOps(d, [{ op: "setKind", target: { block: "b2" }, kind: "heading" }], { by: "model" });
      if (!result.ok) throw new Error(result.error);
      return result.draft;
    });
    return { drafts, answer };
  }

  it("corrects an instruction over a late answer, then undoes and redoes only the correction", () => {
    const { drafts, answer } = session();
    const before = drafts.currentDraft()!;
    const say = (speaker: string) => drafts.apply([{ op: "setSpeaker", block: "b1", speaker }], { origin: { by: "model" } });
    say("priest");
    const step = { before, after: drafts.currentDraft()! };
    answer();
    expect(drafts.currentStep(step)?.before.blocks[1]?.kind).toBe("heading");
    expect(drafts.takeBack(step)).toBe(true);
    say("choir");
    expect(drafts.undo()).toBe(true);
    expect(drafts.currentDraft()!.blocks[0]?.speaker).toBeUndefined();
    expect(drafts.redo()).toBe(true);
    expect(drafts.currentDraft()!.blocks[0]?.speaker).toBe("choir");
    expect(drafts.currentDraft()!.blocks[1]?.kind).toBe("heading");
  });

  it("does not mutate or reuse the ids of a split across Undo, a late answer and Redo", () => {
    const { drafts, answer } = session();
    const original = drafts.currentDraft()!;
    const next = original.nextBlock;
    const split = (at: number) => drafts.apply([{ op: "split", block: "b1", variant: "v1", at }]);
    expect(split(3)).toBe(true);
    expect(drafts.undo()).toBe(true);
    expect(original.nextBlock).toBe(next);
    answer();
    expect(drafts.redo()).toBe(true);
    expect(split(1)).toBe(true);
    const ids = drafts.currentDraft()!.blocks.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(`b${next + 1}`);
  });
});
