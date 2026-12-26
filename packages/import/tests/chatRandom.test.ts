/**
 * The chat against a plain model: seeded random sequences of instructions, the
 * user's own edits (the editor's operations, also while an answer is on its
 * way), another Prayer or language, a third language, a new import and Stop.
 * After each instruction every Block reads in every language exactly as the
 * model says, so an answer that did nothing has to be one the model expects to
 * do nothing. The stand-in model picks Blocks at random where it is asked.
 */
import { describe, expect, it, vi } from "vitest";
import {
  applyImportOps,
  draftBlockPlainText,
  draftBlockVisible,
  leaveOutOps,
  readText,
  type ImportDraft,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";

/** The hooks of the two parts under test, without a renderer. */
const react = await vi.hoisted(async () => (await import("./reactShim")).react);
vi.mock("react", () => react);

let runtime: DecisionRuntime;
vi.mock("../src/builtInModel/useFirstDraft", () => ({ availableRuntime: async () => runtime }));

import { useImportDraft, type ImportDraftSession } from "../src/importDraft/useImportDraft";
import { useChat, type Chat, type ChatMessage } from "../src/builtInModel/useChat";
import { applyImportStep, editLibraryPrayers, type PrayerEditRequest } from "../src/builtInModel/chatTools";
import type { ChatHost, ChatOverrides } from "../src/builtInModel/chatHost";
import type { DecisionRuntime } from "../src/builtInModel/decisionRuntime";
import { segmentIndex, sourceParts } from "../src/importDraft/sourceView";
import { random } from "./reactShim";

const SEEDS = Number(process.env.SEEDS ?? 80);
const STEPS = 60;

const GERMAN = "Gebet\n\nHerr, erbarme dich.\n\nAmen.\n\nEhre sei dem Vater, und dem Sohne.\n\nGib uns Frieden heute.\n\n☦\n\nPsalm 3, Vers a … !";
const OTHERS: Record<string, string> = {
  en: "Prayer\n\nLord, have mercy.\n\nAmen.\n\nGlory to the Father, and to the Son.\n\nGive us peace today.\n\n☦\n\nPsalm 3, verse a … !",
  fr: "Prière\n\nSeigneur, aie pitié.\n\nAmen.\n\nGloire au Père, et au Fils.\n\nDonne-nous la paix.\n\n☦\n\nPsaume 3, verset a … !",
};
/** One word of each language and another for it, and back. */
const WORDS = [
  ["Frieden", "Ruhe"],
  ["peace", "rest"],
  ["paix", "trêve"],
].flatMap(([a, b]) => [
  [a!, b!],
  [b!, a!],
]);
const SPEAKERS = [
  ["Leser", "reader"],
  ["Priester", "priest"],
  ["Chor", "choir"],
] as const;
const APPEND = "Schreibe am Ende von jedem Abschnitt noch ein Wort dazu";

const prayer = (name: string): Prayer => ({
  id: name,
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: name, license: "unknown", source: "test" }],
  structure: ["Herr, erbarme dich.", "Amen.", "Gib uns Frieden."].map((text, i) => ({
    id: `b${i + 1}`,
    kind: "verse",
    translations: [{ lang: "de", variant: "standard", text }],
  })),
});

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** An import as the user reads it: every Block in every language. */
type View = {
  titles: Record<string, string>;
  blocks: Array<{ id: string; visible: boolean; kind: string; speaker: string; text: Record<string, string> }>;
};

/** A left-out Block reads as it would when brought back. */
const view = (draft: ImportDraft): View => ({
  titles: Object.fromEntries(draft.variants.map((v) => [v.key, v.title])),
  blocks: draft.blocks.map((b) => {
    const visible = draftBlockVisible(draft, b);
    const back = visible ? null : applyImportOps(draft, leaveOutOps(draft, [b.id], false));
    const whole = back?.ok ? back.draft : draft;
    const block = whole.blocks.find((x) => x.id === b.id)!;
    return {
      id: b.id,
      visible,
      kind: b.kind,
      speaker: b.speaker ?? "",
      text: Object.fromEntries(Object.keys(b.content).map((v) => [v, oneLine(draftBlockPlainText(whole, block, v))])),
    };
  }),
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What an instruction means to do, on a view of the import. */
type Change = (next: View, blocks: View["blocks"], shown: string) => void;
const toSpeaker =
  (speaker: string): Change =>
  (_next, blocks) => {
    for (const b of blocks) {
      // Naming a left-out Block for a speaker or kind brings it back.
      b.visible = true;
      // A heading among several is not spoken and stays one.
      if (blocks.length > 1 && (b.kind === "heading" || b.kind === "subheading")) continue;
      if (b.kind !== "verse") b.kind = "verse";
      b.speaker = speaker;
    }
  };
const toHeading: Change = (_next, blocks) => {
  for (const b of blocks) {
    b.visible = true;
    b.kind = "heading";
    b.speaker = "";
  }
};
const leftOut: Change = (_next, blocks) => {
  for (const b of blocks) b.visible = false;
};
const toTitle =
  (title: string): Change =>
  (next, _blocks, shown) =>
    void (next.titles[shown] = title);
/** In the language shown when it has the word, else in those that have it. */
const replaced =
  (from: string, to: string): Change =>
  (next, blocks, shown) => {
    const has = (v: string) => blocks.some((b) => b.text[v]?.includes(from));
    const keys = has(shown) ? [shown] : Object.keys(next.titles).filter(has);
    for (const b of blocks) for (const v of keys) if (b.text[v]) b.text[v] = b.text[v]!.replace(from, to);
  };

/** The source lines a Block is made of: what a left-out one still reads. */
const sourceOf = (draft: ImportDraft, block: ImportDraft["blocks"][number]) =>
  Object.values(block.content).flat().map((s) => ("seg" in s ? (segmentIndex(draft).get(s.seg)?.text ?? "") : "")).join(" ");

async function run(seed: number): Promise<void> {
  const pick = random(seed);
  const one = <T>(list: readonly T[]) => list[pick(list.length)]!;
  const world = {
    prayers: { "a.json": prayer("A"), "b.json": prayer("B"), "c.json": prayer("C") } as Record<string, Prayer>,
    open: "a.json",
    library: "/lib",
    /** The user, while the model "thinks" or a question waits; once. */
    meanwhile: undefined as undefined | (() => void),
  };
  const busy = () => {
    const act = world.meanwhile;
    world.meanwhile = undefined;
    act?.();
  };
  let imports!: ImportDraftSession;
  let chat!: Chat;
  const readPrayer = async (ref: string) => world.prayers[ref] ?? null;
  const selectedPrayer = () => (imports.currentDraft() ? null : world.prayers[world.open]!);
  const hostWith = (overrides: ChatOverrides): ChatHost => {
    const draftTools = { importDraft: () => imports.currentDraft(), applyImportOps: overrides.applyImportOps };
    const prayerTools = {
      readPrayer,
      selectedPrayer,
      selectedPath: () => world.open,
      confirm: overrides.confirm,
      editPrayers: async (changes: Array<{ prayer: string; apply: (p: Prayer) => Prayer }>) => {
        let changed = 0;
        for (const change of changes) {
          const next = change.apply(world.prayers[change.prayer]!);
          if (next !== world.prayers[change.prayer]) changed++;
          world.prayers[change.prayer] = next;
        }
        return changed;
      },
    };
    return {
      library: () => ({ entries: Object.keys(world.prayers).map((path) => ({ path, id: path.replace(".json", "") })) }),
      readPrayer,
      importDraft: draftTools.importDraft,
      selectedPrayer,
      selectedPath: () => world.open,
      tool: async (name, args) => {
        try {
          if (name === "import.apply") {
            applyImportStep(draftTools, (args as { ops: ImportOp[] }).ops, { by: "model" });
            return { ok: true, result: null };
          }
          return { ok: true, result: await editLibraryPrayers(prayerTools, (args as { edits: PrayerEditRequest[] }).edits) };
        } catch (error) {
          return { ok: false, error: (error as Error).message };
        }
      },
    };
  };
  runtime = {
    decide: async (batch, prompt, onItem) => {
      for (let i = prompt.first; i < prompt.first + prompt.count; i++) {
        onItem(i, batch.options.map((_, k) => (k === pick(batch.options.length) ? 0.9 : 0.1)));
      }
    },
    generate: async (request) => {
      await Promise.resolve();
      // One changed paragraph.
      const paragraph = request.user.split("Paragraph:\n")[1];
      if (paragraph !== undefined) {
        busy();
        return `${paragraph} Amen.`;
      }
      const action = request.user.includes(APPEND) ? "editText" : "answer";
      return JSON.stringify({ action, sections: [1 + pick(6), 1 + pick(6)], kind: "none", speaker: "none", quote: "" });
    },
  };
  react.mount(() => {
    imports = useImportDraft();
    chat = useChat(hostWith, imports, world.library);
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));

  /** The plain model of the draft's one history: each state and who made it. */
  let states: Array<{ draft: ImportDraft; by: "user" | "chat" | "start" }> = [];
  let shown = "v1";
  const addLanguage = (lang: string) => {
    imports.addLanguage({ source: readText(OTHERS[lang]!, { id: imports.newSourceId() }), origin: "test", variant: { lang, variant: "standard" } });
  };
  const startImport = async () => {
    imports.start({ source: readText(GERMAN), origin: "test", variant: { lang: "de", variant: "standard" } });
    addLanguage("en");
    if (pick(2) === 0) addLanguage("fr");
    await settle();
    states = [{ draft: imports.currentDraft()!, by: "start" }];
    turns = [];
    shown = "v1";
  };

  /** `words`: a Prayer's Block as it read when meant; reworded, it is not followed up. */
  type Block = { prayer: string | null; block: string; words?: string };
  /** What a follow-up means. */
  type Meant = { place: string; blocks: Block[]; step?: (typeof states)[number] };
  let last: Meant | null = null;
  /** The last turns of the conversation: what "rückgängig" may take back is in the newest that asked for a change. */
  let turns: Array<{ asks: boolean; taken?: boolean; meant: Meant }> = [];
  const log: string[] = [];
  const place = () => (imports.currentDraft() ? "import" : world.open);
  const said = () => `seed ${seed}:\n${log.slice(-30).join("\n")}`;
  const fail = (what: string) => {
    throw new Error(`${what}\n${said()}`);
  };

  const partsOf = (draft: ImportDraft, id: string) => {
    const segs = segmentIndex(draft);
    const block = draft.blocks.find((b) => b.id === id)!;
    const own = sourceParts(block, segs, shown);
    return (own.length > 0 ? own : sourceParts(block, segs)).map((p) => p.n);
  };
  const numberIn = (draft: ImportDraft, id: string) => partsOf(draft, id)[0] ?? 0;
  /** The Blocks that show this number beside them. */
  const numbered = (n: number) => {
    const draft = imports.currentDraft()!;
    return draft.blocks.filter((b) => partsOf(draft, b.id).includes(n));
  };

  /** The user's own step, when the draft moved. */
  const userStep = async () => {
    await settle();
    const now = imports.currentDraft();
    if (now && now !== states.at(-1)!.draft) states.push({ draft: now, by: "user" });
  };
  /** One of the editor's operations on the import; what was done. */
  const userEdit = (): string => {
    const draft = imports.currentDraft()!;
    const visible = draft.blocks.filter((b) => draftBlockVisible(draft, b));
    const out = draft.blocks.filter((b) => !draftBlockVisible(draft, b));
    if (visible.length === 0) return "nothing";
    const block = one(visible);
    const key = one(Object.keys(block.content));
    const variant = draft.variants.find((v) => v.key === key)!;
    const col = { lang: variant.lang, variant: variant.variant };
    const text = draftBlockPlainText(draft, block, key);
    const space = [...text.matchAll(/\s+/g)].map((m) => m.index!).filter((i) => i > 0)[0];
    const caret = space === undefined ? null : { content: text, start: space, end: space };
    switch (pick(9)) {
      case 0: {
        const typed = `Eigene Zeile ${log.length}.`;
        imports.apply([{ op: "setText", block: block.id, variant: key, content: typed }]);
        return `type ${block.id} ${key}`;
      }
      case 1:
        if (caret) imports.edits.split(block.id, col, caret);
        return `Enter ${block.id} ${key}`;
      case 2:
        imports.edits.join(block.id, col, one(["backward", "forward"] as const), text);
        return `join ${block.id} ${key}`;
      case 3:
        if (caret) imports.edits.spill(block.id, col, caret);
        return `⌘Enter ${block.id} ${key}`;
      case 4:
        imports.edits.remove(block.id);
        return `leave out ${block.id}`;
      case 5:
        if (out.length === 0) return "nothing";
        imports.apply(leaveOutOps(draft, [out[0]!.id], false));
        return `restore ${out[0]!.id}`;
      case 6:
        imports.edits.move(block.id, one([-1, 1] as const));
        return `move ${block.id}`;
      case 7: {
        const kind = one(["verse", "heading", "annotation"]);
        imports.edits.setKind(block.id, kind);
        return `kind ${block.id} ${kind}`;
      }
      default: {
        const speaker = one(SPEAKERS)[1];
        imports.edits.setSpeaker(block.id, speaker);
        return `speaker ${block.id} ${speaker}`;
      }
    }
  };
  /** The user changes a Prayer of the Library by hand. */
  const userTypes = (path: string): Block => {
    const old = world.prayers[path]!;
    const index = pick(old.structure.length);
    const structure = [...old.structure];
    structure[index] = { ...structure[index]!, translations: [{ lang: "de", variant: "standard", text: `Eigene Zeile ${log.length}.` }] };
    world.prayers[path] = { ...old, structure };
    return { prayer: path, block: structure[index]!.id };
  };

  /** Sends and waits; a question is answered, sometimes Stop is pressed instead. */
  const say = async (text: string, chips: string[] = [], whileAsked?: () => void) => {
    const view_ = imports.currentDraft() ? "import" : "prayer";
    const variant = imports.currentDraft()?.variants.find((v) => v.key === shown);
    const stop = pick(12) === 0;
    let done = false;
    let declined = false;
    const sent = chat
      .send(text, view_, chips.map((block) => ({ block, label: block })), variant && { lang: variant.lang, variant: variant.variant })
      .then(() => (done = true));
    if (stop) chat.stop();
    while (!done) {
      await settle();
      const asking = chat.messages.find((m) => m.role === "assistant" && m.confirm && !m.confirm.answered);
      if (asking) {
        whileAsked?.();
        declined = pick(3) === 0;
        chat.answerConfirm(asking.id, !declined);
      }
    }
    await sent;
    await settle();
    world.meanwhile = undefined;
    const reply = chat.messages.at(-1) as Extract<ChatMessage, { role: "assistant" }> | undefined;
    return { reply, declined };
  };

  /** What the answer claims: that something changed, or that nothing did. */
  const claims = (reply: Extract<ChatMessage, { role: "assistant" }>): boolean => {
    const out = reply.outcome;
    if (!out) return false;
    if (out.kind === "import") return true;
    if (out.kind === "prayers") return out.blocks > 0;
    return /^(Undone|Took back)/.test(out.text);
  };
  const answered = (reply: Extract<ChatMessage, { role: "assistant" }>): string => {
    const out = reply.outcome;
    if (!out) return reply.text;
    return out.kind === "import" ? `${out.understood} ${JSON.stringify(out.changes)}` : "text" in out ? out.text : out.summary;
  };

  /** The model's Prayers after `meant` got a kind or speaker; `not`: Blocks left as they are. */
  const prayersAfter = (
    prayers: Record<string, Prayer>,
    meant: Block[],
    patch: { speaker?: string; kind?: string },
    not: Block | null,
  ) => {
    const next = structuredClone(prayers);
    for (const { prayer: path, block } of meant) {
      if (not && not.prayer === path && not.block === block) continue;
      const found = next[path!]?.structure.find((b) => b.id === block);
      if (!found) continue;
      if (patch.kind) {
        found.kind = patch.kind;
        delete found.speaker;
      } else if (found.kind === "verse") found.speaker = patch.speaker;
    }
    return next;
  };
  const read = (prayers: Record<string, Prayer>) =>
    Object.values(prayers).map((p) => p.structure.map((b) => [b.id, b.kind, b.speaker ?? "", JSON.stringify(b.translations)]));

  /** An instruction in the import: the answer, and the draft as the model has it. */
  const inImport = async (text: string, chips: string[], meant: Block[], change: Change | null, follow: boolean, undo: boolean) => {
    const top = states.at(-1)!;
    const before = imports.currentDraft()!;
    // A correction goes back the answer it corrects, while that is the last step.
    const takes = follow && meant.length > 0 && turns.at(-1)?.meant.step === top;
    const base = view(takes ? states.at(-2)!.draft : before);
    const { reply } = await say(text, chips);
    const out = reply!.outcome;
    log.push(`     → ${out?.kind ?? "-"} ${answered(reply!)}`);
    const now = imports.currentDraft()!;
    if (out?.turn) last = { place: "import", blocks: undo || /^(Stopped\.|Took back)/.test(answered(reply!)) ? [] : meant };
    const moved = !same(view(now), view(before));
    if (moved !== claims(reply!)) fail(`the answer claims ${claims(reply!) ? "a change" : "nothing"}, the text ${moved ? "changed" : "is as it was"}`);

    const action = out?.turn?.action;
    const mine: Meant = { place: "import", blocks: meant };
    if (undo) {
      const wanted = [...turns].reverse().find((t) => t.asks && !t.taken);
      const due = Boolean(wanted?.meant.step) && wanted!.meant.step === top && !(out?.kind === "none" && out.text === "Stopped.");
      if (moved !== due) fail(due ? "Undo did not take back the last instruction" : "Undo reached behind the last instruction");
      if (moved) {
        wanted!.taken = true;
        if (top.by !== "chat") fail("Undo took back what the chat did not make");
        states.pop();
        expect(view(now), said()).toEqual(view(states.at(-1)!.draft));
      }
      if (out?.turn) turns = [...turns, { asks: false, meant: mine }].slice(-8);
      return;
    }

    const stopped = out?.kind === "none" && out.text === "Stopped.";
    const expected = structuredClone(base);
    change?.(expected, expected.blocks.filter((b) => meant.some((m) => m.block === b.id)), shown);
    // A correction that comes to what is there already leaves it.
    if (stopped || !change || meant.length === 0 && !text.startsWith("Der Titel")) expect(view(now), said()).toEqual(view(before));
    else if (same(expected, view(before))) expect(view(now), said()).toEqual(view(before));
    else expect(view(now), said()).toEqual(expected);

    if (out?.turn) turns = [...turns, { asks: action !== "answer" && action !== "undo", meant: mine }].slice(-8);
    if (!moved) return;
    if (takes) {
      states.pop();
      for (const t of turns) if (t.meant.step === top) t.taken = true;
    }
    if (now !== states.at(-1)!.draft) {
      states.push({ draft: now, by: "chat" });
      mine.step = states.at(-1);
    }
  };

  /** A change the model words, with the user at work while it does. */
  const late = async () => {
    const at = imports.currentDraft()!;
    const meant = at.blocks.filter((b) => draftBlockVisible(at, b)).slice(0, 12);
    const key = shown;
    const session = imports.currentSession();
    let did = "waits";
    /** The draft as the user left it while the model wrote. */
    let user: ImportDraft | null = at;
    world.meanwhile = () => {
      const what = pick(8);
      if (what === 0) (chat.stop(), (did = "Stop"));
      else if (what === 1) (imports.discard(), (did = "closes"));
      else if (what === 2) (imports.start({ source: readText(GERMAN), origin: "test", variant: { lang: "de", variant: "standard" } }), (did = "new import"));
      else if (what === 3) ((shown = one(Object.keys(view(at).titles))), (did = `shows ${shown}`));
      // Two steps of the user's own.
      else did = [1, 2].map(() => {
        const done = userEdit();
        const now = imports.currentDraft()!;
        if (now !== states.at(-1)!.draft) states.push({ draft: now, by: "user" });
        return done;
      }).join(", ");
      user = imports.currentDraft();
    };
    log.push(`"${APPEND}" shown ${key}`);
    const { reply } = await say(APPEND);
    log.push(`     meanwhile ${did} → ${reply?.outcome?.kind ?? "-"} ${reply ? answered(reply) : ""}`);
    const now = imports.currentDraft();
    if (imports.currentSession() !== session) {
      // Closed or another import: that one is not touched.
      expect(now && view(now), said()).toEqual(user && view(user));
      if (now) {
        states = [{ draft: now, by: "start" }];
        shown = "v1";
      }
      turns = [];
      last = null;
      return;
    }
    const expected = view(user!);
    const stopped = reply!.outcome?.kind === "none" && reply!.outcome.text === "Stopped.";
    // Stop while the model writes changes nothing.
    if (did === "Stop" && !stopped) fail("Stop did not stop the change");
    if (!stopped) {
      // Words as they are laid out: a verse made a heading loses its line break and counts as changed.
      const laid = (d: ImportDraft, id: string) => {
        const block = d.blocks.find((x) => x.id === id);
        return block?.content[key] ? draftBlockPlainText(d, block, key) : undefined;
      };
      for (const b of expected.blocks) {
        if (!meant.some((m) => m.id === b.id) || !b.visible) continue;
        const then = laid(at, b.id);
        if (then === undefined || laid(user!, b.id) !== then) continue;
        b.text[key] = `${b.text[key]} Amen.`;
      }
    }
    expect(view(now!), said()).toEqual(expected);
    const moved = !same(view(now!), view(user!));
    if (moved !== claims(reply!)) fail(`the answer claims ${claims(reply!) ? "a change" : "nothing"}, the text ${moved ? "changed" : "is as it was"}`);
    const mine: Meant = { place: "import", blocks: meant.map((b) => ({ prayer: null, block: b.id })) };
    if (reply!.outcome?.turn) turns = [...turns, { asks: true, meant: mine }].slice(-8);
    if (reply!.outcome?.turn) last = { ...mine, blocks: stopped ? [] : mine.blocks };
    if (moved) {
      states.push({ draft: now!, by: "chat" });
      mine.step = states.at(-1);
    }
  };

  await startImport();
  for (let step = 0; step < STEPS; step++) {
    const draft = imports.currentDraft();
    // A language that Undo took away is not the one shown.
    if (draft && !draft.variants.some((v) => v.key === shown)) shown = "v1";
    const choice = pick(draft ? 24 : 12);
    let meant: Block[] = [];
    let change: Change | null = null;
    let patch: { speaker?: string; kind?: string } | null = null;
    let undo = false;
    let follow = false;
    let text = "";
    let chips: string[] = [];

    if (draft) {
      const visible = draft.blocks.filter((b) => draftBlockVisible(draft, b));
      const any = one(visible.length ? visible : draft.blocks);
      const n = numberIn(draft, any.id);
      // A typed Block has no number to name it by.
      if (n === 0 && [0, 1, 2, 8].includes(choice)) continue;
      const named = () => numbered(n).map((b) => ({ prayer: null, block: b.id }));
      const [word, speaker] = one(SPEAKERS);
      // The source column numbers the Sources one after another.
      const beyond = segmentIndex(draft).size + 1 + pick(3);
      if (choice === 0) ((text = `Block ${n} ist ${word}`), (meant = named()), (change = toSpeaker(speaker)));
      else if (choice === 1) ((text = `Block ${n} ist Überschrift`), (meant = named()), (change = toHeading));
      else if (choice === 2) ((text = `Leave out ${n}`), (meant = named()), (change = leftOut));
      else if (choice === 3) ((text = "Leave this out"), (chips = [any.id]), (meant = [{ prayer: null, block: any.id }]), (change = leftOut));
      else if (choice === 4) {
        const title = `Titel ${pick(4)}`;
        ((text = `Der Titel ist „${title}“`), (change = toTitle(title)));
      } else if (choice === 5) {
        const [from, to] = one(WORDS);
        text = `Ersetze „${from}“ durch „${to}“`;
        const having = (keys: string[]) =>
          visible.filter((b) => keys.some((v) => draftBlockPlainText(draft, b, v).includes(from!)));
        const here = having([shown]);
        meant = (here.length ? here : having(draft.variants.map((v) => v.key))).map((b) => ({ prayer: null, block: b.id }));
        change = replaced(from!, to!);
      } else if (choice === 6) ((text = `nein, ${word}`), (follow = true), (change = toSpeaker(speaker)));
      else if (choice === 7) ((text = "rückgängig"), (undo = true));
      else if (choice === 8) {
        // A number that is not there, with a Block at hand.
        text = one([`Leave out ${beyond}`, `Block ${beyond} ist ${word}`, `Block ${n} und ${beyond} ist Überschrift`]);
        chips = [any.id];
      } else if (choice === 9 || choice === 10) {
        log.push(`${step} user ${userEdit()}`);
        await userStep();
        continue;
      } else if (choice === 11) {
        log.push(`${step} user undo`);
        if (states.length > 1 && imports.undo()) states.pop();
        await settle();
        expect(view(imports.currentDraft()!), said()).toEqual(view(states.at(-1)!.draft));
        continue;
      } else if (choice === 12) {
        shown = one(draft.variants.map((v) => v.key));
        log.push(`${step} shows ${shown}`);
        continue;
      } else if (choice === 13) {
        const third = draft.variants.length < 3 ? (draft.variants.some((v) => v.lang === "en") ? "fr" : "en") : null;
        if (third && !draft.variants.some((v) => v.lang === third)) addLanguage(third);
        else {
          imports.apply([{ op: "removeVariant", variant: one(draft.variants.slice(1)).key }]);
          shown = "v1";
        }
        log.push(`${step} ${third ? `adds ${third}` : "removes a language"}`);
        await userStep();
        continue;
      } else if (choice === 14 || choice === 15) {
        log.push(`${step} late`);
        await late();
        continue;
      } else if (choice === 16 && pick(3) === 0) {
        log.push(`${step} new import`);
        await startImport();
        last = null;
        continue;
      } else if (choice === 17 && pick(2) === 0) {
        log.push(`${step} closes the import`);
        imports.discard();
        await settle();
        last = null;
        continue;
      } else if (choice === 18 || choice === 19) {
        // A whole line in quotes, in any language, with another Block selected.
        const meantBy = one(visible.length ? visible : draft.blocks);
        const language = one(draft.variants.map((v) => v.key));
        const line = meantBy.content[language] ? draftBlockPlainText(draft, meantBy, language) : "";
        if (!line || /[„“"\n]/.test(line)) continue;
        // One that is left out already and reads so too would be named as such: not this case.
        if (draft.blocks.some((b) => !draftBlockVisible(draft, b) && sourceOf(draft, b).includes(line))) continue;
        const holding = (keys: string[]) =>
          draft.blocks.filter((b) => keys.some((v) => b.content[v] && draftBlockPlainText(draft, b, v).includes(line)));
        const here = holding([shown]);
        const hits = here.length ? here : holding(draft.variants.map((v) => v.key).filter((v) => v !== shown));
        const exact = hits.filter((b) => draft.variants.some((v) => b.content[v.key] && draftBlockPlainText(draft, b, v.key) === line));
        const chosen = hits.some((b) => b.id === any.id) ? [any] : exact.length ? exact : hits;
        ((text = `Leave out „${line}“`), (chips = [any.id]), (change = leftOut));
        meant = chosen.map((b) => ({ prayer: null, block: b.id }));
      } else if (choice === 23) {
        // A quote sign with no partner, with a Block at hand: nothing changes.
        text = `Leave out ${one(["'", "„", "«", "‘", '"', "“"])}${one(["☦", "Amen", "Amen."])}`;
        chips = [any.id];
      } else if (choice >= 20) {
        // A quote of one letter, one sign, only punctuation or a number, with another Block selected.
        const short = one(["a", "3", "☦", "…", "!", "q", "9", "§", "?!"]);
        const word = /[\p{L}\d]/u.test(short);
        const has = (text: string) => (word ? text.toLowerCase().split(/[^\p{L}\p{M}\d]+/u).includes(short) : text.includes(short));
        if (draft.blocks.some((b) => !draftBlockVisible(draft, b) && has(sourceOf(draft, b)))) continue;
        const read_ = view(draft);
        const holding = (keys: string[]) => read_.blocks.filter((b) => keys.some((v) => b.text[v] !== undefined && has(b.text[v]!)));
        const here = holding([shown]);
        const hits = here.length ? here : holding(Object.keys(read_.titles).filter((v) => v !== shown));
        const exact = hits.filter((b) => Object.values(b.text).includes(short));
        const chosen = hits.some((b) => b.id === any.id) ? [any] : exact.length ? exact : hits;
        const [left, right] = one(["„“", "''", "‘’", '""', "«»", "‚‘", "“”"]);
        ((text = `Leave out ${left}${short}${right}`), (chips = [any.id]), (change = leftOut));
        meant = chosen.map((b) => ({ prayer: null, block: b.id }));
      } else continue;
    } else {
      const open = world.prayers[world.open]!;
      const n = 1 + pick(open.structure.length);
      const [word, speaker] = one(SPEAKERS);
      if (choice === 0) ((text = `Block ${n} ist ${word}`), (meant = [{ prayer: world.open, block: `b${n}` }]), (patch = { speaker }));
      else if (choice === 1) ((text = `Block ${n} ist Überschrift`), (meant = [{ prayer: world.open, block: `b${n}` }]), (patch = { kind: "heading" }));
      else if (choice === 2) {
        text = `Gib in allen Gebeten „Amen“ den Speaker ${word}`;
        meant = Object.entries(world.prayers).flatMap(([path, p]) =>
          p.structure
            .filter((b) => (b.translations[0] as { text: string }).text.startsWith("Amen"))
            .map((b) => ({ prayer: path, block: b.id })),
        );
        patch = { speaker };
      } else if (choice === 3 || choice === 4) ((text = `nein, ${word}`), (follow = true), (patch = { speaker }));
      else if (choice === 5) ((text = "rückgängig"), (undo = true));
      else if (choice === 6 || choice === 7) {
        world.open = one(Object.keys(world.prayers));
        log.push(`${step} opens ${world.open}`);
        continue;
      } else if (choice === 8) {
        await startImport();
        log.push(`${step} new import`);
        last = null;
        continue;
      } else if (choice === 9) text = `Block ${open.structure.length + 1 + pick(3)} ist ${word}`;
      else if (choice === 10) {
        log.push(`${step} user types in ${world.open}`);
        userTypes(world.open);
        continue;
      } else continue;
    }

    const words = (m: Block) => JSON.stringify(world.prayers[m.prayer!]?.structure.find((b) => b.id === m.block)?.translations);
    if (follow) meant = last && last.place === place() ? last.blocks : [];
    // Gone, or not as it was meant: not followed.
    if (follow) meant = meant.filter((m) => (draft ? draft.blocks.some((b) => b.id === m.block) : m.words === words(m)));
    log.push(`${step} "${text}" in ${place()} shown ${shown}${chips.length ? ` chips ${chips}` : ""} meant ${meant.map((m) => m.block)}`);
    const at = place();
    if (draft) {
      await inImport(text, chips, meant, change, follow, undo);
      continue;
    }
    meant = meant.map((m) => ({ ...m, words: words(m) }));

    const before = structuredClone(world.prayers);
    /** What the user changed while the question waited. */
    let touched: Block | null = null;
    const { reply, declined } = await say(text, chips, () => {
      if (pick(2) === 0) return;
      touched = userTypes(one(Object.keys(world.prayers)));
      log.push(`     user types in ${(touched as Block).prayer} ${(touched as Block).block} while asked`);
    });
    const out = reply!.outcome;
    log.push(`     → ${out?.kind ?? "-"} ${answered(reply!)}`);
    const stopped = out?.kind === "none" && out.text === "Stopped.";
    if (out?.turn) last = { place: at, blocks: stopped || undo ? [] : meant };
    const action = out?.turn?.action;
    if (out?.turn) turns = [...turns, { asks: action !== "answer" && action !== "undo", meant: { place: at, blocks: meant } }].slice(-8);
    const userOnly = structuredClone(before);
    if (touched) {
      const { prayer: path, block } = touched as Block;
      userOnly[path!]!.structure = userOnly[path!]!.structure.map((b) =>
        b.id === block ? world.prayers[path!]!.structure.find((x) => x.id === block)! : b,
      );
      // The user's words stay; the answer may not have reached that Block.
      userOnly[path!]!.structure = userOnly[path!]!.structure.map((b) => (b.id === block ? { ...b } : b));
    }
    const expected = !patch || stopped || declined ? userOnly : prayersAfter(userOnly, meant, patch, touched);
    expect(read(world.prayers), said()).toEqual(read(expected));
    const moved = !same(read(world.prayers), read(userOnly));
    if (moved !== claims(reply!)) fail(`the answer claims ${claims(reply!) ? "a change" : "nothing"}, the text ${moved ? "changed" : "is as it was"}`);
  }
}

describe("ids in a draft", () => {
  it("are never given out twice, whatever Undo brings back", async () => {
    let imports!: ImportDraftSession;
    react.mount(() => {
      imports = useImportDraft();
    });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const add = (text: string) =>
      imports.addLanguage({ source: readText(text, { id: imports.newSourceId() }), origin: "test", variant: { lang: "en", variant: "standard" } });
    imports.start({ source: readText(GERMAN), origin: "test", variant: { lang: "de", variant: "standard" } });
    add("B one.\n\nB two.");
    const b = imports.currentDraft()!.sources[1]!.id;
    imports.apply([{ op: "removeVariant", variant: "v2" }]);
    add("C one.");
    expect(imports.currentDraft()!.sources[1]!.id).not.toBe(b);
    imports.undo();
    imports.undo();
    expect(imports.currentDraft()!.sources.map((s) => [s.id, s.segments[0]!.text])).toEqual([["s1", "Gebet"], [b, "B one."]]);
    // A Block that Undo took away keeps its id to itself.
    const split = () => imports.apply([{ op: "split", block: "b2", variant: "v1", at: 5 }]);
    const ids = () => imports.currentDraft()!.blocks.map((block) => block.id);
    split();
    const first = ids()[2]!;
    imports.undo();
    split();
    await settle();
    expect(ids()).not.toContain(first);
  });
});

describe("the chat against a plain model", () => {
  it(`keeps to what was meant and says what happened (${SEEDS} seeds)`, async () => {
    for (let seed = 0; seed < SEEDS; seed++) await run(seed);
  }, 600_000);
});
