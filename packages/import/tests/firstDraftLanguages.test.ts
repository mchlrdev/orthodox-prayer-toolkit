/** Which pairs the sorting asks about as languages are added, with a stand-in model. */
import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  createImportDraft,
  draftDoubtfulPairs,
  readText,
  type ImportDraft,
  type ImportOp,
} from "@orthodox-prayer-toolkit/core";
import { runFirstDraft } from "../src/builtInModel/firstDraft";
import { addLanguageOps } from "../src/importDraft/editorOps";

const step = (draft: ImportDraft, ops: ImportOp[]) => {
  const result = applyImportOps(draft, ops);
  if (!result.ok) throw new Error(result.error);
  return result.draft;
};

/** A language added from its own text, as the dialog does it. */
const add = (draft: ImportDraft, lang: string, text: string, id: string) =>
  step(draft, addLanguageOps(draft, readText(text, { id }), { lang, variant: "standard", origin: "test" }));

/** Runs the sorting after adding a language: every pair it asks about, and the model says "not the same". */
async function sort(draft: ImportDraft) {
  let live = draft;
  const asked: string[] = [];
  await runFirstDraft({
    draft,
    only: ["pair"],
    current: () => live,
    amend: (change) => void (live = change(live)),
    signal: new AbortController().signal,
    runtime: {
      decide: async (batch, prompt, onItem) => {
        for (let i = prompt.first; i < prompt.first + prompt.count; i++) {
          asked.push(`${batch.pairWith} ${batch.items[i]!.block}`);
          onItem(i, batch.options.map((o) => (o.id === "different" ? 1 : 0)));
        }
      },
      generate: async () => "",
    },
  });
  return { asked, draft: live };
}

describe("pairs across three languages", () => {
  const two = add(
    createImportDraft({ sources: [readText("Gebet.\n\nHerr, erbarme dich.", { id: "s1" })], variant: { lang: "de", variant: "standard" } }),
    "en",
    "Prayer.\n\nLord, have mercy.",
    "s2",
  );

  it("asks only about the language just added, and keeps the pairs the user made", async () => {
    // The user parts the second pair and pairs it again by hand.
    const parted = step(two, [{ op: "unpairVariant", block: "b2", variant: "v2" }]);
    const lone = parted.blocks.find((b) => !b.content.v1)!.id;
    const own = step(parted, [{ op: "pairVariant", block: "b2", variant: "v2", from: lone }]);
    const three = add(own, "fr", "Prière.\n\nSeigneur, aie pitié.", "s3");

    const sorted = await sort(three);
    expect(sorted.asked).toEqual(["v3 b1", "v3 b2"]);
    // "Not the same" parts nothing: the first such pair is to check.
    for (const id of ["b1", "b2"]) {
      expect(Object.keys(sorted.draft.blocks.find((b) => b.id === id)!.content)).toEqual(["v1", "v2", "v3"]);
    }
    expect(draftDoubtfulPairs(sorted.draft)).toEqual([{ block: "b1", variant: "v3" }]);
  });

  it("asks about the second language when that one was added", async () => {
    expect((await sort(two)).asked).toEqual(["v2 b1", "v2 b2"]);
  });
});
