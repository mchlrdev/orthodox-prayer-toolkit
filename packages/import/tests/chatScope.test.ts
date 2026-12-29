/** An instruction is about what was open and shown when it was sent, whatever happens while the model thinks. */
import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  createImportDraft,
  draftBlockContent,
  draftBlockPlainText,
  readText,
  type ImportDraft,
  type ChatTurn,
  type ImportOp,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import { hostAtSend, type ChatHost, type ConfirmRequest } from "../src/builtInModel/chatHost";
import { runInstruction, type ChatContext } from "../src/builtInModel/chatInstruction";
import { editLibraryPrayers, type PrayerEditRequest } from "../src/builtInModel/chatTools";
import type { DecisionRuntime } from "../src/builtInModel/decisionRuntime";

/** Block ids repeat across Prayers: a change that went to the wrong one would land. */
const prayer = (title: string): Prayer => ({
  id: title.toLowerCase(),
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title, license: "unknown", source: "test" }],
  structure: ["Herr, erbarme dich.", "Gib uns Frieden."].map((text, i) => ({
    id: `b${i + 1}`,
    kind: "verse",
    translations: [{ lang: "de", variant: "standard", text }],
  })),
});

/** A plan for the wording the rules leave open, and `meanwhile` while the model thinks. */
function model(plan: object, meanwhile: () => void, rewrite: (paragraph: string) => string = (p) => p): DecisionRuntime {
  return {
    // "Only the open prayer or every prayer?": the open one, the first option.
    decide: async (_batch, _prompt, onItem) => onItem(0, [1, 0]),
    generate: async (request) => {
      meanwhile();
      return request.json
        ? JSON.stringify({ action: "answer", sections: [], kind: "none", speaker: "none", quote: "", ...plan })
        : rewrite(request.user.split("Paragraph:\n")[1]!);
    },
  };
}

const send = (host: ChatHost, runtime: DecisionRuntime, instruction: string, context: Partial<ChatContext> = {}, history: ChatTurn[] = []) =>
  runInstruction({ instruction, context: { view: "prayer", blocks: [], ...context }, runtime, host, history, signal: new AbortController().signal });

describe("an instruction sent in a Prayer", () => {
  function app() {
    const drafts: Record<string, Prayer> = { "a.json": prayer("A"), "b.json": prayer("B") };
    const world = { open: "a.json", asked: 0 };
    const live = {
      readPrayer: async (ref: string) => drafts[ref] ?? null,
      selectedPrayer: () => drafts[world.open] ?? null,
      selectedPath: () => world.open,
    };
    let atSend: ChatHost;
    const host: ChatHost = {
      library: () => ({ entries: Object.keys(drafts).map((path) => ({ path, id: path.replace(".json", "") })) }),
      ...live,
      importDraft: () => null,
      tool: async (_name, args) => {
        try {
          const tools = {
            ...live,
            selectedPrayer: () => atSend.selectedPrayer(),
            selectedPath: () => atSend.selectedPath!(),
            confirm: async () => (world.asked++, true),
            editPrayers: async (changes: Array<{ prayer: string; apply: (p: Prayer) => Prayer }>) => {
              let changed = 0;
              for (const { prayer: path, apply } of changes) {
                const next = apply(drafts[path]!);
                if (next !== drafts[path]) changed++;
                drafts[path] = next;
              }
              return changed;
            },
          };
          return { ok: true, result: await editLibraryPrayers(tools, (args as { edits: PrayerEditRequest[] }).edits) };
        } catch (error) {
          return { ok: false, error: (error as Error).message };
        }
      },
    };
    /** The host of the next instruction, as `useChat` takes it on send. */
    const next = () => (atSend = hostAtSend(host, () => true));
    return { drafts, world, host: next(), next };
  }
  const kinds = (p: Prayer) => p.structure.map((b) => b.kind);
  const plan = { action: "setKind", kind: "heading", sections: [1] };

  it("changes that Prayer when another is opened while the model thinks, and names it", async () => {
    const { drafts, world, host } = app();
    const answer = await send(host, model(plan, () => (world.open = "b.json")), "Mach den ersten zur Überschrift, bitte");
    expect([kinds(drafts["a.json"]!), kinds(drafts["b.json"]!)]).toEqual([["heading", "verse"], ["verse", "verse"]]);
    expect(answer).toMatchObject({ kind: "prayers", summary: "Done: Kind Heading for block 1 in “A”. Unsaved until you save." });
    expect(world.asked).toBe(0);
  });

  it("does not take a follow-up to a Block of another Prayer", async () => {
    const { drafts, world, host, next } = app();
    const first = await send(host, model({}, () => {}), "Block 2 ist Leser");
    expect(first).toMatchObject({ summary: "Done: Speaker Reader for block 2 in “A”. Unsaved until you save." });
    const history = [first.turn!];
    world.open = "b.json";
    // The model would pick a Block if it were asked.
    const guess = model({ action: "setSpeaker", speaker: "priest", sections: [2] }, () => {});
    for (const wording of ["nein, Priester", "das auch", "nochmal"]) {
      const answer = await send(next(), guess, wording, {}, history);
      expect(answer, wording).toMatchObject({ kind: "none", text: expect.stringContaining("not about this prayer") });
      expect(drafts["b.json"], wording).toEqual(prayer("B"));
    }
    // What names its Block itself works, and follow-ups of it too.
    const named = await send(next(), model({}, () => {}), "Block 1 ist Leser", {}, history);
    const corrected = await send(next(), model({}, () => {}), "nein, Priester", {}, [...history, named.turn!]);
    expect(drafts["b.json"]!.structure.map((b) => b.speaker)).toEqual(["priest", undefined]);
    expect(corrected).toMatchObject({ kind: "prayers" });
    // Back in the first one, what was said in the other is not a follow-up of its Blocks.
    world.open = "a.json";
    const back = await send(next(), guess, "nein, Chor", {}, [...history, named.turn!]);
    expect(back).toMatchObject({ kind: "none" });
    expect(drafts["a.json"]!.structure.map((b) => b.speaker)).toEqual([undefined, "reader"]);
  });

  it("says that the Prayer is gone", async () => {
    const { drafts, world, host } = app();
    const answer = await send(
      host,
      model(plan, () => {
        delete drafts["a.json"];
        world.open = "b.json";
      }),
      "Mach den ersten zur Überschrift, bitte",
    );
    expect(answer).toMatchObject({ kind: "none", text: "“A” is gone meanwhile; nothing was changed." });
    expect(kinds(drafts["b.json"]!)).toEqual(["verse", "verse"]);
  });

  it("leaves a Block that was changed meanwhile, and says so", async () => {
    const { drafts, host } = app();
    const answer = await send(
      host,
      model({ ...plan, sections: [1, 2] }, () => {
        const a = drafts["a.json"]!;
        drafts["a.json"] = {
          ...a,
          structure: [{ ...a.structure[0]!, translations: [{ lang: "de", variant: "standard", text: "Neu." }] }, a.structure[1]!],
        };
      }),
      "Mach die beiden zur Überschrift, bitte",
    );
    expect(kinds(drafts["a.json"]!)).toEqual(["verse", "heading"]);
    expect((answer as { summary: string }).summary).toContain("1 block had changed meanwhile and was left as it is.");
  });
});

describe("an instruction sent in an import", () => {
  const two = (): ImportDraft => {
    const one = createImportDraft({ sources: [readText("Gebet\n\nHerr, erbarme dich.")], variant: { lang: "de", variant: "standard" } });
    const result = applyImportOps(one, [
      { op: "addVariant", variant: { lang: "en", variant: "standard" } },
      { op: "addSource", source: readText("Prayer\n\nLord, have mercy (thrice).", { id: "s2" }), variant: "v2" },
      { op: "pairByOrder", variant: "v2" },
      { op: "setNote", block: "b2", variant: "v2", start: 17, end: 25, note: true },
    ]);
    if (!result.ok) throw new Error(result.error);
    return result.draft;
  };
  function app() {
    const world = { draft: two(), session: 1 };
    const live: ChatHost = {
      library: () => null,
      readPrayer: async () => null,
      importDraft: () => world.draft,
      selectedPrayer: () => null,
      tool: async (_name, args) => {
        const result = applyImportOps(world.draft, (args as { ops: ImportOp[] }).ops);
        if (!result.ok) return { ok: false, error: result.error };
        world.draft = result.draft;
        return { ok: true, result: null };
      },
    };
    const session = world.session;
    return { world, host: hostAtSend(live, () => world.session === session) };
  }
  const text = (d: ImportDraft, key: string) => draftBlockPlainText(d, d.blocks[1]!, key);
  const context = { view: "import" as const, language: { lang: "en", variant: "standard" } };
  const rewrite = { action: "editText", sections: [4] };

  it("works on the language shown, keeps its note, and names it", async () => {
    const { world, host } = app();
    const answer = await send(host, model(rewrite, () => {}, (p) => p.replace("mercy", "pity")), "Say pity instead, please", context);
    expect([text(world.draft, "v1"), text(world.draft, "v2")]).toEqual(["Herr, erbarme dich.", "Lord, have pity (thrice)."]);
    expect(JSON.stringify(draftBlockContent(world.draft, world.draft.blocks[1]!, "v2"))).toContain('{"t":"note","v":"(thrice)"}');
    expect(answer).toMatchObject({ kind: "import", language: "en / standard", understood: "Change the wording in block 4 (en / standard)" });
  });

  it("does not overwrite what was typed while the model wrote", async () => {
    const { world, host } = app();
    let calls = 0;
    const typing = () => {
      // The second call writes the paragraph: the user types meanwhile.
      if (++calls !== 2) return;
      const result = applyImportOps(world.draft, [{ op: "setText", block: "b2", variant: "v2", content: "Typed." }]);
      if (result.ok) world.draft = result.draft;
    };
    const answer = await send(host, model(rewrite, typing, (p) => p.replace("mercy", "pity")), "Say pity instead, please", context);
    expect(text(world.draft, "v2")).toBe("Typed.");
    expect((answer as { text: string }).text).toContain("changed meanwhile");
  });

  it("finds quoted words that only another language has, and names it", async () => {
    const { world, host } = app();
    // Nothing for the model to decide: a wrong pick would change nothing anyway.
    const answer = await send(host, model({}, () => {}), "Replace “mercy” with “pity”", { view: "import", language: { lang: "de", variant: "standard" } });
    expect([text(world.draft, "v1"), text(world.draft, "v2")]).toEqual(["Herr, erbarme dich.", "Lord, have pity (thrice)."]);
    expect(answer).toMatchObject({ kind: "import", language: "en / standard" });
  });

  it("changes nothing in the import that took its place", async () => {
    const { world, host } = app();
    const other = createImportDraft({ sources: [readText("Gebet\n\nAmen.")], variant: { lang: "de", variant: "standard" } });
    const answer = await send(
      host,
      model({ action: "setKind", kind: "heading", sections: [2] }, () => Object.assign(world, { draft: other, session: 2 })),
      "Make that one a heading, please",
      context,
    );
    expect(world.draft).toBe(other);
    expect(answer).toMatchObject({ kind: "none", text: "That import is closed; nothing was changed." });
  });
});

describe("the question before a change in other Prayers", () => {
  async function asked(open: string | null, paths: string[]): Promise<ConfirmRequest> {
    let request!: ConfirmRequest;
    const tools = {
      readPrayer: async (ref: string) => prayer(ref),
      selectedPrayer: () => (open ? prayer(open) : null),
      selectedPath: () => open,
      confirm: async (next: ConfirmRequest) => ((request = next), false),
      editPrayers: async () => 0,
    };
    const edits = paths.map((path) => ({ prayer: path, block: "b1", kind: "heading" }));
    await editLibraryPrayers(tools, edits).catch(() => undefined);
    return request;
  }

  it("counts right", async () => {
    expect(await asked("A", ["A", "B"])).toMatchObject({
      message: "Text stays unchanged. The prayers stay unsaved until you save them; Undo takes the change back.",
    });
    expect(await asked(null, ["B"])).toMatchObject({
      message: "Text stays unchanged. The prayer stays unsaved until you save it; Undo takes the change back.",
    });
  });
});
