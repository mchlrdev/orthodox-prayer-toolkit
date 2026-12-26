/**
 * The Import draft against a plain model: seeded random sequences of the
 * editor's operations (type, Enter, merge, ⌘Enter, leave out, restore, move,
 * kind, speaker), a second and third language added and removed, the sorting's
 * answers arriving late, pairing and parting by hand, confirming, Undo and Redo. After every step the draft is the
 * model: each Block's text in each language, its kind, speaker and id, and the scan's words still marked.
 */
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  applyImportOps,
  decisionStep,
  draftBlockPlainText,
  draftBlockSegments,
  draftBlockVisible,
  draftUncertainWords,
  firstDraftBatches,
  leaveOutOps,
  readText,
  speakerForLabel,
  type DecisionBatch,
  type DecisionItem,
  type ImportDraft,
  type Source,
} from "@orthodox-prayer-toolkit/core";
import { random, react } from "./reactShim";

vi.mock("react", async () => ({ ...(await import("./reactShim")).react }));

import { pairItems, pairOps, pairVariants } from "../src/importDraft/editorOps";
import { about, noQuestions, take } from "../src/builtInModel/questions";
import { useImportDraft, type ImportDraftSession } from "../src/importDraft/useImportDraft";

const SEEDS = Number(process.env.SEEDS ?? 1000);
const STEPS = 60;

const GERMAN = [
  "Psalm 50",
  "Priester: Friede sei mit euch allen.",
  "Herr, erbarme dich unser.",
  "Chor: Und mit deinem Geiste.",
  "Ehre sei dem Vater, und dem Sohne.",
  "Gib uns Frieden heute.",
].join("\n\n");
const OTHER: Record<string, string[]> = {
  en: ["Psalm fifty", "Peace be with you all.", "Lord, have mercy on us.", "And with thy spirit.", "Glory to the Father and Son.", "Give us peace today.", "One line more here."],
  fr: ["Psaume cinquante", "Paix à vous tous.", "Seigneur, aie pitié.", "Et avec ton esprit.", "Gloire au Père et au Fils."],
};

type Block = {
  id: string;
  kind: string;
  /** Who decided the kind, and the speaker. */
  by: string;
  speaker?: string;
  speakerBy?: string;
  /** The user brought the Block back. */
  shownBy?: string;
  out: boolean;
  /** Variants with a note on a part. */
  noted: string[];
  /** Variants whose pair the user chose. */
  paired: string[];
  text: Record<string, string>;
};
/** `checked`: the scan words the user said are right. */
/** `doubted`: the pairs the sorting marked, by what they read. */
type State = { variants: string[]; blocks: Block[]; checked: string[]; doubted: string[] };

/** A scan: each paragraph ends in a word of its own that the recognition was unsure of. */
const UNSURE = /q\w+?x/g;
function scan(paragraphs: string[], id: string): Source {
  const source = readText(paragraphs.map((p, i) => `${p} q${id}n${i}x`).join("\n\n"), { id });
  for (const segment of source.segments) {
    const at = segment.text.search(/q\w+?x$/);
    segment.uncertain = [{ start: at, end: segment.text.length }];
  }
  return source;
}

/** A Kind the user gave, else nothing. */
const ofUser = (by: string, kind: string) => (by === "reader" || by === "model" ? "" : kind);

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const join = (...parts: Array<string | undefined>) => oneLine(parts.filter((p) => p !== undefined).join(" "));
const clone = <T>(value: T): T => structuredClone(value);

/** What the model and the draft both say. A left-out Block's words are compared when it is back. */
const view = (variants: string[], blocks: Array<Pick<Block, "id" | "kind" | "speaker" | "out" | "text">>) => ({
  variants,
  blocks: blocks.map((b) => [
    b.id,
    b.kind,
    b.speaker ?? "",
    ...variants.flatMap((v) => (b.text[v] === undefined ? [] : [b.out ? v : `${v}:${b.text[v]}`])),
    b.out ? "left out" : "",
  ]),
});

const ofDraft = (draft: ImportDraft) =>
  view(
    draft.variants.map((v) => v.key),
    draft.blocks.map((b) => ({
      id: b.id,
      kind: b.kind,
      speaker: b.speaker,
      out: !draftBlockVisible(draft, b),
      text: Object.fromEntries(Object.keys(b.content).map((v) => [v, oneLine(draftBlockPlainText(draft, b, v))])),
    })),
  );

/** `asked`: the content the draft, and the model, had when the question was asked. */
type Question = { batch: DecisionBatch; item: DecisionItem; asked: string; words: string | undefined; kind: string };

/** One run; the log says how to read a failure. */
async function run(seed: number) {
  const pick = random(seed);
  const one = <T>(list: readonly T[]): T => list[pick(list.length)]!;
  let imports!: ImportDraftSession;
  react.mount(() => {
    imports = useImportDraft();
  });
  imports.start({ source: scan(GERMAN.split("\n\n"), "s1"), origin: "test", variant: { lang: "de", variant: "standard" } });

  const start = imports.currentDraft()!;
  let state: State = {
    variants: ["v1"],
    checked: [],
    doubted: [],
    blocks: start.blocks.map((b) => ({
      id: b.id,
      kind: b.kind,
      by: "reader",
      out: false,
      noted: [],
      paired: [],
      text: { v1: oneLine(draftBlockPlainText(start, b, "v1")) },
    })),
  };
  let next = start.nextBlock;
  const past: State[] = [];
  const future: State[] = [];
  let typing: string | null = null;
  const log: string[] = [];
  const questions: Question[] = [];
  let typed = 0;

  /** One step of the draft's history: none when nothing changed, typing in one cell joins. */
  const change = (edit: (s: State) => void, key: string | null = null) => {
    const after = clone(state);
    edit(after);
    // By content: the order of a Block's languages is nothing the draft changes.
    if (isDeepStrictEqual(after, state)) return;
    if (!(key !== null && key === typing && past.length > 0)) past.push(state);
    future.length = 0;
    typing = key;
    state = after;
  };

  const visible = () => state.blocks.filter((b) => !b.out);
  const at = (s: State, id: string) => s.blocks.findIndex((b) => b.id === id);
  const neighbour = (s: State, index: number, dir: 1 | -1) => {
    for (let i = index + dir; i >= 0 && i < s.blocks.length; i += dir) if (!s.blocks[i]!.out) return i;
    return -1;
  };
  const column = (key: string) => {
    const v = imports.currentDraft()!.variants.find((x) => x.key === key)!;
    return { lang: v.lang, variant: v.variant };
  };
  /** A cell with words to cut in two. */
  const cell = () => {
    const cells = visible().flatMap((b) =>
      Object.keys(b.text)
        .filter((v) => b.text[v]!.includes(" "))
        .map((v) => ({ id: b.id, v })),
    );
    if (cells.length === 0) return null;
    const { id, v } = one(cells);
    const draft = imports.currentDraft()!;
    const text = draftBlockPlainText(draft, draft.blocks.find((b) => b.id === id)!, v);
    const spaces = [...text.matchAll(/\s+/g)].map((m) => m.index!).filter((i) => i > 0 && i < text.trimEnd().length);
    if (spaces.length === 0) return null;
    const offset = one(spaces);
    return { id, v, text, offset, upper: oneLine(text.slice(0, offset)), lower: oneLine(text.slice(offset)) };
  };
  /** The model's split: the new Block is returned. */
  const splitIn = (s: State, id: string, v: string, upper: string, lower: string, fresh = next): Block => {
    const index = at(s, id);
    const block = s.blocks[index]!;
    block.text[v] = upper;
    block.noted = block.noted.filter((x) => x !== v);
    const added: Block = { id: `b${fresh}`, kind: block.kind, by: block.by, out: false, ...(block.shownBy ? { shownBy: block.shownBy } : {}), noted: [], paired: [], text: { [v]: lower } };
    s.blocks.splice(index + 1, 0, added);
    return added;
  };
  const part = (s: State, index: number, v: string) => {
    const kept = s.blocks[index]!;
    const lone: Block = { ...clone(kept), id: `b${next}`, noted: kept.noted.filter((x) => x === v), paired: kept.paired.filter((x) => x !== v), text: { [v]: kept.text[v]! } };
    delete kept.text[v];
    kept.noted = kept.noted.filter((x) => x !== v);
    kept.paired = kept.paired.filter((x) => x !== v);
    s.blocks.splice(index + 1, 0, lone);
  };
  const setKind = (block: Block, kind: string, by: string) => {
    block.kind = kind;
    block.by = by;
    // "No speaker" stays someone's decision.
    if (kind !== "verse" && block.speaker !== undefined) {
      delete block.speaker;
      delete block.speakerBy;
    }
  };

  const operations: Array<[number, () => void]> = [
    [
      // Typing, also into an empty cell of another language.
      8,
      () => {
        if (visible().length === 0) return;
        const { id } = one(visible());
        const v = one(state.variants);
        const words = `neu ${++typed} wort`;
        log.push(`type ${id} ${v} "${words}"`);
        imports.edits.commit(id, column(v), words);
        change((s) => {
          const block = s.blocks[at(s, id)]!;
          block.text[v] = words;
          block.noted = block.noted.filter((x) => x !== v);
        }, `${id} ${v}`);
      },
    ],
    [
      10,
      () => {
        const c = cell();
        if (!c) return;
        log.push(`Enter ${c.id} ${c.v} at ${c.offset}`);
        const made = imports.edits.split(c.id, column(c.v), { content: c.text, start: c.offset, end: c.offset });
        expect(made, "Enter's new Block").toBe(`b${next}`);
        change((s) => void splitIn(s, c.id, c.v, c.upper, c.lower));
        next += 1;
      },
    ],
    [
      8,
      () => {
        if (visible().length === 0) return;
        const { id } = one(visible());
        const v = one(state.variants);
        const dir = one([-1, 1] as const);
        const self = at(state, id);
        const other = neighbour(state, self, dir);
        const draft = imports.currentDraft()!;
        const current = draftBlockPlainText(draft, draft.blocks.find((b) => b.id === id)!, v);
        // An empty cell of a missing language is committed as it is: nothing.
        if (state.blocks[self]!.text[v] === undefined) return;
        log.push(`join ${id} ${v} ${dir < 0 ? "backward" : "forward"}`);
        imports.edits.join(id, column(v), dir < 0 ? "backward" : "forward", current);
        if (other < 0) return;
        change((s) => {
          const [first, second] = [Math.min(self, other), Math.max(self, other)];
          const upper = s.blocks[first]!;
          const lower = s.blocks[second]!;
          const kept = s.blocks[self]!;
          const gone = s.blocks[other]!;
          const speaker = kept.speaker ?? (gone.kind === kept.kind ? gone.speaker : undefined);
          const speakerBy =
            speaker === undefined
              ? [kept.speakerBy, gone.speakerBy].find((by) => by === "human")
              : kept.speaker !== undefined
                ? kept.speakerBy
                : gone.speakerBy;
          const text: Record<string, string> = {};
          for (const key of s.variants) {
            if (upper.text[key] !== undefined || lower.text[key] !== undefined) text[key] = join(upper.text[key], lower.text[key]);
          }
          const noted = [...new Set([...kept.noted.filter((x) => x !== v), ...gone.noted])];
          const { speaker: _s, speakerBy: _b, ...base } = kept;
          const paired = [...new Set([...kept.paired, ...gone.paired])];
          const shownBy = kept.shownBy ?? gone.shownBy;
          const merged: Block = { ...base, ...(speaker !== undefined ? { speaker } : {}), ...(speakerBy ? { speakerBy } : {}), ...(shownBy ? { shownBy } : {}), text, noted, paired };
          s.blocks.splice(first, second - first + 1, merged, ...s.blocks.slice(first + 1, second));
        });
      },
    ],
    [
      4,
      () => {
        const c = cell();
        if (!c) return;
        const below = neighbour(state, at(state, c.id), 1);
        log.push(`⌘Enter ${c.id} ${c.v} at ${c.offset}`);
        const to = imports.edits.spill(c.id, column(c.v), { content: c.text, start: c.offset, end: c.offset });
        expect(to, "where ⌘Enter goes").toBe(below < 0 ? null : state.blocks[below]!.id);
        if (below < 0) return;
        const target = state.blocks[below]!.id;
        change((s) => {
          const added = splitIn(s, c.id, c.v, c.upper, c.lower);
          const from = at(s, added.id);
          const into = at(s, target);
          const kept = s.blocks[into]!;
          kept.text[c.v] = join(c.lower, kept.text[c.v]);
          s.blocks.splice(from, into - from + 1, kept, ...s.blocks.slice(from + 1, into));
        });
        next += 1;
      },
    ],
    [
      5,
      () => {
        if (visible().length < 2) return;
        const { id } = one(visible());
        const draft = imports.currentDraft()!;
        const sourced = draftBlockSegments(draft.blocks.find((b) => b.id === id)!).length > 0;
        log.push(`leave out ${id}`);
        imports.edits.remove(id);
        change((s) => {
          if (sourced) s.blocks[at(s, id)]!.out = true;
          else s.blocks.splice(at(s, id), 1);
        });
      },
    ],
    [
      5,
      () => {
        const out = state.blocks.filter((b) => b.out);
        if (out.length === 0) return;
        const { id } = one(out);
        log.push(`restore ${id}`);
        imports.apply(leaveOutOps(imports.currentDraft()!, [id], false));
        change((s) => {
          const block = s.blocks[at(s, id)]!;
          block.out = false;
          block.shownBy = "human";
        });
      },
    ],
    [
      3,
      () => {
        if (visible().length === 0) return;
        const { id } = one(visible());
        const dir = one([-1, 1] as const);
        const to = neighbour(state, at(state, id), dir);
        log.push(`move ${id} ${dir}`);
        imports.edits.move(id, dir);
        if (to < 0) return;
        change((s) => {
          const [moved] = s.blocks.splice(at(s, id), 1);
          s.blocks.splice(to, 0, moved!);
        });
      },
    ],
    [
      3,
      () => {
        if (visible().length === 0) return;
        const { id } = one(visible());
        const kind = one(["verse", "heading", "annotation"]);
        log.push(`kind ${id} ${kind}`);
        imports.edits.setKind(id, kind);
        change((s) => setKind(s.blocks[at(s, id)]!, kind, "human"));
      },
    ],
    [
      3,
      () => {
        if (visible().length === 0) return;
        const { id } = one(visible());
        const speaker = one(["priest", "choir", null]);
        log.push(`speaker ${id} ${speaker}`);
        imports.edits.setSpeaker(id, speaker);
        change((s) => {
          const block = s.blocks[at(s, id)]!;
          if (speaker === null) {
            delete block.speaker;
            block.speakerBy = "human";
          } else if (block.kind === "verse") {
            block.speaker = speaker;
            block.speakerBy = "human";
          }
        });
      },
    ],
    [
      5,
      () => {
        if (state.variants.length > 2) return;
        const draft = imports.currentDraft()!;
        const lang = one(["en", "fr"].filter((l) => !draft.variants.some((v) => v.lang === l)));
        const paragraphs = OTHER[lang]!.slice(0, 2 + pick(OTHER[lang]!.length - 1));
        const source = scan(paragraphs, imports.newSourceId());
        log.push(`add ${lang}, ${paragraphs.length} paragraphs`);
        expect(imports.addLanguage({ source, origin: "test", variant: { lang, variant: "standard" } })).toBe(true);
        const v = imports.currentDraft()!.variants.at(-1)!.key;
        change((s) => {
          s.variants.push(v);
          const open = s.blocks.filter((b) => !b.out);
          source.segments.forEach(({ text }, i) => {
            if (i < open.length) open[i]!.text[v] = text;
            else s.blocks.push({ id: `b${next + i}`, kind: "verse", by: "reader", out: false, noted: [], paired: [], text: { [v]: text } });
          });
        });
        next += paragraphs.length;
      },
    ],
    [
      2,
      () => {
        if (state.variants.length < 2) return;
        const v = one(state.variants.slice(1));
        log.push(`remove language ${v}`);
        imports.apply([{ op: "removeVariant", variant: v }]);
        change((s) => {
          s.variants = s.variants.filter((x) => x !== v);
          for (const b of s.blocks) {
            delete b.text[v];
            b.paired = b.paired.filter((x) => x !== v);
          }
          s.blocks = s.blocks.filter((b) => Object.keys(b.text).length > 0);
        });
      },
    ],
    [
      // "Unpair", of any of a Block's languages.
      4,
      () => {
        const many = visible().filter((b) => Object.keys(b.text).length > 1);
        if (many.length === 0) return;
        const { id, text } = one(many);
        const v = one(Object.keys(text));
        log.push(`unpair ${id} ${v}`);
        expect(imports.apply([{ op: "unpairVariant", block: id, variant: v }])).toBe(true);
        change((s) => part(s, at(s, id), v));
        next += 1;
      },
    ],
    [
      // An entry of a Block's menus: what stands there gives way to it.
      5,
      () => {
        const draft = imports.currentDraft()!;
        const items = draft.blocks
          .filter((b) => draftBlockVisible(draft, b))
          .flatMap((b) => draft.variants.flatMap((v) => (pairVariants(draft, b).includes(v.key) || b.content.v1 ? pairItems(draft, b, v.key) : [])));
        if (items.length === 0) return;
        const item = one(items);
        log.push(`pair ${item.block} ${item.variant} from ${item.from}`);
        expect(imports.apply(pairOps(draft, item))).toBe(true);
        change((s) => {
          const v = item.variant;
          const target = s.blocks[at(s, item.block)]!;
          if (target.text[v] !== undefined) {
            const above = at(s, item.from) > at(s, item.block);
            part(s, at(s, item.block), v);
            if (above) s.blocks.splice(at(s, item.block), 2, s.blocks[at(s, item.block) + 1]!, target);
            next += 1;
          }
          const source = s.blocks[at(s, item.from)]!;
          target.text[v] = source.text[v]!;
          if (source.noted.includes(v)) target.noted.push(v);
          if (!target.paired.includes(v)) target.paired.push(v);
          delete source.text[v];
          source.noted = source.noted.filter((x) => x !== v);
          source.paired = source.paired.filter((x) => x !== v);
          if (Object.keys(source.text).length === 0) s.blocks.splice(s.blocks.indexOf(source), 1);
        });
      },
    ],
    [
      // "Pair in order from here on": the first language stays, no word of any is lost, and the model follows the draft.
      4,
      () => {
        const draft = imports.currentDraft()!;
        const lines = (v: string) => draft.blocks.filter((b) => draftBlockVisible(draft, b) && b.content[v]);
        const offers = draft.blocks.filter((b) => draftBlockVisible(draft, b)).flatMap((b) =>
          draft.variants.slice(1).flatMap((v) => (b.content.v1 ? lines(v.key).map((line) => ({ block: b.id, variant: v.key, from: line.id })) : [])),
        );
        if (offers.length === 0) return;
        const offer = one(offers);
        log.push(`from ${offer.block} on ${offer.variant} takes ${offer.from}'s`);
        expect(imports.apply([{ op: "pairInOrder", ...offer }])).toBe(true);
        const now = imports.currentDraft()!;
        change((s) => {
          const words = (blocks: Block[], v: string) => blocks.flatMap((b) => (b.text[v] === undefined ? [] : [b.text[v]!])).sort();
          const before = clone(s.blocks);
          s.blocks = now.blocks.map((b) => {
            const was = before.find((x) => x.id === b.id);
            const text = Object.fromEntries(Object.keys(b.content).map((v) => [v, was?.out ? was.text[v]! : oneLine(draftBlockPlainText(now, b, v))]));
            if (!was) return { id: b.id, kind: "verse", by: "reader", out: false, noted: [], paired: [], text };
            const noted = was.noted.filter((v) => v !== offer.variant);
            if (b.content[offer.variant]?.some((span) => "text" in span && span.note)) noted.push(offer.variant);
            return { ...was, text, noted, paired: b.origin.paired ?? [] };
          });
          for (const v of s.variants) expect(words(s.blocks, v), `the lines in ${v}`).toEqual(words(before, v));
          const first = (blocks: Block[]) => blocks.filter((b) => b.text.v1 !== undefined).map((b) => `${b.id}:${b.text.v1}`);
          expect(first(s.blocks), "the first language").toEqual(first(before));
        });
        next = now.nextBlock;
      },
    ],
    [
      // The Kind, or the speaker, is right as it is.
      3,
      () => {
        if (visible().length === 0) return;
        const block = one(visible());
        const what = block.speaker === undefined ? "kind" : one(["kind", "speaker"] as const);
        log.push(`confirm ${what} of ${block.id}`);
        imports.apply([{ op: "confirm", block: block.id, what }]);
        change((s) => void (s.blocks[at(s, block.id)]![what === "kind" ? "by" : "speakerBy"] = "human"));
      },
    ],
    [
      // Words of one language of a Block were read right: all of them, or one.
      5,
      () => {
        const draft = imports.currentDraft()!;
        const marked = draft.blocks
          .filter((b) => draftBlockVisible(draft, b))
          .flatMap((b) => draft.variants.map((v) => draftUncertainWords(draft, b, v.key)).filter((w) => w.length > 0));
        if (marked.length === 0) return;
        const words = one(marked);
        const chosen = pick(2) === 0 ? words : [one(words)];
        const texts = chosen.map((w) => draft.sources.flatMap((x) => x.segments).find((x) => x.id === w.segment)!.text.match(UNSURE)![0]);
        log.push(`confirm ${texts.join(" ")}`);
        imports.apply([{ op: "confirmWords", words: chosen.map((w) => w.word) }]);
        change((s) => void s.checked.push(...texts));
      },
    ],
    [
      // The sorting asks; its answer comes later.
      6,
      () => {
        const draft = imports.currentDraft()!;
        const only = state.variants.length > 1 && pick(2) === 0 ? one(state.variants.slice(1)) : undefined;
        const batches = firstDraftBatches(draft, only).filter((b) => b.items.length > 0);
        if (batches.length === 0) return;
        const batch = one(batches);
        const item = one(batch.items);
        log.push(`sorting asks ${batch.kind} about ${item.block}`);
        const block = state.blocks[at(state, item.block)]!;
        questions.push({ batch, item, asked: about(draft, batch, item), words: block.text.v1, kind: ofUser(block.by, block.kind) });
      },
    ],
    [
      8,
      () => {
        if (questions.length === 0) return;
        const [{ batch, item, asked, words, kind }] = questions.splice(pick(questions.length), 1) as [Question];
        const choice = one(batch.options).id;
        const probabilities = batch.options.map((o) => (o.id === choice ? 1 : 0));
        const change = take(noQuestions(), imports.currentDraft()!, { batch, item, asked, probabilities, typing: null });
        const before = imports.currentDraft()!;
        log.push(`sorting answers ${batch.kind} ${choice} about ${item.block}`);
        if (change) imports.amend(change);
        // The model's answer is part of every state it holds for, and no step.
        const free = (by: string | undefined) => by === undefined || by === "reader" || by === "model";
        const v = batch.variant;
        if (batch.kind === "pair") {
          if (choice !== "different") return;
          for (const s of [state, ...past, ...future]) if (!s.doubted.includes(asked)) s.doubted.push(asked);
          return;
        }
        if (words === undefined) return;
        /** One id for the Block cut off, in every state. */
        const lower = next;
        let cut = false;
        for (const s of [state, ...past, ...future]) {
          const index = at(s, item.block);
          const block = s.blocks[index];
          if (!block || block.text.v1 !== words) continue;
          if (batch.kind === "role") {
            if (!free(block.by)) continue;
            if (choice === "exclude") {
              if (free(block.speakerBy) && !block.shownBy) block.out = true;
            } else if (choice === "verse" || block.speaker === undefined || free(block.speakerBy)) setKind(block, choice, "model");
            continue;
          }
          if (ofUser(block.by, block.kind) !== kind) continue;
          const { label } = item.prefix!;
          const text = block.text[v]!;
          const now = before.blocks.find((b) => b.id === item.block);
          // A line break inside the label (two Blocks joined) is no longer that label.
          const read = s === state && now ? draftBlockPlainText(before, now, v) : text;
          if (choice === "text" || !read.startsWith(`${label}:`)) continue;
          const rest = oneLine(text.slice(label.length + 1));
          if (choice === "heading") {
            if (!free(block.by) || !free(block.speakerBy) || !rest) continue;
            const added = splitIn(s, item.block, v, label, rest, lower);
            setKind(s.blocks[index]!, "heading", "model");
            setKind(added, "verse", "model");
            cut = true;
          } else if (choice === "note") {
            if (block.kind !== "verse" && !free(block.by)) continue;
            if (block.kind !== "verse") setKind(block, "verse", "model");
            if (!block.noted.includes(v)) block.noted.push(v);
          } else {
            const speaker = speakerForLabel(label);
            if (kind && kind !== "verse") continue;
            if (!free(block.speakerBy) || !speaker || !rest) continue;
            if (block.kind !== "verse") setKind(block, "verse", "model");
            block.text[v] = rest;
            block.speaker = speaker;
            block.speakerBy = "model";
          }
        }
        if (cut) next += 1;
      },
    ],
    [
      8,
      () => {
        log.push("undo");
        expect(imports.undo()).toBe(past.length > 0);
        if (past.length === 0) return;
        future.unshift(state);
            state = past.pop()!;
        typing = null;
      },
    ],
    [
      5,
      () => {
        log.push("redo");
        expect(imports.redo()).toBe(future.length > 0);
        if (future.length === 0) return;
        past.push(state);
            state = future.shift()!;
        typing = null;
      },
    ],
  ];
  const weighted = operations.flatMap(([weight, op]) => Array<() => void>(weight).fill(op));

  for (let step = 0; step < STEPS; step++) {
    const said = () => `seed ${seed}, step ${step}:\n${log.join("\n")}`;
    try {
      one(weighted)();
      await Promise.resolve();
      const draft = imports.currentDraft()!;
      expect(ofDraft(draft)).toEqual(view(state.variants, state.blocks));
      // Marked is every unsure word that stands in the text and was not confirmed.
      for (const block of visible()) {
        const shown = draft.blocks.find((b) => b.id === block.id)!;
        for (const v of state.variants) {
          const plain = draftBlockPlainText(draft, shown, v);
          expect(draftUncertainWords(draft, shown, v).map((w) => plain.slice(w.start, w.end)), `marked in ${block.id} ${v}`).toEqual(
            (block.text[v]?.match(UNSURE) ?? []).filter((word) => !state.checked.includes(word)),
          );
        }
      }
      expect(draft.nextBlock, "the next id").toBe(next);
      expect(imports.prayer!.structure.map((b) => b.id), "the preview").toEqual(visible().map((b) => b.id));
      // Every op the draft takes must be one it can write out.
      expect(applyImportOps(draft, []).ok).toBe(true);
    } catch (error) {
      (error as Error).message = `${said()}\n${(error as Error).message}`;
      throw error;
    }
  }
}

describe("the Import draft against a plain model", () => {
  it(`holds over ${SEEDS} random runs`, async () => {
    for (let seed = 0; seed < SEEDS; seed++) await run(seed);
  }, 600_000);
});
