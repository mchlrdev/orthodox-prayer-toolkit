/**
 * The model's answers held back while the user goes on: typing (also in the
 * Block asked about), spaces, Kind, speaker and note by hand, split, merge,
 * Undo, Redo, "Pair in order", Save and Cancel, Stop, a model error and its ✕,
 * a translation added. After every answer and in every state of Undo and Redo,
 * what the user decided stands and no letter is lost. Nothing is ever open
 * without the app offering a way on. Once all answers are in: every doubt about
 * a pair that stands is marked and none else, Kinds and speakers are what the
 * model said where the user did not decide, and Undo takes back the user's
 * steps and no others.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyImportOps,
  draftBlockContent,
  draftBlockPlainText,
  draftBlockVisible,
  draftBlockSegments,
  draftDoubtfulPairs,
  firstDraftBatches,
  leaveOutOps,
  readText,
  toRuns,
  type DecisionBatch,
  type DecisionPrompt,
  type ImportDraft,
  type ImportOrigin,
  type LibraryMemory,
} from "@orthodox-prayer-toolkit/core";
import { random, react } from "./reactShim";

vi.mock("react", async () => ({ ...(await import("./reactShim")).react }));
vi.mock("@orthodox-prayer-toolkit/editor/host", () => ({ isBrowserDev: () => true }));
const model = vi.hoisted(() => ({ runtime: null as unknown }));
vi.mock("../src/builtInModel/standInModel", () => ({ standInRuntime: () => model.runtime }));

import { useFirstDraft, type FirstDraft } from "../src/builtInModel/useFirstDraft";
import { useImportDraft, type ImportDraftSession } from "../src/importDraft/useImportDraft";

const SEEDS = Number(process.env.SEEDS ?? 150);
const STEPS = 60;
const DE = { lang: "de", variant: "standard" };
const memory = () => ({ examples: [], rules: [], hints: [] }) as unknown as LibraryMemory;

/** What the stand-in says of a text: always the same of the same. */
const kindOf = (text: string) => ["verse", "heading", "annotation"][[...text].reduce((n, c) => n + c.charCodeAt(0), 0) % 3]!;
const number = (text: string) => /#(\d+)/.exec(text)?.[1];
const differ = (a: string, b: string) => number(a) !== number(b);

function answer(batch: DecisionBatch, index: number): number[] {
  const text = batch.items[index]!.text;
  const choice =
    batch.kind === "role"
      ? kindOf(text.replace(/^\([^)]*\) /, ""))
      : batch.kind === "prefix"
        ? text.startsWith('"Rubrik"')
          ? "note"
          : text.startsWith('"Tropar"')
            ? "heading"
            : text.startsWith('"Starez"')
              ? "speaker"
              : "text"
        : batch.kind === "speaker"
          ? "priest"
          : differ(...(text.split(" || ") as [string, string]))
            ? "different"
            : "same";
  return batch.options.map((o) => (o.id === choice ? 0.9 : 0.05));
}

type Held = {
  batch: DecisionBatch;
  prompt: DecisionPrompt;
  onItem: (index: number, probabilities: number[]) => void;
  signal?: AbortSignal;
  next: number;
  done: () => void;
  fail: (error: Error) => void;
};

/** Someone's own decision: not the reader's and not the model's. */
const theirs = (o: ImportOrigin | undefined) => o !== undefined && o.by !== "reader" && o.by !== "model";

/** The draft with every Block shown: a left-out one has its words too. */
function allShown(draft: ImportDraft): ImportDraft {
  const out = draft.blocks.filter((b) => !draftBlockVisible(draft, b)).map((b) => b.id);
  if (out.length === 0) return draft;
  const back = applyImportOps(draft, leaveOutOps(draft, out, false), { by: "model" });
  return back.ok ? back.draft : draft;
}

const noted = (draft: ImportDraft, id: string) =>
  draft.variants.map((v) => {
    const content = draftBlockContent(draft, draft.blocks.find((b) => b.id === id)!, v.key);
    const parts = !content ? [] : "lines" in content ? content.lines : [content.text];
    return parts
      .flatMap(toRuns)
      .filter((r) => r.t === "note")
      .map((r) => r.v.replace(/[\s:]/g, ""))
      .join("");
  });

/**
 * What no answer may change: every letter (labels and colons aside, spaces
 * too), what is left out, and each Kind, speaker (or none) and note that is
 * someone's own.
 */
function view(draft: ImportDraft) {
  const all = allShown(draft);
  // Shown and left out apart; which Block holds a letter is the model's too.
  const letters = (shown: boolean) =>
    draft.variants.map((v) =>
      all.blocks
        .filter((b) => {
          const was = draft.blocks.find((x) => x.id === b.id);
          return was !== undefined && draftBlockVisible(draft, was) === shown;
        })
        .map((b) => (b.content[v.key] ? draftBlockPlainText(all, b, v.key) : ""))
        .join("")
        .replace(/Priester|Starez|[\s:]/g, ""),
    );
  return {
    shown: letters(true),
    leftOut: letters(false),
    own: draft.blocks.flatMap((b) => {
      const o = b.origin as { kind: ImportOrigin; speaker?: ImportOrigin };
      const kind = theirs(o.kind) ? b.kind : "";
      const speaker = theirs(o.speaker) ? (b.speaker ?? "none") : "";
      return kind || speaker ? [{ id: b.id, out: !draftBlockVisible(draft, b), kind, speaker }] : [];
    }),
    // A noted word may move to the part cut off; it keeps its note.
    notes: draft.variants.map((_, i) =>
      draft.blocks
        .filter((b) => theirs((b.origin as { note?: ImportOrigin }).note))
        .map((b) => noted(all, b.id)[i])
        .join(""),
    ),
  };
}

const tick = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => vi.restoreAllMocks());

async function run(seed: number): Promise<void> {
  const pick = random(seed);
  const one = <T>(list: readonly T[]): T => list[pick(list.length)]!;
  let now = 1_000_000;
  // No two steps join by being close in time.
  vi.spyOn(Date, "now").mockImplementation(() => (now += 5000));
  const held: Held[] = [];
  model.runtime = {
    decide: (batch: DecisionBatch, prompt: DecisionPrompt, onItem: Held["onItem"], signal?: AbortSignal) =>
      new Promise<void>((done, fail) => void held.push({ batch, prompt, onItem, signal, next: prompt.first, done, fail })),
    generate: async () => "",
  };
  let imports!: ImportDraftSession;
  type Offers = { unpause: () => void; unchecked: boolean; unsorted?: boolean; stopped?: boolean; checking: boolean };
  let first!: FirstDraft & Offers;
  /** The Block typed into, and what will be in it. */
  let typing: { block: string; key: string; text: string } | null = null;
  react.mount(() => {
    imports = useImportDraft();
    first = useFirstDraft(imports, memory, () => typing?.block ?? null) as FirstDraft & Offers;
  });
  const log: string[] = [];
  const said = () => `seed ${seed}:\n${log.join("\n")}`;

  const n = 4 + pick(4);
  const labelled = [
    () => "Priester: Herr",
    () => (pick(2) === 0 ? "Starez: Herr" : "Starez:  Herr erbarme"),
    () => "Rubrik: dreimal",
    () => "Tropar: Dein Diener",
  ];
  const german = Array.from({ length: n }, (_, i) => `${pick(3) === 0 ? one(labelled)() : "Gebet Nummer"} #${i}`);
  const other = (word: string) => {
    const lines = Array.from({ length: n }, (_, i) => `${word} #${i}`);
    if (pick(2) === 0) lines.splice(pick(n), 0, `${word} extra #${90 + pick(9)}`);
    if (pick(3) === 0) lines.splice(pick(lines.length), 1);
    return lines.join("\n\n");
  };
  imports.start({ source: readText(german.join("\n\n"), { id: "s1" }), origin: "test", variant: DE });
  imports.addLanguage({ source: readText(other("Line"), { id: "s2" }), origin: "test", variant: { lang: "en", variant: "standard" } });
  // The history starts empty: what came before is the draft as it was loaded.
  imports.resume(imports.currentDraft()!, []);
  /** Blocks the model is asked the Kind of, and every text each had. */
  const asked = new Map(firstDraftBatches(imports.currentDraft()!)[0]!.items.map((i) => [i.block, new Set<string>()]));
  /** Their paragraphs. */
  const paragraphs = new Set(imports.currentDraft()!.blocks.filter((b) => asked.has(b.id)).flatMap(draftBlockSegments));
  const seeTexts = () => {
    const d = imports.currentDraft()!;
    for (const b of d.blocks) if (b.content.v1 && draftBlockVisible(d, b)) asked.get(b.id)?.add(draftBlockPlainText(d, b, "v1"));
  };
  seeTexts();
  await first.startIfAvailable();
  await tick();
  log.push(`start: ${german.join(" | ")}`);
  expect(imports.canUndo, `the fixed rules are no step\n${said()}`).toBe(false);

  const past: Array<ReturnType<typeof view>> = [];
  const future: Array<ReturnType<typeof view>> = [];
  let french = false;
  let saving = false;

  /** One step of the user's; a step of the history when the draft moved. */
  const step = (what: string, act: () => void) => {
    const before = view(imports.currentDraft()!);
    const was = imports.currentDraft()!;
    act();
    log.push(what);
    if (imports.currentDraft() === was) return;
    past.push(before);
    future.length = 0;
    seeTexts();
  };
  /** Leaving the field: what was typed goes in, as before any other action. */
  const typed = () => {
    if (!typing) return;
    const { block, key, text } = typing;
    typing = null;
    const d = imports.currentDraft()!;
    const b = d.blocks.find((x) => x.id === block);
    if (!b || !b.content[key] || !draftBlockVisible(d, b)) return;
    const variant = d.variants.find((v) => v.key === key)!;
    step(`typed ${block} ${key} "${text}"`, () => imports.edits.commit(block, { lang: variant.lang, variant: variant.variant }, text));
  };
  const deliver = (count: number) => {
    for (let k = 0; k < count && held.length > 0; k++) {
      const at = pick(held.length);
      const h = held[at]!;
      const can = [imports.canUndo, imports.canRedo];
      const before = view(imports.currentDraft()!);
      if (h.next < h.prompt.first + h.prompt.count) {
        log.push(`answer ${h.batch.kind} ${h.batch.items[h.next]!.block} "${h.batch.items[h.next]!.text}"${h.signal?.aborted ? " (late)" : ""}`);
        h.onItem(h.next, answer(h.batch, h.next));
        h.next += 1;
      }
      if (h.next >= h.prompt.first + h.prompt.count) {
        held.splice(at, 1);
        h.done();
      }
      expect([imports.canUndo, imports.canRedo], `an answer moved the history\n${said()}`).toEqual(can);
      expect(view(imports.currentDraft()!), `an answer changed what is not its\n${said()}`).toEqual(before);
    }
  };
  const visible = () => {
    const d = imports.currentDraft()!;
    return d.blocks.filter((b) => draftBlockVisible(d, b));
  };

  /** Actions in the draft: not behind the Save dialog, and they leave the field first. */
  const out = (act: () => void) => () => {
    if (saving) return;
    typed();
    act();
  };
  const actions: Array<[number, () => void]> = [
    [30, () => deliver(1 + pick(3))],
    [
      10,
      () => {
        if (saving) return;
        if (typing) return typed();
        const d = imports.currentDraft()!;
        // Often the Block whose answer is on its way.
        const waited = held.flatMap((h) => h.batch.items.slice(h.next).map((i) => i.block));
        const blocks = visible().filter((b) => pick(2) === 0 || waited.includes(b.id));
        if (blocks.length === 0) return;
        const b = one(blocks);
        const key = one(Object.keys(b.content));
        const text = draftBlockPlainText(d, b, key);
        // A full stop, another number, or a space more or less.
        const next = [
          `${text}.`,
          text.replace(/#\d+/, `#${pick(9)}`),
          text.includes("  ") ? text.replace("  ", " ") : text.replace(" ", "  "),
        ][pick(3)]!;
        typing = { block: b.id, key, text: next };
        log.push(`types in ${b.id}`);
      },
    ],
    [
      8,
      out(() => {
        if (past.length === 0) return;
        const current = view(imports.currentDraft()!);
        log.push("undo");
        imports.undo();
        expect(view(imports.currentDraft()!), `Undo\n${said()}`).toEqual(past.pop());
        future.push(current);
        seeTexts();
      }),
    ],
    [
      5,
      out(() => {
        const current = view(imports.currentDraft()!);
        log.push("redo");
        expect(imports.redo(), `Redo\n${said()}`).toBe(future.length > 0);
        if (future.length === 0) return;
        expect(view(imports.currentDraft()!), `Redo\n${said()}`).toEqual(future.pop());
        past.push(current);
        seeTexts();
      }),
    ],
    [
      9,
      out(() => {
        const d = imports.currentDraft()!;
        const key = one(d.variants.slice(1)).key;
        const targets = visible().filter((b) => b.content.v1);
        const lines = visible().filter((b) => b.content[key]);
        if (targets.length === 0 || lines.length === 0) return;
        const block = one(targets).id;
        const from = one(lines).id;
        step(`pair ${block} ${key} in order from ${from}`, () => first.pairInOrder({ op: "pairInOrder", block, variant: key, from }));
      }),
    ],
    [
      10,
      out(() => {
        const texts = visible().filter((x) => x.content.v1);
        if (texts.length === 0) return;
        const b = one(texts);
        const what = pick(4);
        if (what === 0) {
          const kind = one(["verse", "heading", "annotation"]);
          step(`kind ${b.id} ${kind}`, () => imports.edits.setKind(b.id, kind));
        } else if (what === 1 && b.kind === "verse") {
          const speaker = b.speaker === undefined ? "deacon" : one(["deacon", null]);
          step(`speaker ${b.id} ${speaker}`, () => imports.edits.setSpeaker(b.id, speaker));
        } else if (what === 2) {
          const end = Math.min(4, draftBlockPlainText(imports.currentDraft()!, b, "v1").length);
          const note = pick(3) > 0;
          step(`note ${b.id} ${note}`, () => void imports.apply([{ op: "setNote", block: b.id, variant: "v1", start: 0, end, note }]));
        } else if (draftDoubtfulPairs(imports.currentDraft()!).length > 0) {
          const doubt = one(draftDoubtfulPairs(imports.currentDraft()!));
          step(`right ${doubt.block}`, () => void imports.apply([{ op: "confirm", block: doubt.block, what: "pair", variant: doubt.variant }]));
        }
      }),
    ],
    [
      4,
      out(() => {
        const texts = visible().filter((x) => x.content.v1);
        if (texts.length === 0) return;
        const b = one(texts);
        const d = imports.currentDraft()!;
        if (pick(2) === 0) {
          const text = draftBlockPlainText(d, b, "v1");
          const at = text.indexOf(" ", pick(text.length));
          if (at < 1) return;
          const lower = `b${d.nextBlock}`;
          step(`split ${b.id} at ${at}`, () => {
            // A part cut off an unsorted Block is sorted too; off a sorted one it keeps the Kind.
            if (imports.apply([{ op: "split", block: b.id, variant: "v1", at }]) && asked.has(b.id) && b.origin.kind.by === "reader") {
              const cut = imports.currentDraft()!.blocks.find((x) => x.id === lower)!;
              if (draftBlockSegments(cut).some((part) => paragraphs.has(part))) asked.set(lower, new Set());
            }
          });
        } else if (b !== texts.at(-1) && b.id !== d.blocks.at(-1)!.id) {
          step(`merge ${b.id}`, () => void imports.apply([{ op: "merge", block: b.id }]));
        }
      }),
    ],
    [
      3,
      out(() => {
        const d = imports.currentDraft()!;
        const gone = d.blocks.filter((b) => !draftBlockVisible(d, b));
        const shown = visible();
        if (gone.length > 0) step("restore", () => void imports.apply(leaveOutOps(d, [gone[0]!.id], false)));
        else if (shown.length > 3) {
          const b = one(shown);
          step(`leave out ${b.id}`, () => imports.edits.remove(b.id));
        }
      }),
    ],
    [
      4,
      () => {
        typed();
        log.push(saving ? "Save cancelled" : "Save opened");
        if (saving) first.unpause();
        else first.pause();
        saving = !saving;
      },
    ],
    [
      4,
      () => {
        // Stop is in the line of a sorting that runs.
        if (saving || !first.progress) return;
        log.push("Stop");
        first.stop();
      },
    ],
    [
      6,
      () => {
        if (saving || !first.stopped) return;
        log.push("Continue");
        first.resume();
      },
    ],
    [
      3,
      () => {
        if (held.length === 0) return;
        log.push("the model fails");
        held.splice(pick(held.length), 1)[0]!.fail(new Error("broke"));
      },
    ],
    [
      5,
      () => {
        if (saving || !first.error) return;
        const retry = pick(2) === 0;
        log.push(retry ? "Try again" : "✕ on the error");
        if (retry) first.resume();
        else first.dismissError();
      },
    ],
    [
      3,
      out(() => {
        if (french) return;
        french = true;
        step("add French", () => {
          imports.addLanguage({ source: readText(other("Ligne"), { id: imports.newSourceId() }), origin: "test", variant: { lang: "fr", variant: "standard" } });
        });
        void first.startIfAvailable({ only: ["pair"] });
      }),
    ],
  ];
  /** What the app shows of the work left, against what is left and what asks. */
  const offered = () => {
    const state = `${JSON.stringify({ progress: first.progress, error: first.error, stopped: first.stopped, checking: first.checking, unsorted: first.unsorted, unchecked: first.unchecked, held: held.length, saving })}`;
    if (first.checking) expect(!first.progress && !first.error && !saving && held.length > 0, `"Checking pairs…" with nothing asking ${state}\n${said()}`).toBe(true);
    if ((first.unsorted || first.unchecked) && !saving && !typing && held.length === 0) {
      expect(Boolean(first.error || first.stopped), `open and no way on ${state}\n${said()}`).toBe(true);
    }
  };
  const weighted = actions.flatMap(([weight, act]) => Array<() => void>(weight).fill(act));

  for (let i = 0; i < STEPS; i++) {
    one(weighted)();
    await tick();
    offered();
  }

  // Everything goes on, as far as the app offers it, and every answer comes in.
  typed();
  if (saving) first.unpause();
  saving = false;
  await tick();
  for (let i = 0; i < 300; i++) {
    if (first.stopped) {
      log.push("Continue");
      first.resume();
    } else if (first.error) {
      log.push("Try again");
      first.resume();
    }
    await tick();
    offered();
    if (held.length === 0 && !first.stopped && !first.error) break;
    deliver(100);
  }
  log.push("all answers in");
  await tick();

  const left = [held.length, first.progress, first.unsorted ?? false, first.unchecked, first.stopped ?? false, first.checking, first.error];
  expect(left, `left open\n${said()}`).toEqual([0, null, false, false, false, false, null]);
  const draft = imports.currentDraft()!;
  // What the model is asked about at all: a label or a heading of the Reader's is not.
  const askable = new Set(firstDraftBatches(draft)[0]!.items.map((i) => i.block));
  for (const b of draft.blocks) {
    if (!draftBlockVisible(draft, b)) continue;
    const text = b.content.v1 ? draftBlockPlainText(draft, b, "v1") : "";
    for (const v of draft.variants.slice(1)) {
      // Pairs the user picked or called right are theirs.
      if (!b.content.v1 || !b.content[v.key] || b.origin.paired?.includes(v.key)) continue;
      const words = draftBlockPlainText(draft, b, v.key);
      const marked = draftDoubtfulPairs({ ...draft, blocks: [b] }).some((p) => p.variant === v.key);
      const stored = (t: string) => JSON.stringify(t.replace(/\s+/g, " ").trim());
      const right = (draft as { right?: string[] }).right?.some((r) => r.includes(stored(text)) && r.includes(stored(words)));
      expect(marked, `the mark of ${b.id} "${text}" / "${words}"\n${said()}`).toBe(!right && differ(text, words));
    }
    const texts = asked.get(b.id);
    const o = b.origin as { kind: ImportOrigin; speaker?: ImportOrigin };
    // A speaker of someone's own leaves no room for the model's Kind.
    if (!texts || !b.content.v1 || theirs(o.kind) || theirs(o.speaker)) continue;
    if (o.kind.by !== "model" && !askable.has(b.id)) continue;
    expect(o.kind.by, `the Kind of ${b.id} "${text}" was never set\n${said()}`).toBe("model");
    if (![...texts].some((t) => /^(Starez|Rubrik|Tropar):/.test(t))) {
      // The stand-in reads a paragraph as one line.
      expect([...texts].map((t) => kindOf(t.replace(/\s+/g, " ").trim())), `the Kind of ${b.id} "${text}"\n${said()}`).toContain(b.kind);
    }
  }

  // Undo takes back the user's steps, those and no more.
  while (past.length > 0) {
    expect(imports.undo(), `Undo to the start\n${said()}`).toBe(true);
    await tick();
    expect(view(imports.currentDraft()!), `Undo to the start\n${said()}`).toEqual(past.pop());
  }
  expect(imports.canUndo, `a step that is not the user's\n${said()}`).toBe(false);
}

describe("answers that come late", () => {
  // Keep long runs within the same per-test timeout as the default sample.
  for (let from = Number(process.env.FROM ?? 0); from < SEEDS; from += 1500) {
    const end = Math.min(from + 1500, SEEDS);
    it(`hold while what they are about stands (seeds ${from} to ${end - 1})`, async () => {
      for (let seed = from; seed < end; seed++) await run(seed);
    }, 600_000);
  }
});
