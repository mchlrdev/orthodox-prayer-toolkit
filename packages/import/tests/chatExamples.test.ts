/** Every example sentence the chat shows does what it says, through the real parser. */
import { describe, expect, it } from "vitest";
import { createImportDraft, readText, ruleChatPlan, type ImportDraft, type Prayer } from "@orthodox-prayer-toolkit/core";
import type { ChatHost } from "../src/builtInModel/chatHost";
import { CHAT_EXAMPLES, exampleSentences } from "../src/builtInModel/chatExamples";
import { runInstruction } from "../src/builtInModel/chatInstruction";
import type { PrayerEditRequest } from "../src/builtInModel/chatTools";
import type { DecisionRuntime } from "../src/builtInModel/decisionRuntime";

/** The wording settles what to do: the model is not asked. */
const noModel: DecisionRuntime = {
  decide: async () => {
    throw new Error("asked the model");
  },
  generate: async () => {
    throw new Error("asked the model");
  },
};

const prayer: Prayer = {
  id: "p",
  type: "prayer",
  variants: [{ lang: "en", variant: "standard", title: "p", license: "unknown", source: "test" }],
  structure: [
    { id: "b1", kind: "verse", translations: [{ lang: "en", variant: "standard", text: "Lord, have mercy." }] },
    { id: "b2", kind: "doxology", translations: [{ lang: "en", variant: "standard", text: "Glory to the Father." }] },
    { id: "b3", kind: "verse", translations: [{ lang: "en", variant: "standard", text: "Amen." }] },
  ],
};

/** An import of twelve paragraphs, numbered as the examples number them. */
const TEXT = Array.from({ length: 12 }, (_, i) => `Herr, erbarme dich, ${i + 1}.`).join("\n\n");
const importDraft = (): ImportDraft => createImportDraft({ sources: [readText(TEXT)], variant: { lang: "de", variant: "standard" } });
/** The source segment the block shown as `n` holds. */
const segment = (n: number): string => importDraft().sources[0]!.segments[n - 1]!.id;

async function run(instruction: string, view: "prayer" | "library" | "import", runtime: DecisionRuntime = noModel) {
  const edits: unknown[] = [];
  const host: ChatHost = {
    library: () => ({ entries: [{ id: "p", path: "p.json" }] }),
    readPrayer: async () => prayer,
    importDraft: () => (view === "import" ? importDraft() : null),
    selectedPrayer: () => (view === "prayer" ? prayer : null),
    tool: async (_name, args) => {
      edits.push(args);
      const blocks = (args as { edits?: PrayerEditRequest[] }).edits?.length ?? 0;
      return { ok: true, result: { changed: 1, blocks } };
    },
  };
  const answer = await runInstruction({
    instruction,
    context: { view, blocks: [] },
    runtime,
    host,
    signal: new AbortController().signal,
  });
  return { answer, edits };
}

describe("the chat's example sentences", () => {
  it("are all shown from one place, each in quotes", () => {
    for (const view of ["import", "prayer", "library"] as const) {
      expect(exampleSentences(view).length, view).toBeGreaterThan(0);
      expect(CHAT_EXAMPLES[view]).toMatch(/^For example: “.+”\.$/);
    }
  });

  it("import: leaving two sections out, and one made a note", async () => {
    const [leaveOut, note] = exampleSentences("import");
    const first = await run(leaveOut!, "import");
    expect(first.edits).toEqual([{ ops: [{ op: "setExcluded", segments: [segment(2), segment(10)], excluded: true }] }]);
    const second = await run(note!, "import");
    expect(JSON.stringify(second.edits)).toContain('"kind":"annotation"');
    expect(JSON.stringify(second.edits)).toContain(importDraft().blocks[4]!.id);
  });

  it("prayer: the doxology gets the speaker Priest, the model only says which block it is", async () => {
    const [sentence] = exampleSentences("prayer");
    // The rules read the action and the speaker; which block "the doxology" is, the model says.
    expect(ruleChatPlan(sentence!, "prayer")).toMatchObject({ action: "setSpeaker", speaker: "priest" });
    const model: DecisionRuntime = {
      // "This prayer or every prayer?": the first choice, this one.
      decide: async (batch, _prompt, onItem) => {
        expect(batch.options[0]!.id).toBe("this");
        onItem(0, [1, 0]);
      },
      generate: async () => JSON.stringify({ action: "setSpeaker", sections: [2], kind: "none", speaker: "priest", quote: "" }),
    };
    const { edits, answer } = await run(sentence!, "prayer", model);
    expect(answer.kind).toBe("prayers");
    expect(edits).toEqual([{ edits: [{ prayer: "p", block: "b2", speaker: "priest", was: prayer.structure[1] }] }]);
  });

  it("library: the people say Amen in every prayer", async () => {
    const [sentence] = exampleSentences("library");
    const { edits, answer } = await run(sentence!, "library");
    expect(answer.kind).toBe("prayers");
    expect(edits).toEqual([{ edits: [{ prayer: "p.json", block: "b3", speaker: "people", was: prayer.structure[2] }] }]);
  });
});
