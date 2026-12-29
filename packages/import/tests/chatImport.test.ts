/** A change in the Import draft says what it left as it was. */
import { describe, expect, it } from "vitest";
import { createImportDraft, readText } from "@orthodox-prayer-toolkit/core";
import type { ChatHost } from "../src/builtInModel/chatHost";
import { runInstruction } from "../src/builtInModel/chatInstruction";
import type { DecisionRuntime } from "../src/builtInModel/decisionRuntime";

const TEXT = Array.from({ length: 14 }, (_, i) => `Herr, erbarme dich, ${i + 1}.`).join("\n\n");

describe("a change of wording over many blocks", () => {
  it("names the blocks the model was not asked about", async () => {
    let draft = createImportDraft({ sources: [readText(TEXT)], variant: { lang: "de", variant: "standard" } });
    const model: DecisionRuntime = {
      decide: async () => {
        throw new Error("asked for a decision");
      },
      // The plan first, then one changed paragraph for each block.
      generate: async (request) =>
        request.json
          ? JSON.stringify({ action: "editText", sections: Array.from({ length: 14 }, (_, i) => i + 1), kind: "none", speaker: "none", quote: "" })
          : `${request.user.split("Paragraph:\n")[1]} Amen.`,
    };
    const host: ChatHost = {
      library: () => null,
      readPrayer: async () => null,
      importDraft: () => draft,
      selectedPrayer: () => null,
      tool: async (_name, args) => {
        const { applyImportOps } = await import("@orthodox-prayer-toolkit/core");
        const result = applyImportOps(draft, (args as { ops: Parameters<typeof applyImportOps>[1] }).ops);
        if (!result.ok) return { ok: false, error: result.error };
        draft = result.draft;
        return { ok: true, result: null };
      },
    };
    const answer = await runInstruction({
      instruction: "Schreibe am Ende von jedem Abschnitt noch ein Wort dazu",
      context: { view: "import", blocks: [] },
      runtime: model,
      host,
      signal: new AbortController().signal,
    });
    expect(answer.kind).toBe("import");
    const skipped = (answer as { skipped: Array<{ n: number; reason: string }> }).skipped;
    expect(skipped.map((s) => s.n)).toEqual([13, 14]);
    expect(skipped[0]!.reason).toBe("is past the 12 blocks changed at once; ask again for it");
  });
});

describe("reading blocks back", () => {
  it("says how many it left out", async () => {
    const draft = createImportDraft({ sources: [readText(TEXT)], variant: { lang: "de", variant: "standard" } });
    const none = async () => {
      throw new Error("asked the model");
    };
    const answer = await runInstruction({
      instruction: "Was steht in Block 1, 2, 3, 4 und 5?",
      context: { view: "import", blocks: [] },
      runtime: { decide: none, generate: none },
      host: { library: () => null, readPrayer: async () => null, importDraft: () => draft, selectedPrayer: () => null, tool: none },
      signal: new AbortController().signal,
    });
    expect((answer as { text: string }).text.split("\n")).toEqual([
      "1. Herr, erbarme dich, 1.",
      "2. Herr, erbarme dich, 2.",
      "3. Herr, erbarme dich, 3.",
      "And 2 more.",
    ]);
  });
});

describe("something named that is not there", () => {
  it.each([
    ["Leave out 99", "There is no block 99. Nothing changed."],
    ["Leave out block 2 and 99", "There is no block 99. Nothing changed."],
    ["Lass „Gloria“ weg", "„Gloria“ is not in the text. Nothing changed."],
    ["Mach „Gloria“ zur Überschrift", "„Gloria“ is not in the text. Nothing changed."],
    // A speaker's or Kind's name is looked for too, when it says what to change.
    ["Leave out „Priest“", "„Priest“ is not in the text. Nothing changed."],
    ["Lass „Chor“ weg", "„Chor“ is not in the text. Nothing changed."],
    ["Leave out „heading“", "„heading“ is not in the text. Nothing changed."],
    ["Mach „Überschrift“ zur Anmerkung", "„Überschrift“ is not in the text. Nothing changed."],
  ])("ends at “%s”, the focused block as it was", async (instruction, text) => {
    const draft = createImportDraft({ sources: [readText(TEXT)], variant: { lang: "de", variant: "standard" } });
    const none = async () => {
      throw new Error("asked the model");
    };
    const answer = await runInstruction({
      instruction,
      context: { view: "import", blocks: ["b2"] },
      runtime: { decide: none, generate: none },
      host: { library: () => null, readPrayer: async () => null, importDraft: () => draft, selectedPrayer: () => null, tool: none },
      signal: new AbortController().signal,
    });
    expect(answer).toMatchObject({ kind: "none", text });
  });
});

describe("quoted words with a pointing word among them", () => {
  it("name their Block: \u201ehier\u201c inside quotes points at nothing", async () => {
    const draft = createImportDraft({ sources: [readText("Amen.\n\nHier hält man kurz inne.")], variant: { lang: "de", variant: "standard" } });
    const none = async () => {
      throw new Error("asked the model");
    };
    let ops: unknown;
    await runInstruction({
      instruction: "Lass „Hier hält man“ weg.",
      context: { view: "import", blocks: [] },
      runtime: { decide: none, generate: none },
      host: {
        library: () => null,
        readPrayer: async () => null,
        importDraft: () => draft,
        selectedPrayer: () => null,
        tool: async (_name, args) => {
          ops = (args as { ops: unknown }).ops;
          return { ok: false, error: "seen" };
        },
      },
      signal: new AbortController().signal,
    });
    expect(JSON.stringify(ops ?? null)).toContain(draft.blocks[1]!.id);
  });
});

describe("a quoted value being given", () => {
  it.each([
    ["Block 2 ist „Priester“", { speaker: "priest" }],
    // The words in quotes are the model's to read; it names the Kind.
    ["Mach Block 2 zur „Überschrift“", { kind: "heading" }],
  ])("is not looked for: “%s”", async (instruction, expected) => {
    let draft = createImportDraft({ sources: [readText(TEXT)], variant: { lang: "de", variant: "standard" } });
    const none = async () => {
      throw new Error("asked the model");
    };
    const host: ChatHost = {
      library: () => null,
      readPrayer: async () => null,
      importDraft: () => draft,
      selectedPrayer: () => null,
      tool: async (_name, args) => {
        const { applyImportOps } = await import("@orthodox-prayer-toolkit/core");
        const result = applyImportOps(draft, (args as { ops: Parameters<typeof applyImportOps>[1] }).ops);
        if (result.ok) draft = result.draft;
        return result.ok ? { ok: true, result: null } : { ok: false, error: result.error };
      },
    };
    const generate = async () => JSON.stringify({ action: "setKind", kind: "heading", speaker: "none", sections: [2], quote: "" });
    await runInstruction({ instruction, context: { view: "import", blocks: [] }, runtime: { decide: none, generate }, host, signal: new AbortController().signal });
    expect(draft.blocks[1]).toMatchObject(expected);
  });
});

describe("the text changes while the model picks the Blocks", () => {
  it("leaves the one written anew, and says so", async () => {
    let draft = createImportDraft({ sources: [readText("Eins zwei.\n\nDrei vier.\n\nFünf.")], variant: { lang: "de", variant: "standard" } });
    const step = async (ops: unknown) => {
      const { applyImportOps } = await import("@orthodox-prayer-toolkit/core");
      const result = applyImportOps(draft, ops as Parameters<typeof applyImportOps>[1]);
      if (!result.ok) throw new Error(result.error);
      draft = result.draft;
    };
    const answer = await runInstruction({
      instruction: "Mach die Überschrift groß",
      context: { view: "import", blocks: [] },
      runtime: {
        // The model picks the second Block; meanwhile the user joins the third to it.
        decide: async (batch, prompt, onItem) => {
          if (prompt.count > 1 || batch.items.length > 1) await step([{ op: "merge", block: "b2" }]);
          for (let i = prompt.first; i < prompt.first + prompt.count; i++) onItem(i, batch.options.map((_, k) => (k === 0 ? 0.9 : 0.1)));
        },
        generate: async () => {
          await step([{ op: "merge", block: "b2" }]);
          return JSON.stringify({ action: "setKind", sections: [2], kind: "heading", speaker: "none", quote: "" });
        },
      },
      host: {
        library: () => null,
        readPrayer: async () => null,
        importDraft: () => draft,
        selectedPrayer: () => null,
        tool: async (_name, args) => {
          await step((args as { ops: unknown }).ops);
          return { ok: true, result: null };
        },
      },
      signal: new AbortController().signal,
    });
    expect(draft.blocks.map((b) => b.kind)).toEqual(["verse", "verse"]);
    expect((answer as { text?: string }).text ?? "").toContain("changed meanwhile");
  });
});

it("names the translation when the model supplies the quote", async () => {
  const { applyImportOps } = await import("@orthodox-prayer-toolkit/core");
  const { addLanguageOps } = await import("../src/importDraft/editorOps");
  let draft = createImportDraft({ sources: [readText("Ehre.\n\nHerr.", { id: "s1" })], variant: { lang: "de", variant: "standard" } });
  const apply = (ops: Parameters<typeof applyImportOps>[1]) => {
    const result = applyImportOps(draft, ops);
    if (!result.ok) throw new Error(result.error);
    draft = result.draft;
  };
  apply(addLanguageOps(draft, readText("Glory.\n\nLord", { id: "s2" }), { lang: "en", variant: "standard", origin: "test" }));
  const outcome = await runInstruction({
    instruction: "Make a change here please", context: { view: "import", blocks: [] },
    runtime: {
      decide: async (_, __, answer) => answer(0, [1, 0]),
      generate: async () => JSON.stringify({ action: "setKind", kind: "heading", sections: [2], quote: "Lord", speaker: "none" }),
    },
    host: {
      library: () => null, readPrayer: async () => null, importDraft: () => draft, selectedPrayer: () => null,
      tool: async (_, args) => {
        apply((args as { ops: Parameters<typeof applyImportOps>[1] }).ops);
        return { ok: true, result: null };
      },
    },
    signal: new AbortController().signal,
  });
  expect(outcome).toMatchObject({ kind: "import", understood: expect.stringContaining("found in en / standard") });
});

describe("free text from the model", () => {
  const ask = async (instruction: string) => {
    const draft = createImportDraft({ sources: [readText(TEXT)], variant: { lang: "de", variant: "standard" } });
    let written = 0;
    const answer = await runInstruction({
      instruction,
      context: { view: "import", blocks: [] },
      runtime: {
        // Whatever is asked, the model takes it for something to talk about.
        decide: async (batch) => batch.items.map(() => batch.options.map((o) => (o.id === "answer" ? 1 : 0))),
        generate: async (request) => {
          if (request.json) return JSON.stringify({ action: "answer", kind: "none", speaker: "none", quote: "", sections: [] });
          written += 1;
          return "Done, I have changed it.";
        },
      },
      host: { library: () => null, readPrayer: async () => null, importDraft: () => draft, selectedPrayer: () => null, tool: async () => ({ ok: false, error: "no" }) },
      signal: new AbortController().signal,
    });
    return { answer, written };
  };

  it("is shown where a question was asked", async () => {
    const { answer } = await ask("Wie viele Absätze sind das?");
    expect(answer).toMatchObject({ kind: "answer", text: "Done, I have changed it." });
  });

  it("is not where a change was asked for: the app says that nothing changed", async () => {
    const { answer, written } = await ask("Mach das schöner.");
    expect(answer).toMatchObject({ kind: "none", text: "Nothing changed. Say it another way, or change it in the text." });
    expect(written).toBe(0);
  });
});
