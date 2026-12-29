import { describe, expect, it } from "vitest";
import {
  applyImportOps,
  createImportDraft,
  decisionPrompts,
  decisionStep,
  draftBlockPlainText,
  draftUncertainWords,
  draftChecks,
  draftBlockVisible,
  firstDraftBatches,
  pageBreakJoinOps,
  speakerBatch,
  importDraftToPrayer,
  readText,
  readerRuleOps,
  uncertainDecisions,
  type DecisionBatch,
  type ImportDraft,
  type ImportOp,
} from "../src/index.js";
import { lineSplitOffsets } from "../src/importDecisions.js";

const TEXT = [
  "Troparion im 4. Ton: Dein Märtyrer Prokopius, Herr, hat in seinem Kampf die Krone empfangen.",
  "Dann vierzigmal: Herr, erbarme Dich!",
  "Priester: Gesegnet ist unser Gott.",
  "Ehre sei dem Vater und dem Sohne und dem Heiligen Geiste: jetzt und immerdar.",
  "Seite drucken",
].join("\n\n");

function draft(): ImportDraft {
  return createImportDraft({
    sources: [readText(TEXT, { id: "s1" })],
    variant: { lang: "de", variant: "standard", title: "Test", license: "CC0", source: "x" },
  });
}

/** Run every batch with fixed answers: `pick(batch, item index)` → option id. */
function run(start: ImportDraft, pick: (batch: DecisionBatch, i: number) => string, p = 0.9): ImportDraft {
  // The reader's fixed rules first, like the app ("Priester:" needs no model).
  const read = applyImportOps(start, readerRuleOps(start), { by: "reader" });
  if (!read.ok) throw new Error(read.error);
  let d = read.draft;
  for (const batch of firstDraftBatches(d)) {
    batch.items.forEach((item, i) => {
      const chosen = batch.options.findIndex((o) => o.id === pick(batch, i));
      const answer = batch.options.map((_, k) => (k === chosen ? p : (1 - p) / (batch.options.length - 1)));
      const step = decisionStep(d, batch, item, answer);
      if (!step) return;
      const result = applyImportOps(d, step.ops, step.origin);
      if (!result.ok) throw new Error(result.error);
      d = result.draft;
    });
  }
  return d;
}

describe("first-draft Decisions", () => {
  it("asks for every block's role and about each 'Label:' start, except known speaker labels", () => {
    const batches = firstDraftBatches(draft());
    expect(batches.map((b) => [b.kind, b.items.length])).toEqual([
      ["role", 4],
      ["prefix", 2],
    ]);
    // "Priester:" is the reader's (readerRuleOps), not the model's.
    expect(batches[1]!.items.map((i) => i.prefix!.label)).toEqual(["Troparion im 4. Ton", "Dann vierzigmal"]);
    const [prompt] = decisionPrompts(batches[0]!);
    expect(prompt!.letters).toEqual(["A", "B", "C", "D", "E"]);
    expect(prompt!.user).toContain("1. Troparion im 4. Ton");
    expect(prompt!.system).toContain("A trailing colon does not make a doxology an instruction");
  });

  it("answers become Import operations: split label, note run, speaker, exclusion", () => {
    const prefixAnswers = ["heading", "note"];
    const result = run(draft(), (batch, i) =>
      batch.kind === "role" ? (i === 3 ? "exclude" : "verse") : prefixAnswers[i]!,
    );
    const prayer = importDraftToPrayer(result);
    expect(prayer.variants[0]!.speakers).toEqual({ priest: { name: "Priester" } });
    expect(prayer.structure.map((b) => [b.kind, b.speaker ?? null, b.translations[0]])).toEqual([
      ["heading", null, { lang: "de", variant: "standard", text: "Troparion im 4. Ton" }],
      [
        "verse",
        null,
        { lang: "de", variant: "standard", lines: ["Dein Märtyrer Prokopius, Herr, hat in seinem Kampf die Krone empfangen."] },
      ],
      [
        "verse",
        null,
        {
          lang: "de",
          variant: "standard",
          lines: [[{ t: "note", v: "Dann vierzigmal:" }, { t: "text", v: " Herr, erbarme Dich!" }]],
        },
      ],
      ["verse", "priest", { lang: "de", variant: "standard", lines: ["Gesegnet ist unser Gott."] }],
      [
        "verse",
        null,
        {
          lang: "de",
          variant: "standard",
          lines: ["Ehre sei dem Vater und dem Sohne und dem Heiligen Geiste: jetzt und immerdar."],
        },
      ],
    ]);
  });

  it("an unknown speaker label gets a follow-up question", () => {
    const d = createImportDraft({
      sources: [readText("Kanonarch: Lasset uns singen.\n\nPriester: Amen.", { id: "s1" })],
      variant: { lang: "de", variant: "standard" },
    });
    const prefix = firstDraftBatches(d).find((b) => b.kind === "prefix")!;
    expect(decisionStep(d, prefix, prefix.items[0]!, [0, 0, 1, 0])).toBeNull();
    const follow = speakerBatch(prefix, prefix.items)!;
    expect(follow.items.map((i) => i.prefix!.label)).toEqual(["Kanonarch"]);
    const other = follow.options.findIndex((o) => o.id === "other");
    const step = decisionStep(d, follow, follow.items[0]!, follow.options.map((_, k) => (k === other ? 1 : 0)));
    expect(step?.ops).toContainEqual({ op: "setSpeaker", block: "b1", speaker: "kanonarch" });
  });

  it("records confidence; low ones are uncertain", () => {
    const result = run(draft(), (batch) => (batch.kind === "role" ? "annotation" : "text"), 0.55);
    const b1 = result.blocks[0]!;
    expect(b1.origin.kind).toEqual({ by: "model", confidence: 0.55 });
    expect(uncertainDecisions(b1)).toEqual([{ what: "kind", confidence: 0.55 }]);
  });

  it("the user's own decisions win over the model's", () => {
    const d = draft();
    const [role] = firstDraftBatches(d);
    const edited = applyImportOps(d, [{ op: "setKind", target: { block: "b1" }, kind: "heading" }]);
    if (!edited.ok) throw new Error(edited.error);
    const step = decisionStep(edited.draft, role!, role!.items[0]!, [0, 0, 0, 1, 0]);
    expect(step).toBeNull();
  });

  it("pairs by order are checked; a 'different' answer marks the pair and parts nothing", () => {
    let d = draft();
    const added = applyImportOps(d, [
      { op: "addVariant", variant: { lang: "cu", variant: "standard" } },
      { op: "addSource", source: readText("Тропарь\n\nГосподи помилуй", { id: "s2" }), variant: "v2" },
      { op: "pairByOrder", variant: "v2" },
    ]);
    if (!added.ok) throw new Error(added.error);
    d = added.draft;
    const pair = firstDraftBatches(d).find((b) => b.kind === "pair")!;
    expect(pair.items.map((i) => i.block)).toEqual(["b1", "b2"]);
    // Right pairs asked alone came out as "different" at up to 0.84.
    expect(decisionStep(d, pair, pair.items[1]!, [0.16, 0.84])).toBeNull();
    const step = decisionStep(d, pair, pair.items[1]!, [0.1, 0.9]);
    expect(step?.ops).toEqual([{ op: "doubtPair", block: "b2", variant: "v2" }]);
    expect(decisionStep(d, pair, pair.items[0]!, [0.9, 0.1])).toBeNull();
  });
});

describe("a third language", () => {
  const ok = (d: ImportDraft, ops: Parameters<typeof applyImportOps>[1]) => {
    const result = applyImportOps(d, ops);
    if (!result.ok) throw new Error(result.error);
    return result.draft;
  };
  const add = (d: ImportDraft, lang: string, key: string, id: string) =>
    ok(d, [
      { op: "addVariant", variant: { lang, variant: "standard" } },
      { op: "addSource", source: readText("Тропарь\n\nГосподи помилуй", { id }), variant: key },
      { op: "pairByOrder", variant: key },
    ]);

  it("is asked about by itself; earlier pairs and pairs changed by hand stay", () => {
    let d = add(add(draft(), "cu", "v2", "s2"), "en", "v3", "s3");
    const pairs = firstDraftBatches(d, "v3").filter((b) => b.kind === "pair");
    expect(pairs.map((b) => b.pairWith)).toEqual(["v3"]);
    expect(decisionStep(d, pairs[0]!, pairs[0]!.items[1]!, [0.1, 0.9])?.ops).toEqual([{ op: "doubtPair", block: "b2", variant: "v3" }]);
    // All of them at the first sorting of a source with several columns.
    expect(firstDraftBatches(d).filter((b) => b.kind === "pair").map((b) => b.pairWith)).toEqual(["v2", "v3"]);
    // Parted and paired again by hand, with the same words: the pair is the user's.
    d = ok(d, [{ op: "unpairVariant", block: "b2", variant: "v3" }]);
    const lone = d.blocks.find((b) => b.content.v3 && !b.content.v1)!.id;
    d = ok(d, [{ op: "pairVariant", block: "b2", variant: "v3", from: lone, hand: true }]);
    d = ok(d, [{ op: "setKind", target: { block: "b2" }, kind: "annotation" }]);
    expect(decisionStep(d, pairs[0]!, pairs[0]!.items[1]!, [0.2, 0.8])).toBeNull();
    expect(firstDraftBatches(d, "v3").find((b) => b.kind === "pair")!.items.map((i) => i.block)).toEqual(["b1"]);
    // The other language of that Block is asked about as before, and so is this one once it is another.
    expect(firstDraftBatches(d, "v2").find((b) => b.kind === "pair")!.items.map((i) => i.block)).toEqual(["b1", "b2"]);
    d = ok(d, [{ op: "removeVariant", variant: "v3" }]);
    expect(d.blocks.find((b) => b.id === "b2")!.origin.paired).toBeUndefined();
  });
});

describe("cutting and joining paragraphs by rule", () => {
  const start = (text: string) => {
    const source = readText(text, { id: "s" });
    return createImportDraft({ sources: [source], variant: { lang: "de", variant: "standard", title: "T" } });
  };
  const texts = (d: ImportDraft) => d.blocks.filter((b) => draftBlockVisible(d, b)).map((b) => draftBlockPlainText(d, b, d.variants[0]!.key));

  it("the reader cuts a genre label off its text", () => {
    expect(lineSplitOffsets("Troparion, 4. Ton\nDein Märtyrer, o Herr")).toEqual([18]);
    expect(lineSplitOffsets("Herr, erbarme Dich\nPsalm 50\nErbarme Dich meiner")).toEqual([19, 28]);
  });

  it("splits a line in capitals from running text", () => {
    expect(lineSplitOffsets("Ο ΚΑΝΩΝ\nᾨδὴ α´. Ἦχος β´.")).toEqual([8]);
    expect(lineSplitOffsets("SECOND PRAYER FOR THE FAITHFUL\nPRIEST (in a low voice)")).toEqual([31]);
    expect(lineSplitOffsets("and to the ages of ages.\nLITANY OF COMPLETION\nLet us complete")).toEqual([25, 46]);
    // One capital word, or capitals on both sides, stay together.
    expect(lineSplitOffsets("Ehre sei dem Vater\nAMEN.")).toEqual([]);
    expect(lineSplitOffsets("THE DIVINE LITURGY OF\nST. JOHN CHRYSOSTOM")).toEqual([]);
    expect(lineSplitOffsets("6. Dezember (19. Dezember): GEDÄCHTNIS DES HEILIGEN NIKOLAUS, DES\nERZBISCHOFS VON MYRA")).toEqual([]);
    expect(lineSplitOffsets("Heiliger Gott\nHeiliger Starker")).toEqual([]);
    const d = start("Troparion, 4. Ton\nDein Märtyrer, o Herr");
    const read = applyImportOps(d, readerRuleOps(d), { by: "reader" });
    if (!read.ok) throw new Error(read.error);
    expect(texts(read.draft)).toEqual(["Troparion, 4. Ton", "Dein Märtyrer, o Herr"]);
    expect(read.draft.blocks[0]!.kind).toBe("heading");
  });

  describe("page breaks", () => {
    const segment = (id: string, text: string, page: number, extra: object = {}) => ({
      id,
      text,
      look: {},
      group: "g1",
      area: { page, x: 0, y: 0, width: 10, height: 10, column: 0 },
      ...extra,
    });
    const pdf = (...segments: ReturnType<typeof segment>[]) =>
      createImportDraft({
        sources: [{ id: "s", format: "pdf", segments } as never],
        variant: { lang: "de", variant: "standard", title: "T" },
      });

    it("joins a paragraph cut by a page break, chains too", () => {
      const d = pdf(segment("a", "und denen in den", 1), segment("b", "Gräbern das Leben und", 2), segment("c", "denen ein Ende.", 3), segment("d", "Amen", 3));
      expect(pageBreakJoinOps(d).length).toBe(1);
      const c = pdf(segment("a", "und denen in den", 1), segment("b", "gräbern das Leben und", 2), segment("c", "denen ein Ende.", 3));
      const ops = pageBreakJoinOps(c);
      expect(ops.length).toBe(2);
      const r = applyImportOps(c, ops, { by: "reader" });
      if (!r.ok) throw new Error(r.error);
      expect(r.draft.blocks.length).toBe(1);
    });

    it("leaves other neighbours alone", () => {
      const same = pdf(segment("a", "und denen", 1), segment("b", "das Leben", 1));
      expect(pageBreakJoinOps(same)).toEqual([]);
      const finished = pdf(segment("a", "und denen.", 1), segment("b", "das Leben", 2));
      expect(pageBreakJoinOps(finished)).toEqual([]);
      const capital = pdf(segment("a", "und denen", 1), segment("b", "Das Leben", 2));
      expect(pageBreakJoinOps(capital)).toEqual([]);
      const column = pdf(segment("a", "und denen", 1), segment("b", "das Leben", 2, { area: { page: 2, x: 0, y: 0, width: 10, height: 10, column: 1 } }));
      expect(pageBreakJoinOps(column)).toEqual([]);
      const print = pdf(segment("a", "und denen", 1), segment("b", "das Leben", 2, { group: "g2" }));
      expect(pageBreakJoinOps(print)).toEqual([]);
    });
  });
});

describe("a speaker's label under a heading in one paragraph", () => {
  it("is left out alone; the heading stays", () => {
    const d = createImportDraft({ sources: [readText("Psalm 50\nPriester:\n\nHerr, erbarme dich.")], variant: { lang: "de", variant: "standard" } });
    const result = applyImportOps(d, readerRuleOps(d));
    if (!result.ok) throw new Error(result.error);
    const shown = result.draft.blocks.filter((b) => draftBlockVisible(result.draft, b));
    expect(shown.map((b) => draftBlockPlainText(result.draft, b, "v1"))).toEqual(["Psalm 50", "Herr, erbarme dich."]);
    expect(shown[1]!.speaker).toBe("priest");
  });
});

describe("confirming what was guessed", () => {
  const scanned = (id: string, text: string, ...uncertain: Array<[number, number]>) => {
    const source = readText(text, { id });
    source.segments[0]!.uncertain = uncertain.map(([start, end]) => ({ start, end }));
    return source;
  };
  const apply = (d: ImportDraft, ops: ImportOp[], by?: { by: "model"; confidence: number }) => {
    const made = applyImportOps(d, ops, by);
    if (!made.ok) throw new Error(made.error);
    return made.draft;
  };
  const unsure = (d: ImportDraft) => uncertainDecisions(d.blocks[0]!).map((u) => u.what);
  const marked = (d: ImportDraft, key = "v1") =>
    d.blocks.flatMap((b) => draftUncertainWords(d, b, key).map((w) => draftBlockPlainText(d, b, key).slice(w.start, w.end)));
  const guessed = () => {
    const d = createImportDraft({ sources: [scanned("s", "Herr, erbarme dich.", [0, 4], [6, 13])], variant: { lang: "de", variant: "standard" } });
    return apply(d, [{ op: "setKind", target: { block: "b1" }, kind: "verse" }, { op: "setSpeaker", block: "b1", speaker: "priest" }], { by: "model", confidence: 0.3 });
  };

  it("indexes each visible decision once and words by language", () => {
    const d = guessed();
    const checks = draftChecks(d);
    expect(draftChecks(d)).toBe(checks);
    expect(checks.blocks).toEqual(["b1"]);
    expect(checks.byBlock.get("b1")?.words.get("v1")).toHaveLength(2);
    expect(checks.words).toHaveLength(2);
  });
  it("takes the Kind, the speaker and each language's words one at a time", () => {
    const d = guessed();
    const kind = apply(d, [{ op: "confirm", block: "b1", what: "kind" }]);
    expect([unsure(kind), marked(kind)]).toEqual([["speaker"], ["Herr", "erbarme"]]);
    const speaker = apply(kind, [{ op: "confirm", block: "b1", what: "speaker" }]);
    expect([unsure(speaker), marked(speaker), speaker.blocks[0]!.speaker]).toEqual([[], ["Herr", "erbarme"], "priest"]);
    const words = draftUncertainWords(speaker, speaker.blocks[0]!, "v1");
    const one = apply(speaker, [{ op: "confirmWords", words: [words[1]!.word] }]);
    expect(marked(one)).toEqual(["Herr"]);
    expect(marked(apply(one, [{ op: "confirmWords", words: [words[0]!.word] }]))).toEqual([]);
    expect(applyImportOps(one, [{ op: "confirmWords", words: ["s-9@0"] }]).ok).toBe(false);
  });

  it("never counts text that comes in later as checked", () => {
    let d = guessed();
    d = apply(d, [{ op: "confirmWords", words: draftUncertainWords(d, d.blocks[0]!, "v1").map((w) => w.word) }]);
    d = apply(d, [
      { op: "addVariant", variant: { lang: "el", variant: "standard" } },
      { op: "addSource", source: scanned("t", "Kyrie eleison.", [0, 5]), variant: "v2" },
      { op: "pairByOrder", variant: "v2" },
    ]);
    expect([marked(d), marked(d, "v2")]).toEqual([[], ["Kyrie"]]);
  });

  it("asks again about what a draft of before marks as confirmed", () => {
    const d = guessed();
    const old = { ...d, blocks: d.blocks.map((b) => ({ ...b, origin: { ...b.origin, checked: true } })) };
    expect(marked(old)).toEqual(["Herr", "erbarme"]);
  });
});

describe("an answer and what someone decided", () => {
  const start = (...paragraphs: string[]) =>
    createImportDraft({
      sources: [readText(paragraphs.join("\n\n"), { id: "s1" })],
      variant: { lang: "de", variant: "standard", title: "Test", license: "CC0", source: "x" },
    });
  const on = (d: ImportDraft, ops: ImportOp[]): ImportDraft => {
    const made = applyImportOps(d, ops);
    if (!made.ok) throw new Error(made.error);
    return made.draft;
  };
  /** The draft after the model answered `choice`, asked of `asked`, when it is `now`. */
  const answered = (asked: ImportDraft, now: ImportDraft, kind: "role" | "prefix", choice: string): ImportDraft => {
    let batch = firstDraftBatches(asked).find((b) => b.kind === kind)!;
    if (choice === "priest") batch = speakerBatch(batch, batch.items)!;
    const item = batch.items[0]!;
    const step = decisionStep(now, batch, item, batch.options.map((o) => (o.id === choice ? 0.9 : 0.05)));
    if (!step) return now;
    const made = applyImportOps(now, step.ops, step.origin);
    return made.ok ? made.draft : now;
  };
  const block = (d: ImportDraft) => d.blocks[0]!;

  it("keeps a label line the user made a heading", () => {
    const d = start("Priester:", "Amen.");
    const mine = on(d, [{ op: "setKind", target: { block: "b1" }, kind: "heading" }]);
    expect(readerRuleOps(mine)).toEqual([]);
  });

  it("keeps a speaker given by hand, whatever Kind the answer says", () => {
    const asked = start("Herr, erbarme dich.");
    const mine = on(asked, [{ op: "setSpeaker", block: block(asked).id, speaker: "deacon" }]);
    for (const kind of ["heading", "annotation"]) {
      expect(block(answered(asked, mine, "role", kind)).speaker).toBe("deacon");
    }
  });

  it("gives no speaker where the user took it away", () => {
    const asked = start("Soloist: Amen");
    const given = on(asked, [{ op: "setSpeaker", block: block(asked).id, speaker: "deacon" }]);
    const none = on(given, [{ op: "setSpeaker", block: block(asked).id, speaker: null }]);
    const after = answered(asked, none, "prefix", "priest");
    expect([block(after).speaker, draftBlockPlainText(after, block(after), "v1")]).toEqual([undefined, "Soloist: Amen"]);
  });

  it("keeps a Heading given by hand when the label is read as a note or a heading of its own", () => {
    const asked = start("Rubrik: dreimal");
    const mine = on(asked, [{ op: "setKind", target: { block: block(asked).id }, kind: "heading" }]);
    for (const choice of ["note", "heading"]) {
      const after = answered(asked, mine, "prefix", choice);
      expect([after.blocks.length, block(after).kind]).toEqual([1, "heading"]);
    }
  });

  it("cuts a label where it is now, not where it was", () => {
    const asked = start("Soloist:  Amen");
    const id = block(asked).id;
    const one = on(asked, [{ op: "removeText", block: id, variant: "v1", start: 8, end: 9 }]);
    const after = answered(asked, one, "prefix", "priest");
    expect([block(after).speaker, draftBlockPlainText(after, block(after), "v1")]).toEqual(["priest", "Amen"]);
    const heading = answered(asked, one, "prefix", "heading");
    expect(heading.blocks.map((b) => draftBlockPlainText(heading, b, "v1"))).toEqual(["Soloist", "Amen"]);
    // The label gone: the answer is about nothing.
    const gone = on(asked, [{ op: "removeText", block: id, variant: "v1", start: 7, end: 8 }]);
    expect(answered(asked, gone, "prefix", "priest")).toBe(gone);
  });
});

describe("pair questions", () => {
  it("asks each pair on its own, so that no answer before it can lead the next", () => {
    const prompts = decisionPrompts({
      kind: "pair",
      variant: "de",
      pairWith: "en",
      question: "Same passage?",
      options: [{ id: "same", label: "same" }, { id: "different", label: "different" }],
      items: [{ block: "b1", text: "Amen. || Amen." }, { block: "b2", text: "Herr. || Lord." }],
    }, 40);
    expect(prompts.map((p) => [p.first, p.count])).toEqual([[0, 1], [1, 1]]);
    expect(prompts[1]!.user).toContain("Items:\n1. Herr. || Lord.");
  });
});

it("looks up the Source formatting without rescanning all segments per question", () => {
  const source = readText(Array.from({ length: 80 }, (_, i) => `This paragraph is numbered ${i}.`).join("\n\n"), { id: "s1" });
  const input = createImportDraft({ sources: [source], variant: { lang: "en", variant: "standard" } });
  const expected = firstDraftBatches(input);
  let reads = 0;
  const segments = source.segments.map((segment) => ({
    ...segment,
    get id() { reads++; return segment.id; },
  }));
  const actual = firstDraftBatches({ ...input, sources: [{ ...source, segments }] });
  expect(actual).toEqual(expected);
  expect(actual[0]!.items.length).toBe(80);
  expect(reads).toBeLessThanOrEqual(segments.length * 2);
});
