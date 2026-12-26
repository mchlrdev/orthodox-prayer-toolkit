import {
  KIND_PRESETS,
  actionBatch,
  chatImportOps,
  chatPlanOptions,
  resolveTargets,
  findWords,
  holdsWords,
  chatPlanRequest,
  chatPlanSchema,
  chatPlanSummary,
  choiceBatch,
  decisionPrompts,
  draftBlockPlainText,
  draftBlockVisible,
  draftChanges,
  editTextOps,
  groupSkips,
  kindDisplayLabel,
  mergeChatPlans,
  plainScope,
  readChatPlan,
  ruleChatPlan,
  unknownSpeakerName,
  scopeBatch,
  sectionNumbers,
  bareNumbers,
  meansAll,
  speakerDisplayLabel,
  targetBatch,
  type Block,
  type ChatAction,
  type ChatPlan,
  type ChatTurn,
  type ChatView,
  type DecisionBatch,
  type DraftChange,
  type ImportDraft,
  numberRanges,
  refersBack,
  type ImportOp,
  type Prayer,
  applyImportOps,
  asksQuestion,
  correctsOrRepeats,
} from "@orthodox-prayer-toolkit/core";
import { sameDraft } from "../importDraft/sameDraft";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import type { ChatHost } from "./chatHost";
import { segmentIndex, sourceParts } from "../importDraft/sourceView";
import { asTurn, wordingOf, type ChatRecord, type ChatTargetRef } from "./chatAbout";
import { chatSpeakerName } from "./chatLabels";
import type { DraftStep } from "../importDraft/useImportDraft";
import type { DecisionRuntime } from "./decisionRuntime";
import type { PrayerEditResult } from "./chatTools";

/**
 * One instruction from the Chat pane. Fixed rules in Core read what the
 * wording settles (action, speaker, kind, quoted words, "das" = the previous
 * answer's blocks); the Built-in model fills the rest in one answer held to
 * a JSON schema, with the conversation so far; the changes are built in Core
 * and applied as one Tool call (one undo step). Every answer says what it
 * understood, and why blocks were left as they were. The instruction is about
 * what was open and shown when it was sent (`hostAtSend`).
 */

export type ChatContext = {
  view: ChatView;
  /** Blocks the user put in the chat as context (selection chips). */
  blocks: string[];
  /** The language shown when it was sent; the first one when not said. */
  language?: ActiveVariant;
};

export type ChatOutcome = (
  | { kind: "answer"; text: string }
  /** Import draft changed: what changed per block, and the draft before/after (for Undo). */
  | {
      kind: "import";
      changes: DraftChange[];
      before: ImportDraft;
      after: ImportDraft;
      /** "Speaker Leser in section 12, printed label removed". */
      understood?: string;
      /** Sections left as they were, with the reason. */
      skipped?: Array<{ n: number; reason: string }>;
      /** The language whose words changed, by name, where there are several. */
      language?: string;
    }
  /** Prayers in the Library changed (unsaved). */
  | { kind: "prayers"; prayers: number; blocks: number; summary: string }
  /** Nothing done, with the reason. */
  | { kind: "none"; text: string }
) & {
  /** This exchange, for what comes after it. */
  turn?: ChatRecord;
};

/** What the chat can do differs per view, and so does the way to what it cannot. */
const CAN_DO: Record<ChatView, string> = {
  import: "In this chat the user can set kinds, speakers, inline annotations, the title, leave blocks out, merge neighboring blocks, split a block, fix wording, undo. It cannot add a language (use “Add translation” at the top of the import), ",
  prayer: "In this chat the user can set kinds and speakers. It cannot add a language (use Add translation above the text), ",
  library: "In this chat the user can set kinds and speakers. It cannot add a language (open the prayer and use Add translation above the text), ",
};
const answerSystem = (view: ChatView) =>
  "You help edit Orthodox liturgical texts in a prayer editor. The text is shown as numbered blocks with their kind ([left out] = not part of the prayer) and speaker. Answer in one to three sentences, in the language of the user's message. Never invent liturgical text; quote only what is given. Explain liturgical terms briefly from the terms below or common knowledge, even when they are not in the text; say plainly when you are not sure. Translating a passage in the chat is fine (the draft stays as it is). You cannot change anything by answering. " +
  CAN_DO[view] +
  "change fonts or colors (they are Kind styles in Library settings), play audio, set tones, save files or send anything: say so when asked. Terms: (ἐκ γ΄), (γ΄), (3x), „dreimal“, „трижды“ = said three times; ιβ΄ / (12x) = twelve times; μ΄ = forty times. Troparion = short hymn of the day or feast; Kontakion = short hymn summing up the feast; Ikos = stanza after a kontakion; Theotokion = hymn to the Mother of God, often after „Ehre … Jetzt …“; Irmos = model stanza opening each ode of a canon; Ektenie / litany = petitions by the deacon answered „Herr, erbarme Dich“; Prokimenon = verse before a reading; Trisagion = „Heiliger Gott, heiliger Starker, heiliger Unsterblicher“.";

const EDIT_SYSTEM =
  "You change one paragraph of a liturgical text exactly as the instruction says and nothing else. Keep every other word, spelling and punctuation. Reply with the changed paragraph only, no quotes, no explanation.";

/** Blocks whose wording one instruction changes: each is its own answer of the model. */
const EDITS_AT_ONCE = 12;

/** Blocks per prompt when deciding which blocks an instruction applies to (the measurement changes it). */
export const chatTuning = { targetsPerPrompt: 40 };

async function decide(runtime: DecisionRuntime, batch: DecisionBatch, signal: AbortSignal, perPrompt = 40): Promise<number[][]> {
  const answers: number[][] = [];
  for (const prompt of decisionPrompts(batch, perPrompt)) {
    await runtime.decide(batch, prompt, (i, p) => (answers[i] = p), signal);
  }
  return answers;
}

function best(answer: number[] | undefined): number {
  if (!answer) return -1;
  let b = 0;
  for (let i = 1; i < answer.length; i++) if (answer[i]! > answer[b]!) b = i;
  return b;
}

async function pick(runtime: DecisionRuntime, batch: DecisionBatch, signal: AbortSignal): Promise<string> {
  const [answer] = await decide(runtime, batch, signal);
  return batch.options[best(answer)]?.id ?? batch.options[0]!.id;
}

/**
 * `n`: the number shown for the block; `ns`: every number that means it (see
 * {@link importTargets}). `text`: its wording in the language shown; `others`:
 * in those beside it; `read`: what the model and a read-back get.
 */
type Target = {
  block: string;
  text: string;
  others: Array<{ language: string; text: string }>;
  read: string;
  n: number;
  ns?: number[];
  kind?: string;
  speaker?: string;
  was?: Block;
};

/** Blocks of the open draft, with the words and numbers the user sees in the language shown (`key`). */
function importTargets(draft: ImportDraft, key: string): Target[] {
  const segs = segmentIndex(draft);
  const shownParts = (b: ImportDraft["blocks"][number]) => {
    const own = sourceParts(b, segs, key);
    return own.length > 0 ? own : sourceParts(b, segs);
  };
  // A number some Block shows means that Block; one of another language only when none shows it.
  const onScreen = new Set(draft.blocks.flatMap((b) => shownParts(b).map((p) => p.n)));
  return draft.blocks.flatMap((b) => {
    const first = (b.content[key] ?? Object.values(b.content)[0] ?? []).find((s) => "seg" in s);
    const parts = shownParts(b);
    const n = parts[0]?.n ?? (first && "seg" in first ? segs.get(first.seg)?.n : undefined);
    // Excluded blocks too: "take section 7 back in" must find them.
    const wording = (k: string) =>
      draftBlockPlainText(draft, b, k) || (b.content[k] ?? []).map((s) => ("seg" in s ? (segs.get(s.seg)?.text ?? "") : "")).join(" ").trim();
    const text = wording(key);
    const others = draft.variants
      .filter((v) => v.key !== key && b.content[v.key])
      .map((v) => ({ language: variantName(v, draft.variants), text: wording(v.key) }));
    const elsewhere = Object.values(b.content)
      .flat()
      .flatMap((s) => ("seg" in s && segs.get(s.seg) ? [segs.get(s.seg)!.n] : []))
      .filter((number) => !onScreen.has(number));
    const ns = [...parts.map((p) => p.n), ...elsewhere];
    const visible = draftBlockVisible(draft, b);
    // A typed Block left out has no number and is still there to be followed up.
    return n === undefined && !visible && !b.out
      ? []
      : [{ block: b.id, text, others, read: text || (others[0]?.text ?? ""), n: n ?? ns[0] ?? 0, ns, kind: visible ? b.kind : "left out", speaker: b.speaker }];
  });
}

function prayerTargets(prayer: Prayer, shown?: ActiveVariant): Target[] {
  const language = shown ?? prayer.variants[0]!;
  const isShown = (t: ActiveVariant) => t.lang === language.lang && t.variant === language.variant;
  return prayer.structure.map((b, i) => {
    // A Block without the language shown has no text in it: another one never stands in.
    const text = plainOf(b.translations.find(isShown));
    const others = b.translations.filter((t) => !isShown(t)).map((t) => ({ language: variantName(t, prayer.variants), text: plainOf(t) }));
    return {
      block: b.id,
      text,
      others,
      read: [text, ...others.map((o) => o.text)].filter(Boolean).join(" / "),
      n: i + 1,
      kind: b.kind,
      speaker: b.speaker,
      was: b,
    };
  });
}

function plainOf(t: Prayer["structure"][number]["translations"][number] | undefined): string {
  if (!t) return "";
  const piece = (c: unknown): string =>
    typeof c === "string" ? c : Array.isArray(c) ? c.map((r) => (r as { v: string }).v).join("") : "";
  return "lines" in t && t.lines ? t.lines.map(piece).join("\n") : piece(t.text);
}


function kindOptions(custom: string[]) {
  return [...new Set([...KIND_PRESETS, ...custom])].map((id) => ({
    id,
    label: id === "annotation" ? "annotation (instruction, rubric)" : id === "verse" ? "verse (spoken or sung text)" : kindDisplayLabel(id).toLowerCase(),
  }));
}

/** The model's plan for what the rules left open; empty when the model gives none. */
async function modelPlan(options: {
  instruction: string;
  view: ChatView;
  history: readonly ChatTurn[];
  all: Target[];
  selected: string[];
  known: ChatPlan;
  kinds: string[];
  speakers: string[];
  runtime: DecisionRuntime;
  signal: AbortSignal;
}): Promise<ChatPlan> {
  const { all, runtime, signal } = options;
  const numberOf = (block: string) => all.find((t) => t.block === block)?.n;
  const request = chatPlanRequest({
    instruction: options.instruction,
    view: options.view,
    history: options.history,
    paragraphs: all.map((t) => ({ n: t.n, text: t.read, kind: t.kind, speaker: t.speaker })),
    selected: options.selected.map(numberOf).filter((n): n is number => n !== undefined),
    known: options.known,
    numberOf,
  });
  try {
    const text = await runtime.generate(
      { ...request, maxTokens: 160, json: chatPlanSchema(options.view, options.kinds, options.speakers) },
      () => {},
      signal,
    );
    return readChatPlan(JSON.parse(text), { view: options.view, kinds: options.kinds, speakers: options.speakers });
  } catch {
    return {};
  }
}

/** One line for the conversation history. */
function turnSummary(outcome: ChatOutcome): string {
  switch (outcome.kind) {
    case "answer":
      return outcome.text.replace(/\s+/g, " ").slice(0, 160);
    case "import":
      return outcome.understood ?? "Changed the import";
    case "prayers":
      return outcome.summary;
    case "none":
      return outcome.text;
  }
}

export type InstructionRun = {
  instruction: string;
  context: ChatContext;
  runtime: DecisionRuntime;
  /** Tool host whose import changes carry origin "model" and whose confirm shows a card in the chat. */
  host: ChatHost;
  signal: AbortSignal;
  onAnswerText?: (chunk: string) => void;
  /** Earlier exchanges of this conversation, oldest first. */
  history?: readonly ChatRecord[];
  /** The import's history: whether an answer's step is its last change, and taking it back. */
  steps?: { currentStep: (step: DraftStep) => DraftStep | null; takeBack: (step: DraftStep) => boolean };
};

/**
 * Where an instruction is said: "import", `prayer:{path}` or "library". Taken
 * from the host as it was sent.
 */
function placeOf({ context, host }: InstructionRun): string {
  if (context.view === "import" && host.importDraft()) return "import";
  const prayer = context.view === "prayer" ? host.selectedPrayer() : null;
  return prayer ? `prayer:${host.selectedPath?.() ?? prayer.id}` : "library";
}

/** Runs one instruction. Stop and errors leave a turn too: "rückgängig" after one reaches no further back. */
export async function runInstruction(options: InstructionRun): Promise<ChatOutcome> {
  const place = placeOf(options);
  try {
    return await run(options, place);
  } catch (error) {
    const text = options.signal.aborted ? "Stopped." : `The model stopped: ${error instanceof Error ? error.message : String(error)}`;
    return { kind: "none", text, turn: { instruction: options.instruction, action: null, summary: text, about: { place, targets: [] } } };
  }
}

async function run(options: InstructionRun, place: string): Promise<ChatOutcome> {
  const { instruction, context, runtime, host, signal, steps } = options;
  const said = options.history ?? [];
  const draft = context.view === "import" ? host.importDraft() : null;
  const prayer = context.view === "prayer" ? host.selectedPrayer() : null;
  const path = prayer ? (host.selectedPath?.() ?? prayer.id) : "";
  const shown = context.language;
  /** The Variant key of the language shown in the import. */
  const key = draft ? (draft.variants.find((v) => v.lang === shown?.lang && v.variant === shown.variant) ?? draft.variants[0]!).key : "";
  const all = draft ? importTargets(draft, key) : prayer ? prayerTargets(prayer, shown) : [];
  const target = { importDraft: draft, prayer };
  const speakerName = (id: string) => chatSpeakerName(target, id);

  const customSpeakers = draft
    ? draft.variants.flatMap((v) => Object.keys(v.speakers ?? {}))
    : (prayer?.variants.flatMap((v) => Object.keys(v.speakers ?? {})) ?? []);
  const options_ = chatPlanOptions(draft);
  const kinds = [...new Set([...options_.kinds, ...(prayer?.kinds?.map((k) => k.id) ?? [])])];
  const speakers = [...new Set([...options_.speakers, ...customSpeakers])];
  const speakerNames: Record<string, string> = Object.fromEntries(
    ((draft ?? prayer)?.variants ?? []).flatMap((v) =>
      Object.entries(v.speakers ?? {}).flatMap(([id, s]) =>
        [s.name, s.short].flatMap((name) => (name ? [[name.toLowerCase(), id] as const] : [])),
      ),
    ),
  );

  /** A target names its Prayer by this; the import's by null. */
  const at = draft ? null : path;
  /** A Block as it is now, as a turn's target. */
  const here = (ids: readonly string[]): ChatTargetRef[] =>
    ids.map((block) => {
      const was = prayer?.structure.find((b) => b.id === block);
      return { prayer: at, block, ...(was ? { wording: wordingOf(was) } : {}) };
    });
  /** Of the Blocks a turn was about, those that are here and still the same. */
  const still = (record: ChatRecord) =>
    record.about.targets
      .filter((t) => t.prayer === at && all.some((a) => a.block === t.block) && (t.wording === undefined || t.wording === wordingOf(all.find((a) => a.block === t.block)!.was!)))
      .map((t) => t.block);
  // Only what was said here since another place can be followed up.
  let from = said.length;
  while (from > 0 && said[from - 1]!.about.place === place) from--;
  const records = said.slice(from);
  const last = records.at(-1);
  /** The last answer went to Blocks of other Prayers than the one here. */
  const wide = !draft && last?.about.targets.some((t) => t.prayer !== path) ? last.about.targets : null;
  const history: ChatTurn[] = records.map((r) => asTurn(r, still(r)));
  if (wide) history[history.length - 1]!.blocks = [...new Set(wide.map((t) => t.block))];
  const previous = history.at(-1);

  const withTurn = (
    outcome: ChatOutcome,
    action: ChatAction | null,
    targets: ChatTargetRef[],
    plan?: ChatPlan,
    step?: DraftStep,
  ): ChatOutcome => {
    const { correct: _c, again: _a, explain: _e, readBack: _r, ...kept } = plan ?? {};
    const turn: ChatRecord = {
      instruction,
      action,
      summary: turnSummary(outcome),
      ...(plan ? { plan: kept } : {}),
      about: { place, ...(shown ? { language: shown } : {}), targets, ...(step ? { step } : {}) },
      ...(outcome.kind === "prayers" && outcome.blocks > 0 ? { prayers: true } : {}),
    };
    return { ...outcome, turn };
  };

  // 1. What the wording settles.
  const lastChange = [...history].reverse().find((t) => t.changed && t.plan?.action && t.action !== "undo");
  let plan = ruleChatPlan(instruction, context.view, { previous, customSpeakers, speakerNames, lastChange });
  /** The speaker the wording names; the model is never left to choose one. */
  const spoken = plan.speaker;
  if (plan.cancel) return withTurn({ kind: "answer", text: "Okay, I leave it as it is." }, "answer", []);
  if (plan.cannot) return withTurn({ kind: "answer", text: plan.cannot }, "answer", []);

  if (plan.action === "undo") {
    // The step of the last instruction that asked for a change, or nothing:
    // never an older one behind it, and never the user's own.
    const asked = [...said].reverse().find((r) => !r.takenBack && r.action !== "answer" && r.action !== "undo");
    const nothing = "Nothing to undo here. Use Undo in the toolbar (⌘Z) for your own edits.";
    const same = "Nothing to undo: the last instruction changed nothing.";
    let text = nothing;
    if (asked?.about.step) {
      if (steps?.takeBack(asked.about.step)) text = `Undone: ${asked.summary}.`;
    } else if (asked) {
      text = asked.prayers ? "To take that back, press Undo on its answer." : same;
    }
    return withTurn({ kind: "none", text }, "undo", []);
  }
  if (plan.explain) {
    const text = previous
      ? previous.changed
        ? `Because you wrote „${previous.instruction}“, I did this: ${previous.summary}. If that is wrong, say what you meant or type “rückgängig”.`
        : `For „${previous.instruction}“ I answered: ${previous.summary}`
      : "I have not changed anything yet.";
    return withTurn({ kind: "answer", text }, "answer", [...(last?.about.targets ?? [])]);
  }
  const explicit =
    sectionNumbers(instruction).length > 0 || bareNumbers(instruction).length > 0 || context.blocks.length > 0 || Boolean(plan.quote) || meansAll(instruction);
  /** A follow-up of an answer that went to several Prayers: it goes where that went. */
  const spread = wide && !explicit && (plan.followUp || plan.correct || plan.again) ? wide : null;
  if (wide && !spread) history[history.length - 1]!.blocks = still(records.at(-1)!);
  // "Nein, …": planned on the draft as it was before that answer, which is
  // taken back only when the new change is ready (not by Stop or an error).
  const step = records.at(-1)?.about.step;
  const correcting = plan.correct && previous?.changed && step ? steps?.currentStep(step) : undefined;
  const planned = correcting ? correcting.before : draft;
  if (correcting) all.splice(0, all.length, ...importTargets(correcting.before, key));
  const takeBack = () => Boolean(correcting && step && steps!.takeBack(step));

  const resolved = resolveTargets(instruction, plan, all.map((t) => ({ ...t, visible: t.kind !== "left out" })), {
    chips: context.blocks, previous, speakerNames,
  });
  let targets = resolved.targets ? all.filter((t) => resolved.targets!.includes(t.block)) : null;
  plan.explicit = explicit;
  if (plan.readBack) {
    const shown = (targets ?? []).slice(0, 3);
    const more = (targets ?? []).length - shown.length;
    const text =
      shown.length > 0
        ? [...shown.map((t) => `${t.n}. ${t.read}`), ...(more > 0 ? [`And ${more} more.`] : [])].join("\n")
        : "Which block? Name its number, e.g. “Was steht in Block 4?”.";
    return withTurn({ kind: "answer", text }, "answer", here(shown.map((t) => t.block)));
  }

  /** The wording said which Blocks; else the model guesses, and a guess that changed nothing is not followed up. */
  const named = Boolean(targets);

  // A follow-up with nothing here to follow: ask, rather than have the model
  // pick a Block. No turn, so the next instruction asks the same way.
  const titling = plan.action === "setTitle" && Boolean(plan.title);
  if (context.view !== "library" && !spread && !targets && plan.action !== "answer" && !titling) {
    const elsewhere = said.length > 0 && records.length === 0;
    const empty = !previous?.blocks.length;
    if ((elsewhere && refersBack(instruction) && !explicit) || (empty && correctsOrRepeats(instruction))) {
      return {
        kind: "none",
        text: `${elsewhere ? "The last instruction was not about this prayer. " : ""}Which block here? Name its number or words, or select it.`,
      };
    }
  }

  // 2. The model fills the gaps, in one answer with the conversation.
  const needsKind = plan.action === "setKind" && !plan.kind;
  const needsSpeaker = plan.action === "setSpeaker" && !plan.speaker;
  const needsTargets = !targets && plan.action !== "answer" && context.view !== "library" && !(plan.action === "setTitle" && plan.title);
  if (!plan.action || needsKind || needsSpeaker || needsTargets) {
    const model = await modelPlan({
      instruction,
      view: context.view,
      // Not what was stopped or failed: the model was never through with it.
      history: history.filter((t) => t.action !== null),
      all,
      selected: context.blocks,
      known: plan,
      kinds,
      speakers,
      runtime,
      signal,
    });
    // A quote the model made up (not in any section) is dropped.
    if (model.quote && resolved.lookup(model.quote).hits.length === 0) delete model.quote;
    plan = mergeChatPlans(plan, model);
    if (!targets && model.sections?.length && plan.action !== "exclude") {
      const hits = all.filter((t) => model.sections!.includes(t.n));
      if (hits.length > 0) targets = hits;
    }
  }
  if (signal.aborted) throw new Error("Stopped");

  // 3. Decisions for whatever is still open (the model gave no usable plan).
  const action: ChatAction = plan.action ?? ((await pick(runtime, actionBatch(context.view, instruction), signal)) as ChatAction);
  plan = { ...plan, action };
  if (action === "setKind" && !plan.kind) {
    plan.kind = await pick(runtime, choiceBatch("Which kind does the instruction name?", kindOptions(kinds), instruction), signal);
  }
  const unknown = unknownSpeakerName(instruction, customSpeakers, speakerNames);
  if (unknown || (action === "setSpeaker" && !spoken)) {
    const who = unknown ? `There is no speaker “${unknown}”` : "I cannot tell which speaker you mean";
    const text = `${who}; add it with More speakers… (right-click a block), then ask again.`;
    return withTurn({ kind: "answer", text }, "answer", []);
  }

  if (action === "answer" && takeBack()) {
    return withTurn({ kind: "none", text: `Took back: ${previous!.summary}.` }, "undo", []);
  }
  // The model's own words only answer a question: where a change was asked
  // for, the app says that there was none.
  if (action === "answer" && !asksQuestion(instruction)) {
    return withTurn({ kind: "none", text: "Nothing changed. Say it another way, or change it in the text." }, "answer", []);
  }
  if (action === "answer") {
    const chips = all.filter((t) => context.blocks.includes(t.block));
    const shown = (chips.length > 0 ? chips : all)
      .map((t) => `${t.n}. [${t.kind ?? "verse"}${t.speaker ? `, ${t.speaker}` : ""}] ${t.read.replace(/\s+/g, " ").slice(0, 200)}`)
      .join("\n")
      .slice(0, 4000);
    const past = said.filter((t) => t.action !== null).slice(-4).map((t) => `User: ${t.instruction}\nYou: ${t.summary}`).join("\n");
    const user = `${shown}\n\n${past ? `Conversation so far:\n${past}\n\n` : ""}${instruction}`;
    const text = await runtime.generate({ system: answerSystem(context.view), user }, options.onAnswerText ?? (() => {}), signal);
    return withTurn({ kind: "answer", text }, action, here(chips.map((t) => t.block)));
  }

  /** A number or quoted words named here and not found end the instruction. */
  const absent = (): ChatOutcome | null => {
    if (action === "setTitle") return null;
    const missing = resolved.reason(plan);
    return missing ? withTurn({ kind: "none", text: `${missing} Nothing changed.` }, action, []) : null;
  };

  // --- The Library, or the open prayer ---------------------------------
  if (!draft) {
    const library = host.library();
    if (!library) return withTurn({ kind: "none", text: "Open a library first." }, action, []);
    // Blocks named by number or selection are the open prayer's: nothing to ask the model.
    const numbered = sectionNumbers(instruction).length > 0 || bareNumbers(instruction).length > 0 || context.blocks.length > 0;
    /** "nein, …" stays where the answer before went. */
    const followed = !explicit && Boolean(plan.followUp || plan.correct || plan.again) && Boolean(targets?.length);
    const scope =
      spread || !prayer ? "library" : (plainScope(instruction) ?? (numbered || followed ? "prayer" : await pick(runtime, scopeBatch(instruction), signal)));
    if (action !== "setKind" && action !== "setSpeaker" && action !== "removeSpeaker") {
      return withTurn({ kind: "none", text: "That cannot be done by chat here; change it in the text." }, action, []);
    }
    // In every prayer the words are looked for there, not only in this one.
    const notThere = scope !== "library" ? absent() : null;
    if (notThere) return notThere;
    /** `ref`: the Prayer's path (its id may be changed and unsaved), else its id. */
    type Planned = { ref: string; targets: Target[] };
    const planned: Planned[] = [];
    /** Files of the Library that hold no Prayer to look into. */
    let unread = 0;
    if (spread) {
      for (const ref of new Set(spread.map((t) => t.prayer!))) {
        const p = await host.readPrayer(ref);
        const hits = p
          ? prayerTargets(p, shown).filter((t) => spread.some((w) => w.prayer === ref && w.block === t.block && w.wording === wordingOf(t.was!)))
          : [];
        if (hits.length > 0) planned.push({ ref, targets: hits });
      }
    } else if (scope === "library") {
      const quote = plan.quote;
      if (!quote) {
        return withTurn(
          {
            kind: "none",
            text: prayer
              ? "For a change in every prayer, put the text in quotes, e.g. „Ehre sei dem Vater …“."
              : "Open a prayer to change its blocks, or put the text in quotes to change it in every prayer.",
          },
          action,
          [],
        );
      }
      for (const entry of library.entries) {
        const p = !entry.id ? null : await host.readPrayer(entry.path);
        if (!p) {
          unread++;
          continue;
        }
        // A block whose text in some language starts with the quote.
        const { hits } = findWords(prayerTargets(p, shown), holdsWords(quote, "start"));
        if (hits.length > 0) planned.push({ ref: entry.path, targets: hits });
      }
    } else {
      planned.push({ ref: path, targets: targets ?? (await decidedTargets(instruction, all, runtime, signal)) });
    }
    const leftOut =
      unread === 0 ? "" : ` ${unread === 1 ? "1 file" : `${unread} files`} could not be read and ${unread === 1 ? "was" : "were"} left out.`;
    const blocks = planned.reduce((n, p) => n + p.targets.length, 0);
    if (blocks === 0) {
      return withTurn(
        {
          kind: "none",
          text: spread
            ? "Those blocks are not as they were any more; nothing was changed."
            : scope === "library" && plan.quote
              ? `No block in the library starts with „${plan.quote}“.${leftOut}`
              : "I could not tell which blocks you mean. Select them or put their text in quotes.",
        },
        action,
        [],
      );
    }
    let patch: { kind?: string; speaker?: string; removeSpeaker?: true };
    let what: string;
    if (action === "setKind") {
      patch = { kind: plan.kind! };
      what = `Kind ${kindDisplayLabel(plan.kind!)}`;
    } else if (action === "setSpeaker") {
      patch = { speaker: plan.speaker! };
      what = `Speaker ${speakerDisplayLabel(plan.speaker!)}`;
    } else {
      patch = { removeSpeaker: true };
      what = "Speaker removed";
    }
    /** The Prayer it was sent in: another one may be on screen by now. */
    const sentIn = scope === "library" ? "" : `“${prayer!.variants[0]?.title || prayer!.id}”`;
    if (sentIn && !(await host.readPrayer(path))) {
      return withTurn({ kind: "none", text: `${sentIn} is gone meanwhile; nothing was changed.` }, action, []);
    }
    if (signal.aborted) throw new Error("Stopped");
    const answer = await host.tool("prayers.edit", {
      edits: planned.flatMap((p) => p.targets.map((t) => ({ prayer: p.ref, block: t.block, was: t.was, ...patch }))),
    });
    const meant: ChatTargetRef[] = planned.flatMap((p) =>
      p.targets.map((t) => ({ prayer: p.ref, block: t.block, wording: wordingOf(t.was!) })),
    );
    if (!answer.ok) {
      const declined = answer.error === "The user declined the change";
      return withTurn({ kind: "none", text: declined ? "Cancelled. Nothing changed." : answer.error }, action, meant);
    }
    const done = answer.result as PrayerEditResult;
    const count = `${done.blocks} ${done.blocks === 1 ? "block" : "blocks"}`;
    // In one Prayer the Blocks are named, unless some were left.
    const which =
      done.blocks === blocks
        ? `${blocks === 1 ? "block" : "blocks"} ${numberRanges(planned.flatMap((p) => p.targets.map((t) => t.n)))}`
        : count;
    const where = done.changed > 1 ? `${count} in ${done.changed} prayers` : sentIn ? `${which} in ${sentIn}` : count;
    const stayed = (n: number) => (n === 1 ? "was left as it is" : "were left as they are");
    const missed =
      (done.missed ? ` ${done.missed === 1 ? "1 block had" : `${done.missed} blocks had`} changed meanwhile and ${stayed(done.missed)}.` : "") +
      (done.refused ? ` ${done.refused === 1 ? "1 block cannot" : `${done.refused} blocks cannot`} take it and ${stayed(done.refused)}.` : "");
    const outcome =
      done.blocks === 0
        ? done.missed || done.refused
          ? "Nothing changed."
          : `Nothing changed: ${what} is set already.`
        : `Done: ${what} for ${where}. Unsaved until you save.`;
    return withTurn(
      {
        kind: "prayers",
        prayers: done.changed,
        blocks: done.blocks,
        summary: `${outcome}${missed}${leftOut}`,
      },
      action,
      meant,
    );
  }

  // --- The Import draft --------------------------------------------------
  const notThere = absent();
  if (notThere) return notThere;
  // Leaving out is never guessed: the model's pick of sections to leave out is not applied.
  const guessed = !targets;
  if (guessed && action === "exclude") {
    return withTurn(
      { kind: "none", text: "Which blocks should go? Name their numbers or click one. Site menus and footers the import recognized are already left out." },
      action,
      [],
    );
  }
  const chosen = targets ?? (action === "setTitle" && plan.title ? [] : await decidedTargets(instruction, all, runtime, signal));
  const ids = chosen.map((t) => t.block);
  // A typed Block has no number to be called by.
  const numbers = [...new Set(chosen.flatMap((t) => (t.n > 0 ? [t.n] : [])))].sort((a, b) => a - b);
  const summary = chatPlanSummary(plan, numbers, speakerName);
  if (chosen.length === 0 && !(action === "setTitle" && plan.title)) {
    const here = /\b(hier|this one|this here|das hier)\b/iu.test(instruction);
    return withTurn(
      {
        kind: "none",
        text: here
          ? `${summary}: click the block you mean in the editor, then send again.`
          : `${summary}: I could not tell which blocks you mean. Select them, name their numbers or quote their text.`,
      },
      action,
      [],
    );
  }
  const numberOf = (block: string) => chosen.find((t) => t.block === block)?.n ?? 0;
  let skipped: Array<{ block: string; reason: string }> = [];
  /** New wording by the model, per block. */
  const rewritten: Array<{ block: string; text: string }> = [];
  const rewrite = action === "editText" && plan.replacement === undefined;
  if (rewrite) {
    for (const t of chosen.slice(EDITS_AT_ONCE)) {
      skipped.push({ block: t.block, reason: `is past the ${EDITS_AT_ONCE} blocks changed at once; ask again for it` });
    }
    for (const t of chosen.slice(0, EDITS_AT_ONCE)) {
      if (!planned!.blocks.find((b) => b.id === t.block)?.content[key]) {
        skipped.push({ block: t.block, reason: "has no text in that language" });
        continue;
      }
      const text = await runtime.generate(
        { system: EDIT_SYSTEM, user: `Instruction: ${instruction}\n\nParagraph:\n${t.text}`, maxTokens: Math.max(64, t.text.length) },
        () => {},
        signal,
      );
      rewritten.push({ block: t.block, text });
    }
  }
  if (signal.aborted) throw new Error("Stopped");

  // Read now: typed meanwhile stays, and another import is not touched.
  let current = host.importDraft();
  const gone = (text: string) => withTurn({ kind: "none", text }, action, here(ids));
  if (!current) return gone("That import is closed; nothing was changed.");
  // Still the last step: the change goes on what was before it. Else the user
  // has worked since, and it goes on top of that.
  const undoing = correcting && step ? steps!.currentStep(step) : undefined;
  if (undoing) current = undoing.before;
  if (!current.variants.some((v) => v.key === key)) return gone("That language is not in the import any more; nothing was changed.");
  const blockIn = (d: ImportDraft, id: string) => d.blocks.find((b) => b.id === id);
  for (const id of ids) {
    if (!blockIn(current, id)) skipped.push({ block: id, reason: "was changed meanwhile and is left as it is" });
  }
  // What a choice was made about is what it changes: a Block written anew, joined or parted since is left.
  const stale = new Set(
    rewrite
      ? []
      : ids.filter((id) => {
          const [then, now] = [blockIn(planned!, id), blockIn(current!, id)];
          return Boolean(then && now && (!sameDraft(then.content, now.content) || draftBlockVisible(planned!, then) !== draftBlockVisible(current!, now)));
        }),
  );
  for (const block of stale) skipped.push({ block, reason: "was changed meanwhile and is left as it is" });
  let ops: ImportOp[] = [];
  if (rewrite) {
    for (const { block, text } of rewritten) {
      const [then, now] = [blockIn(planned!, block), blockIn(current, block)];
      if (!now) continue;
      if (draftBlockPlainText(planned!, then!, key) !== draftBlockPlainText(current, now, key)) {
        skipped.push({ block, reason: "was changed meanwhile and is left as it is" });
        continue;
      }
      const edit = text ? editTextOps(current, block, key, text) : [];
      if (edit.length === 0) skipped.push({ block, reason: "the model left the wording as it was" });
      ops.push(...edit);
    }
  } else {
    const done = chatImportOps(current, plan, ids.filter((id) => !stale.has(id)), speakerName, key);
    ops = done.ops;
    skipped.push(...done.skipped);
  }
  // Words and notes are of one language: it is named where there are several.
  const words = ["setTitle", "note", "editText", "removeText", "split"].includes(action) || ops.some((op) => op.op === "setNote");
  const changedIn = [...new Set(ops.flatMap((op) => ("variant" in op && typeof op.variant === "string" ? [op.variant] : [])))];
  const language =
    words && current.variants.length > 1
      ? (changedIn.length > 0 ? changedIn : [key])
          .map((k) => variantName(current.variants.find((v) => v.key === k)!, current.variants))
          .join(", ")
      : undefined;
  // Quoted words that stand in another language than the one shown: it is named.
  const found = plan.quote ? resolved.lookup(plan.quote) : undefined;
  const foundIn = found?.hits.some((t) => ids.includes(t.block)) ? found.languages : [];
  const note = language ?? (foundIn.length > 0 ? `found in ${foundIn.join(", ")}` : undefined);
  const understood = note ? `${summary} (${note})` : summary;
  const reasons = skipped.map((s) => ({ n: numberOf(s.block), reason: s.reason }));
  const back = () => Boolean(undoing && takeBack());
  const nothing = (why: string) =>
    back()
      ? withTurn({ kind: "none", text: `Took back the last change. Nothing else changed: ${why}.` }, "undo", [])
      : withTurn({ kind: "none", text: `${understood}. Nothing changed: ${why}.` }, action, here(named ? ids : []), plan);
  if (ops.length === 0) return nothing(reasons.length > 0 ? groupSkips(reasons) : "there was nothing to do");
  // A correction that comes to the same as the answer before: leave it be.
  const again = undoing && applyImportOps(undoing.before, ops, { by: "model" });
  // Who decided, and a speaker's name declared along the way, are no change the user sees.
  const seen = (d: ImportDraft) => ({
    ...d,
    nextBlock: 0,
    blocks: d.blocks.map(({ origin: _by, ...b }) => b),
    variants: d.variants.map(({ speakers: _names, ...v }) => v),
  });
  if (again && again.ok && sameDraft(seen(again.draft), seen(undoing!.after))) {
    return withTurn({ kind: "none", text: `${understood}. Nothing changed: it is like that already.` }, action, here(ids), plan);
  }
  const undone = back();
  const before = host.importDraft()!;
  const answer = await host.tool("import.apply", { ops });
  if (!answer.ok) {
    const took = undone ? "Took back the last change. " : "";
    return withTurn({ kind: "none", text: `${took}${understood}. ${answer.error}` }, action, here(ids), plan);
  }
  const after = host.importDraft()!;
  // No step, so nothing this answer could take back.
  if (after === before) {
    const same = "it is like that already";
    return undone
      ? withTurn({ kind: "none", text: `Took back the last change. Nothing else changed: ${same}.` }, "undo", [])
      : withTurn({ kind: "none", text: `${understood}. Nothing changed: ${same}.` }, action, here(ids), plan);
  }
  return withTurn(
    {
      kind: "import",
      changes: draftChanges(before, after),
      before,
      after,
      understood: undone ? `${understood} (instead of the last change)` : understood,
      skipped: reasons,
      ...(language ? { language } : {}),
    },
    action,
    here(ids),
    plan,
    { before, after },
  );
}

/** One Decision per block: does the instruction apply to it? */
async function decidedTargets(instruction: string, all: Target[], runtime: DecisionRuntime, signal: AbortSignal): Promise<Target[]> {
  const batch = targetBatch(instruction, all.map((t) => ({ block: t.block, text: t.read })));
  const answers = await decide(runtime, batch, signal, chatTuning.targetsPerPrompt);
  return all.filter((_, i) => (answers[i]?.[0] ?? 0) >= 0.5);
}
