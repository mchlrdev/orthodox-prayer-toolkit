import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  chatImportOps,
  createImportDraft,
  draftBlockContent,
  editTextOps,
  resolveTargets,
  findWords,
  holdsWords,
  draftBlockPlainText,
  draftChanges,
  firstDraftBatches,
  inlineNoteRanges,
  readChatPlan,
  readerRuleOps,
  readText,
  ruleChatPlan,
  type ChatTurn,
  type ImportDraft,
} from "../src/index.js";

const TEXT = "Psalm 50\n\nLeser: Erbarme Dich meiner, o Gott.\n\nPriester: Friede allen.\n\nHerr, erbarme Dich (dreimal). Amen.";

function draft(text = TEXT, lang = "de"): ImportDraft {
  return createImportDraft({ sources: [readText(text)], variant: { lang, variant: "standard" } });
}

function apply(d: ImportDraft, ops: Parameters<typeof applyImportOps>[1], by: "model" | "reader" = "model"): ImportDraft {
  const r = applyImportOps(d, ops, { by });
  if (!r.ok) throw new Error(r.error);
  return r.draft;
}
const plain = (d: ImportDraft, i: number) => draftBlockPlainText(d, d.blocks[i]!, "v1");

function ruleTargets(...args: Parameters<typeof resolveTargets>) {
  return resolveTargets(...args).targets;
}

describe("Chat plan rules", () => {
  it("finds the speaker even in quotes", () => {
    expect(ruleChatPlan("Gib dem Block den Speaker „reader“", "import")).toMatchObject({ action: "setSpeaker", speaker: "reader" });
    expect(ruleChatPlan('Set the speaker "Reader"', "import")).toMatchObject({ action: "setSpeaker", speaker: "reader" });
    expect(ruleChatPlan("Dieser Vers hat den Speaker Priest", "import")).toMatchObject({ action: "setSpeaker", speaker: "priest" });
    expect(ruleChatPlan("„Priester: Friede allen“ hat den Speaker Priester", "import")).toMatchObject({ action: "setSpeaker", speaker: "priest" });
    expect(ruleChatPlan("Speaker Alle", "import")).toMatchObject({ action: "setSpeaker", speaker: "all" });
    expect(ruleChatPlan("Das spricht der Chor", "import")).toMatchObject({ action: "setSpeaker", speaker: "choir" });
  });

  it("tells inline annotations, removals and kinds apart", () => {
    expect(ruleChatPlan("„(dreimal)“ ist eine Anmerkung", "import")).toMatchObject({ action: "note", quote: "(dreimal)" });
    expect(ruleChatPlan("Entferne „Leser:“", "import")).toMatchObject({ action: "removeText", quote: "Leser" });
    expect(ruleChatPlan("Entferne den Sprecher in Abschnitt 3", "import")).toMatchObject({ action: "removeSpeaker" });
    expect(ruleChatPlan("Abschnitt 1 ist eine Überschrift", "import")).toMatchObject({ action: "setKind", kind: "heading" });
    expect(ruleChatPlan("Ersetze „Gott“ durch „Herr“", "import")).toMatchObject({ action: "editText", quote: "Gott", replacement: "Herr" });
    expect(ruleChatPlan("Was ist ein Troparion?", "import")).toMatchObject({ action: "answer" });
  });

  it("follow-ups refer to the previous answer", () => {
    const previous: ChatTurn = { instruction: "Abschnitt 2 hat den Speaker Leser", action: "setSpeaker", blocks: ["b2"], summary: "Speaker Reader" };
    expect(ruleChatPlan("Entferne das Label noch", "import", { previous })).toMatchObject({ action: "removeText", followUp: true });
    expect(ruleChatPlan("Nein, Priester.", "import", { previous })).toMatchObject({ action: "setSpeaker", speaker: "priest", followUp: true });
    expect(ruleChatPlan("Abschnitt 4 ist eine Anmerkung", "import", { previous }).followUp).toBeUndefined();
  });

  it("reads the model's plan and drops unknown values", () => {
    expect(
      readChatPlan(
        { action: "setSpeaker", sections: [2, 2, 0], kind: "none", speaker: "reader", quote: "" },
        { view: "import", kinds: ["verse"], speakers: ["reader"] },
      ),
    ).toEqual({ action: "setSpeaker", sections: [2], speaker: "reader" });
  });
});

describe("Chat plan changes", () => {
  it("a speaker removes the printed label and names the speaker in the language", () => {
    const d = draft();
    const { ops } = chatImportOps(d, { action: "setSpeaker", speaker: "reader" }, ["b2"]);
    const after = apply(d, ops);
    expect(after.blocks[1]!.speaker).toBe("reader");
    expect(plain(after, 1)).toBe("Erbarme Dich meiner, o Gott.");
    expect(after.variants[0]!.speakers).toEqual({ reader: { name: "Leser" } });
  });

  it("a speaker other than the label still removes the label", () => {
    const d = draft();
    const after = apply(d, chatImportOps(d, { action: "setSpeaker", speaker: "deacon" }, ["b3"]).ops);
    expect(after.blocks[2]!.speaker).toBe("deacon");
    expect(plain(after, 2)).toBe("Friede allen.");
    expect(after.variants[0]!.speakers).toEqual({ deacon: { name: "Diakon" } });
  });

  it("says why nothing changed", () => {
    const d = apply(draft(), chatImportOps(draft(), { action: "setSpeaker", speaker: "reader" }, ["b2"]).ops);
    expect(chatImportOps(d, { action: "setSpeaker", speaker: "reader" }, ["b2"])).toEqual({
      ops: [],
      skipped: [{ block: "b2", reason: "already has the speaker Reader" }],
    });
    expect(chatImportOps(d, { action: "note", quote: "(zweimal)" }, ["b4"]).skipped[0]!.reason).toContain("is not in this block");
  });

  it("removes a quoted label and keeps it as the speaker", () => {
    const d = draft();
    const after = apply(d, chatImportOps(d, { action: "removeText", quote: "Leser" }, ["b2"]).ops);
    expect(plain(after, 1)).toBe("Erbarme Dich meiner, o Gott.");
    expect(after.blocks[1]!.speaker).toBe("reader");
  });

  it("marks quoted words inside a verse as an inline annotation", () => {
    const d = draft();
    const after = apply(d, chatImportOps(d, { action: "note", quote: "(dreimal)" }, ["b4"]).ops);
    const content = draftBlockContent(after, after.blocks[3]!, "v1")!;
    expect(JSON.stringify(content)).toContain('{"t":"note","v":"(dreimal)"}');
    expect(draftChanges(d, after)).toEqual([{ block: "b4", what: "note", variant: "v1" }]);
  });

  it("a quote that is the whole section makes it an annotation block", () => {
    const d = draft("Stehend:\n\nAmen.");
    const after = apply(d, chatImportOps(d, { action: "note", quote: "Stehend:" }, ["b1"]).ops);
    expect(after.blocks[0]!.kind).toBe("annotation");
  });
});

describe("Reader rules before the first draft", () => {
  it("known labels become speakers, bracketed instructions inline annotations", () => {
    const d = draft();
    const after = apply(d, readerRuleOps(d), "reader");
    expect(after.blocks.map((b) => b.speaker)).toEqual([undefined, "reader", "priest", undefined]);
    expect(plain(after, 1)).toBe("Erbarme Dich meiner, o Gott.");
    expect(after.variants[0]!.speakers).toEqual({ reader: { name: "Leser" }, priest: { name: "Priester" } });
    expect(JSON.stringify(draftBlockContent(after, after.blocks[3]!, "v1"))).toContain('"t":"note"');
    // The model is not asked about blocks the reader settled.
    const role = firstDraftBatches(after).find((b) => b.kind === "role")!;
    // "Psalm 50" is a genre heading the reader settles too.
    expect(role.items.map((i) => i.block)).toEqual(["b4"]);
  });

  it("only brackets with an instruction, never the whole text", () => {
    expect(inlineNoteRanges("Herr, erbarme Dich (dreimal).")).toEqual([{ start: 19, end: 28 }]);
    expect(inlineNoteRanges("Christus (der Herr) ist erstanden.")).toEqual([]);
    expect(inlineNoteRanges("(dreimal)")).toEqual([]);
  });
});

describe("Chat wording changes", () => {
  it("keeps the note a Block has when other words change", () => {
    let d = draft("Herr, erbarme Dich (dreimal). Amen.");
    d = apply(d, chatImportOps(d, { action: "note", quote: "(dreimal)" }, ["b1"]).ops);
    d = apply(d, chatImportOps(d, { action: "editText", quote: "Amen", replacement: "So sei es" }, ["b1"]).ops);
    const note = { t: "note", v: "(dreimal)" };
    expect(JSON.stringify(draftBlockContent(d, d.blocks[0]!, "v1"))).toContain(JSON.stringify(note));
    expect(plain(d, 0)).toContain("So sei es");
    // The model's rewrite of a whole paragraph, the same way.
    d = apply(d, editTextOps(d, "b1", "v1", plain(d, 0).replace("Herr", "Gott")));
    expect(JSON.stringify(draftBlockContent(d, d.blocks[0]!, "v1"))).toContain(JSON.stringify(note));
  });
});

describe("Chat in the language shown", () => {
  /** German first, English paired line by line. */
  function two(): ImportDraft {
    let d = draft("Gebet\n\nHerr, erbarme Dich (dreimal).");
    d = apply(d, [
      { op: "addVariant", variant: { lang: "en", variant: "standard", title: "" } },
      { op: "addSource", source: { ...readText("Prayer\n\nLord, have mercy (thrice).", { id: "s2" }) }, variant: "v2" },
      { op: "pairByOrder", variant: "v2" },
    ]);
    return d;
  }
  const text = (d: ImportDraft, i: number, key: string) => draftBlockPlainText(d, d.blocks[i]!, key);

  it("takes the title, the note and the wording from the language shown", () => {
    let d = two();
    d = apply(d, chatImportOps(d, { action: "setTitle" }, ["b1"], undefined, "v2").ops);
    expect(d.variants.map((v) => v.title)).toEqual(["", "Prayer"]);
    d = apply(d, chatImportOps(d, { action: "note", quote: "(thrice)" }, ["b2"], undefined, "v2").ops);
    expect(JSON.stringify(draftBlockContent(d, d.blocks[1]!, "v2"))).toContain('"note"');
    expect(JSON.stringify(draftBlockContent(d, d.blocks[1]!, "v1"))).not.toContain('"note"');
    d = apply(d, chatImportOps(d, { action: "editText", quote: "mercy", replacement: "pity" }, ["b2"], undefined, "v2").ops);
    expect([text(d, 1, "v1"), text(d, 1, "v2")]).toEqual(["Herr, erbarme Dich (dreimal).", "Lord, have pity (thrice)."]);
  });

  it("says when a block has no text in that language", () => {
    let d = two();
    d = apply(d, [{ op: "unpairVariant", block: "b2", variant: "v2" }]);
    expect(chatImportOps(d, { action: "note", quote: "x" }, ["b2"], undefined, "v2").skipped).toEqual([
      { block: "b2", reason: "has no text in that language" },
    ]);
  });

  it("changes quoted words in the shown language; in another one only where only it has them", () => {
    let d = two();
    // "erbarme" and "(" are in one or both: German "(dreimal)", English "(thrice)".
    d = apply(d, chatImportOps(d, { action: "editText", quote: "(", replacement: "[" }, ["b2"]).ops);
    expect([text(d, 1, "v1"), text(d, 1, "v2")]).toEqual(["Herr, erbarme Dich [dreimal).", "Lord, have mercy (thrice)."]);
    d = apply(d, chatImportOps(d, { action: "removeText", quote: "." }, ["b2"], undefined, "v2").ops);
    expect([text(d, 1, "v1"), text(d, 1, "v2")]).toEqual(["Herr, erbarme Dich [dreimal).", "Lord, have mercy (thrice)"]);
    // Only the English has it: that one changes, and the change says which.
    const done = chatImportOps(d, { action: "editText", quote: "mercy", replacement: "pity" }, ["b2"]);
    expect(done.ops.map((op) => ("variant" in op ? op.variant : null))).toEqual(["v2"]);
    d = apply(d, done.ops);
    expect(text(d, 1, "v2")).toBe("Lord, have pity (thrice)");
  });
});

describe("a Block named that is not there", () => {
  it("is not replaced by the selected one", () => {
    const sections = [{ block: "b1", n: 1, text: "Amen.", visible: true }, { block: "b2", n: 2, text: "Herr.", visible: true }];
    expect(ruleTargets("Leave out 99", { action: "exclude" }, sections, { chips: ["b2"] })).toEqual([]);
    expect(ruleTargets("Leave this out", { action: "exclude" }, sections, { chips: ["b2"] })).toEqual(["b2"]);
    // Quoted words name their Block; the selection does not.
    expect(ruleTargets("Leave out ‘Amen’", { action: "exclude", quote: "Amen" }, sections, { chips: ["b2"] })).toEqual(["b1"]);
    expect(ruleTargets("Leave out ‘Amen’", { action: "exclude", quote: "Amen" }, sections, { chips: ["b1"] })).toEqual(["b1"]);
    // A quote that says what to give is not where.
    expect(ruleTargets("Give “Amen” to this", { action: "setSpeaker", speaker: "amen", quote: "Amen" }, sections, { chips: ["b2"] })).toEqual(["b2"]);
  });
});

describe("quoted words", () => {
  const greek = (text: string) => [{ language: "Greek", text }];
  const sections = [
    { block: "b1", n: 1, text: "Gebet.", others: greek("Εὐχή."), visible: true },
    { block: "b2", n: 2, text: "Herr.", others: greek("Κύριε."), visible: true },
    { block: "b5", n: 5, text: "So sei es.", others: greek("Ἀμήν."), visible: true },
  ];
  const leaveOut = (quote: string) => ruleTargets(`Leave out ‘${quote}’`, { action: "exclude", quote }, sections, { chips: ["b2"] });

  it("name their Block in another language too, over the selected one", () => {
    expect(leaveOut("Ἀμήν")).toEqual(["b5"]);
    expect(leaveOut("Herr")).toEqual(["b2"]);
  });
  it("are looked for in the language shown first, and the others are named", () => {
    const mixed = [...sections, { block: "b6", n: 6, text: "Ἀμήν steht hier.", visible: true }];
    expect(findWords(mixed, holdsWords("Ἀμήν"))).toEqual({ hits: [mixed[3]], languages: [] });
    expect(findWords(sections, holdsWords("Ἀμήν"))).toEqual({ hits: [sections[2]], languages: ["Greek"] });
    expect(findWords(sections, holdsWords("Nirgends"))).toEqual({ hits: [], languages: [] });
  });
});

describe("a quote of one letter, sign or number", () => {
  const section = (n: number, text: string) => ({ block: `b${n}`, n, text, visible: true });
  const sections = [section(1, "Herr, erbarme dich."), section(2, "Amen."), section(3, "☦"), section(4, "Psalm 3, a) !")];
  const leaveOut = (quote: string) => {
    const instruction = `Leave out „${quote}“`;
    const plan = ruleChatPlan(instruction, "import");
    const { absent, targets } = resolveTargets(instruction, plan, sections, { chips: ["b2"] });
    return { absent, targets };
  };

  it.each([["☦", "b3"], ["a", "b4"], ["3", "b4"], ["!", "b4"], [")", "b4"]])("%s names its Block, not the selected one", (quote, block) => {
    expect(leaveOut(quote)).toEqual({ absent: null, targets: [block] });
  });

  it.each(["§", "…", "r", "7", "?!", "3)"])("%s that is nowhere names no Block and is said", (quote) => {
    expect(leaveOut(quote)).toEqual({ absent: `„${quote}“ is not in the text.`, targets: [] });
  });

  it("in brackets that is nowhere names no Block either; a side remark about this one does not", () => {
    const say = (instruction: string) => {
      const plan = ruleChatPlan(instruction, "import");
      const { absent, targets } = resolveTargets(instruction, plan, sections, { chips: ["b2"] });
    return { absent, targets };
    };
    expect(say("Leave out (dreimal)")).toEqual({ absent: "„(dreimal)“ is not in the text.", targets: [] });
    expect(say("Leave this out (a footer)")).toEqual({ absent: null, targets: ["b2"] });
    expect(say("Block 4 (the long one) is a heading")).toEqual({ absent: null, targets: ["b4"] });
  });

  it("locates accented words loosely but cuts only the spelling given", () => {
    const text = "Vor Kyríe, eleison danach.";
    const d = draft(text);
    expect(holdsWords("Kyrie eleison")(text)).toBe(true);
    const made = chatImportOps(d, { action: "removeText", quote: "Kyríe, eleison" }, ["b1"]);
    expect(made.ops).toEqual([{ op: "removeText", block: "b1", variant: "v1", start: 4, end: 18 }]);
  });

  it.each([
    ["Indem wir beten", "in dem"], ["Amendment", "Amen"], ["a b c", "abc"],
    ["Vor Kyríe, eleison danach.", "Kyrie eleison"], ["Ἀμήν.", "Αμην"], ["Amen three times", "(three times)"],
  ])("leaves %s intact when asked to change %s", (text, quote) => {
    const d = draft(text);
    expect(chatImportOps(d, { action: "editText", quote, replacement: "im" }, ["b1"]).ops).toEqual([]);
    expect(chatImportOps(d, { action: "removeText", quote }, ["b1"]).ops).toEqual([]);
  });

  it.each(["Amen (three  times)", "Amen (three\ntimes)"])("cuts brackets across whitespace in %s", (text) => {
    expect(chatImportOps(draft(text), { action: "removeText", quote: "(three times)" }, ["b1"]).ops)
      .toEqual([{ op: "removeText", block: "b1", variant: "v1", start: 5, end: text.length }]);
  });

  it("skips a partial word and edits the later whole word", () => {
    const d = draft("Herrschaft Herr");
    const plan = ruleChatPlan("Ersetze „Herr“ durch „Gott“", "import");
    expect(plain(apply(d, chatImportOps(d, plan, ["b1"]).ops), 0)).toBe("Herrschaft Gott");
  });

  it("prefers visible translations unless restoring", () => {
    const rows = [
      { block: "a", n: 1, visible: false, text: "Glory" },
      { block: "b", n: 2, visible: true, text: "Ehre", others: [{ language: "English", text: "Glory" }] },
    ];
    expect(resolveTargets("Make “Glory” a heading", { action: "setKind", kind: "heading", quote: "Glory" }, rows))
      .toMatchObject({ targets: ["b"], found: { languages: ["English"] } });
    expect(resolveTargets("Leave out “Glory”", { action: "exclude", quote: "Glory" }, rows).targets).toEqual(["b"]);
    expect(resolveTargets("Restore “Glory”", { action: "include", quote: "Glory" }, rows).targets).toEqual(["a"]);
  });

  it("is taken out as a word of its own, not out of another word", () => {
    const d = draft("Mara sang a Amen.");
    const made = chatImportOps(d, { action: "removeText", quote: "a" }, [d.blocks[0]!.id], "v1");
    expect(made.ops).toEqual([{ op: "removeText", block: d.blocks[0]!.id, variant: "v1", start: 10, end: 11 }]);
  });
});

describe("quote signs", () => {
  const section = (n: number, text: string) => ({ block: `b${n}`, n, text, visible: true });
  const sections = [section(1, "Lord's mercy."), section(2, "Amen."), section(3, "☦"), section(4, "d’un ’tis Jesus' name.")];
  const say = (instruction: string) => {
    const plan = ruleChatPlan(instruction, "import");
    return { plan, targets: ruleTargets(instruction, plan, sections, { chips: ["b2"] }) };
  };
  const PAIRS = ["„“", "“”", "””", '""', "«»", "»«", "‹›", "›‹", "‚‘", "‚’", "‘’", "’’", "''", "„”"];

  it.each(PAIRS)("%s names what stands between them, not the selected Block", (pair) => {
    const [open, close] = pair;
    expect(say(`Leave out ${open}☦${close}`).targets).toEqual(["b3"]);
    expect(say(`Leave out ${open}Lord's mercy.${close}`).targets).toEqual(["b1"]);
  });

  it("leaves apostrophes within words alone", () => {
    for (const instruction of ["Leave out the Lord's line", "Retire d’un", "Leave this out, ’tis a footer", "Leave this out, it is in Jesus' name"]) {
      expect(say(instruction).plan.cannot, instruction).toBeUndefined();
      expect(say(instruction).plan.quote, instruction).toBeUndefined();
    }
  });

  it.each(["Leave out '☦", "Leave out „☦", "Leave out ☦“", "Leave out «Amen", "Leave out 'Amen", "Leave out ‘Amen", 'Leave out "', "Leave out ☦‹"])(
    "%s has a sign with no partner: nothing changes and it says so",
    (instruction) => {
      expect(say(instruction).plan).toEqual({ action: "answer", cannot: "A quotation mark has no partner, so nothing was changed." });
    },
  );
});
