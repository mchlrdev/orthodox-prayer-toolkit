/** An in-memory app for tool tests: files, unsaved drafts with undo, answers. */
import {
  applyImportOps,
  type ImportOp,
  createImportDraft,
  importDraftToPrayer,
  readText,
  type ImportDraft,
  resolveDisplayTitle,
  resolveStyles,
  validate,
  type KindStyle,
  type Prayer,
  type StyleMap,
} from "@orthodox-prayer-toolkit/core";
import Ajv2020 from "ajv/dist/2020";
import type { AgentHost, Answer, DocumentName, OpenState, Question } from "../src/host";
import { createRuntime, type RuntimeOptions } from "../src/runtime";

export function prayer(id: string, patch: Partial<Prayer> = {}): Prayer {
  return {
    id,
    type: "prayer",
    variants: [
      { lang: "de", variant: "standard", title: `Titel ${id}`, license: "CC0", source: "test" },
      { lang: "cu", variant: "standard", title: `Слово ${id}`, license: "CC0", source: "test" },
    ],
    structure: [
      { id: "h1", kind: "heading", translations: [{ lang: "de", variant: "standard", text: "Ostertroparion" }] },
      {
        id: "v1",
        kind: "verse",
        translations: [
          { lang: "de", variant: "standard", lines: ["Christus ist erstanden", "von den Toten."] },
          { lang: "cu", variant: "standard", lines: ["Христос воскресе"] },
        ],
      },
      { id: "v2", kind: "verse", translations: [{ lang: "de", variant: "standard", lines: ["Ehre sei dem Vater. Amen."] }] },
    ],
    ...patch,
  };
}

type Draft = { prayer: Prayer; saved: Prayer; past: Prayer[]; future: Prayer[]; diskConflict?: "changed" };

export function fakeHost(prayers: Prayer[] = [prayer("ostern"), prayer("abend")]) {
  const drafts = new Map<string, Draft>(prayers.map((p) => [p.id, { prayer: p, saved: p, past: [], future: [] }]));
  const invalid = new Set<string>();
  let overrides: StyleMap = {};
  const state = {
    key: "lib-1",
    open: null as OpenState | null,
    draft: null as ImportDraft | null,
    drafted: 0,
    sorting: false,
    unfinished: undefined as string | undefined,
    busy: false,
    /** Typed in the app and not yet in the draft. */
    waiting: [] as ImportOp[],
    /** What the file the user picks holds; null when they cancel. */
    file: "One line.\n\nAnother line." as string | null,
    /** Answers to questions, in order; then "yes". */
    answers: [] as (Answer | Promise<Answer>)[],
    questions: [] as Question[],
    notices: [] as string[],
    undo: undefined as undefined | (() => void),
    shown: [] as unknown[],
    saveTo: "/chosen/file" as string | null,
    savedFiles: [] as { name: string; content: string | Uint8Array }[],
    drafts,
    invalid,
    /** The user types: a change outside the tools. */
    type(id: string, change: (p: Prayer) => Prayer) {
      const d = drafts.get(id)!;
      d.past.push(d.prayer);
      d.prayer = change(d.prayer);
      d.future = [];
    },
  };

  const host: AgentHost = {
    appVersion: "9.9.9",
    library: () => ({
      key: state.key,
      name: "Test Library",
      defaultVariant: { lang: "de", variant: "standard" },
      problems: [],
      prayers: [...drafts.entries()].map(([id, d]) => ({
        id,
        title: resolveDisplayTitle(d.prayer, null),
        variants: d.prayer.variants.map(({ lang, variant }) => ({ lang, variant })),
        kinds: [...new Set(d.prayer.structure.map((b) => b.kind))],
        unsaved: d.prayer !== d.saved,
        valid: !invalid.has(id),
        ...(invalid.has(id) ? { problem: "Invalid JSON" } : {}),
      })),
    }),
    files: (id) => (drafts.has(id) ? [`${id}.json`] : []),
    async load(id) {
      const d = drafts.get(id);
      if (!d) return null;
      if (invalid.has(id)) return { invalid: [{ path: "/", message: "Invalid JSON" }] };
      return { prayer: d.prayer, unsaved: d.prayer !== d.saved, ...(d.diskConflict ? { diskConflict: d.diskConflict } : {}) };
    },
    open: () => (state.draft ? null : state.open),
    importing: () =>
      state.draft ? { id: `d${state.drafted}`, draft: state.draft, sorting: state.sorting, unfinished: state.unfinished } : null,
    busy: () => state.busy,
    flush() {
      const ops = state.waiting.splice(0);
      if (ops.length === 0) return;
      const written = applyImportOps(state.draft!, ops);
      if (written.ok) state.draft = written.draft;
    },
    async importSource(request) {
      const from = request.from;
      if ("column" in from) return { problem: "No columns here" };
      const text = "file" in from ? state.file : "text" in from ? from.text : from.html;
      if (text === null) return { problem: "The user chose no file" };
      const byAgent = !("file" in from);
      const source = { ...readText(text, { id: request.add ? "s2" : "s1", name: byAgent ? "Handed over by an agent" : "file.txt" }), ...(byAgent ? { byAgent: true as const } : {}) };
      const variant = { lang: request.lang, variant: request.variant, source: request.origin ?? "" };
      if (!request.add) {
        state.draft = createImportDraft({ sources: [source], variant });
        state.drafted += 1;
        return {};
      }
      const added = applyImportOps(state.draft!, [
        { op: "addVariant", variant },
        { op: "addSource", source, variant: "v2" },
        { op: "pairByOrder", variant: "v2" },
      ]);
      if (!added.ok) return { problem: added.error };
      state.draft = added.draft;
      return {};
    },
    applyImport(ops) {
      const before = state.draft!;
      const result = applyImportOps(before, ops, { by: "agent" });
      if (!result.ok) return { problem: result.error };
      state.draft = result.draft;
      return { undo: () => void (state.draft = before) };
    },
    async saveImport(ops) {
      const result = applyImportOps(state.draft!, ops, { by: "agent" });
      if (!result.ok) return { problem: result.error };
      const saved = importDraftToPrayer(result.draft);
      drafts.set(saved.id, { prayer: saved, saved, past: [], future: [] });
      state.draft = null;
      return {};
    },
    async edit(changes) {
      const next = changes.map(({ id, apply }) => ({ id, prayer: apply(drafts.get(id)!.prayer) }));
      for (const { id, prayer: p } of next) state.type(id, () => p);
      return next;
    },
    async step(id, direction) {
      const d = drafts.get(id)!;
      const [from, to] = direction === "undo" ? [d.past, d.future] : [d.future, d.past];
      const value = from.pop();
      if (value) {
        to.push(d.prayer);
        d.prayer = value;
      }
    },
    async save(ids) {
      for (const id of ids) drafts.get(id)!.saved = drafts.get(id)!.prayer;
      return {};
    },
    async create(p) {
      drafts.set(p.id, { prayer: p, saved: p, past: [], future: [] });
      return {};
    },
    async remove(id) {
      drafts.delete(id);
      return {};
    },
    styles: () => ({ resolved: resolveStyles({ discoveredKinds: ["refrain"], libraryOverrides: overrides }), overrides, problems: [] }),
    async setStyle(kind, style) {
      overrides = { ...overrides, [kind]: { ...resolveStyles({ discoveredKinds: [kind] })[kind], ...overrides[kind], ...style } as KindStyle };
      return {};
    },
    async resetStyle(kind) {
      const { [kind]: _, ...rest } = overrides;
      overrides = rest;
      return {};
    },
    async show(id, options) {
      state.shown.push({ id, ...options });
      if (state.open?.id !== id) state.open = { id, columns: [], selection: null, openedByAgent: true };
      return {};
    },
    accept(ids) {
      if (state.open && ids.includes(state.open.id)) state.open = { ...state.open, openedByAgent: false };
    },
    async ask(question) {
      state.questions.push(question);
      return state.answers.shift() ?? "yes";
    },
    async saveFile(name, content) {
      state.savedFiles.push({ name, content });
      return state.saveTo;
    },
    document: (name: DocumentName) => `# ${name}`,
    notify(message, undo) {
      state.notices.push(message);
      if (undo) state.undo = undo;
    },
  };
  return { host, state };
}

const ajv = new Ajv2020({ strict: false });

/** The runtime plus a caller that checks results against the output schema, as SDK clients do. */
export function setup(prayers?: Prayer[], options?: RuntimeOptions) {
  const { host, state } = fakeHost(prayers);
  const runtime = createRuntime(host, options);
  async function call(name: string, args: unknown = {}) {
    const outcome = await runtime.call(name, args);
    if (!outcome) throw new Error(`no tool ${name}`);
    if (outcome.ok) {
      const tool = runtime.tools.find((t) => t.name === name)!;
      const schema = tool.waits
        ? { type: "object", anyOf: [tool.output.json, { type: "object", required: ["status", "request"] }] }
        : tool.output.json;
      const check = ajv.compile(schema);
      if (!check(outcome.result)) throw new Error(`${name} broke its output schema: ${ajv.errorsText(check.errors)}`);
    }
    return outcome;
  }
  /** The result of a call that must succeed. */
  async function ok(name: string, args?: unknown): Promise<any> {
    const outcome = await call(name, args);
    if (!outcome.ok) throw new Error(`${name}: ${outcome.error}`);
    return outcome.result;
  }
  /** The message of a call that must fail. */
  async function fail(name: string, args?: unknown): Promise<string> {
    const outcome = await call(name, args);
    if (outcome.ok) throw new Error(`${name} succeeded: ${JSON.stringify(outcome.result)}`);
    return outcome.error;
  }
  const revision = async (id: string): Promise<string> => (await ok("prayer_read", { prayer: id })).revision;
  const edit = async (id: string, ops: unknown[]) => ok("prayers_edit", { edits: [{ prayer: id, revision: await revision(id), ops }] });
  const blocks = (id: string) => state.drafts.get(id)!.prayer.structure;
  return { host, state, runtime, call, ok, fail, revision, edit, blocks, validate };
}
