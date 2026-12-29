/**
 * What Import needs from the app around it (`ImportHostApi`, the part beyond
 * the editor's host) on nsh: the Built-in model in its own process, the OCR
 * language packs and fetching a web page, over the `toolkit-import` extension.
 */
import { readAssistantOn } from "@orthodox-prayer-toolkit/editor/assistantPrefs";
import { subscribe } from "./api";
import { ModelProcess, PackStore, Web } from "toolkit-import";
import type { ImportHostApi, ModelDeviceInfo, ModelJobMessage, ModelStatus, OcrLanguageStatus } from "@orthodox-prayer-toolkit/import/host";
import type { PrayerToolkitApi } from "@orthodox-prayer-toolkit/editor/host";
import { BUILT_IN_MODEL } from "@orthodox-prayer-toolkit/import/builtInModel/modelCatalog";
import { OCR_LANGUAGES, ocrPackEntry } from "@orthodox-prayer-toolkit/import/importDraft/ocrCatalog";
import { fetchSource, PDF_FETCH_MAX_BYTES, SOURCE_FETCH_MAX_BYTES } from "@orthodox-prayer-toolkit/import/importDraft/sourceFetch";
import type { DecisionPrompt } from "@orthodox-prayer-toolkit/core";

type Listeners<T> = Set<(value: T) => void>;

function emit<T>(set: Listeners<T>, value: T): void {
  for (const listener of [...set]) listener(value);
}

// --- Downloads ----------------------------------------------------------

/** One download folder entry, and the follower of its running download. */
const dataDir = (): string => process.dataDir ?? "";

type Pack = { store: PackStore; running: Promise<void> | null };

function follow(pack: Pack, changed: () => void): Promise<void> {
  if (pack.running) return pack.running;
  pack.store.start();
  pack.running = (async () => {
    for (;;) {
      const status = await pack.store.next();
      changed();
      if (status === null) break;
    }
  })().finally(() => {
    pack.running = null;
    changed();
  });
  changed();
  return pack.running;
}

// --- The Built-in model -------------------------------------------------

const modelListeners: Listeners<ModelStatus> = new Set();
let model: Pack | null = null;

const modelPack = (): Pack =>
  (model ??= { store: new PackStore(dataDir(), "models", JSON.stringify(BUILT_IN_MODEL)), running: null });

/** The Assistant turned off: the model counts as absent, whatever lies on disk. */
function modelStatus(): ModelStatus {
  const status = JSON.parse(modelPack().store.status()) as ModelStatus;
  return readAssistantOn() ? status : { ...status, state: "absent", received: 0 };
}
const modelChanged = () => emit(modelListeners, modelStatus());
const modelFile = (): string | null => (readAssistantOn() ? (modelPack().store.installedFiles()[0] ?? null) : null);

let process_: ModelProcess | null = null;
const modelProcess = (): ModelProcess => (process_ ??= new ModelProcess());

const decisionListeners: Listeners<ModelJobMessage> = new Set();
const deviceListeners: Listeners<ModelDeviceInfo> = new Set();
/** Jobs still waiting for their `done` or `error`. */
const open = new Set<number>();
let reading = false;
let deviceSeen = "";

function device(): ModelDeviceInfo | null {
  const raw = process_?.device();
  // On a Mac Metal is all there is: no GPUs beside the ones in use.
  return raw ? { ...(JSON.parse(raw) as Omit<ModelDeviceInfo, "others">), others: [] } : null;
}

function noticeDevice(): void {
  const raw = process_?.device() ?? "";
  if (raw === deviceSeen) return;
  deviceSeen = raw;
  const now = device();
  if (now) emit(deviceListeners, now);
}

async function readMessages(): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    while (open.size > 0) {
      const line = await modelProcess().next();
      if (line === null) break;
      const message = JSON.parse(line) as ModelJobMessage;
      if (message.type === "done" || message.type === "error") open.delete(message.job);
      noticeDevice();
      emit(decisionListeners, message);
    }
  } finally {
    reading = false;
  }
}

function sendJob(job: number, request: Record<string, unknown>): void {
  const modelPath = modelFile();
  if (!modelPath) throw new Error("The Built-in model is not installed");
  open.add(job);
  modelProcess().run(job, JSON.stringify({ ...request, job, modelPath }));
  void readMessages();
}

/** The Assistant was turned off: the download pauses, the process ends; the file stays. */
export function stopBuiltInModel(): void {
  model?.store.cancel();
  process_?.stop();
  // Who waits for an answer is told that none comes.
  for (const job of open) emit(decisionListeners, { type: "error", job, message: "The Assistant was turned off" });
  open.clear();
  modelChanged();
}

// --- Language packs -----------------------------------------------------

const ocrListeners: Listeners<OcrLanguageStatus[]> = new Set();
const packs = new Map<string, Pack>();

function ocrPack(code: string): Pack {
  let pack = packs.get(code);
  if (pack) return pack;
  const entry = ocrPackEntry(code);
  if (!entry) throw new Error(`No language pack for “${code}”`);
  pack = { store: new PackStore(dataDir(), "ocr", JSON.stringify(entry)), running: null };
  packs.set(code, pack);
  return pack;
}

function ocrLanguages(): OcrLanguageStatus[] {
  return OCR_LANGUAGES.map(({ code, name }) => {
    const status = JSON.parse(ocrPack(code).store.status()) as ModelStatus;
    return {
      code,
      name,
      size: status.model.size,
      state: status.state,
      received: status.received,
      ...(status.message ? { message: status.message } : {}),
    };
  });
}

/** The installed pack files of the languages, for a scan job. */
export function ocrPackFiles(codes: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    codes.map((code) => {
      const file = ocrPack(code).store.installedFiles()[0];
      if (!file) throw new Error(`The language pack “${code}” is not downloaded`);
      return [code, file];
    }),
  );
}

const ocrChanged = () => emit(ocrListeners, ocrLanguages());

// --- Web pages ----------------------------------------------------------

/** `fetch` for `sourceFetch.ts`, over Rust: every redirect is checked there. */
const nativeFetch = async (url: unknown): Promise<Response> => {
  let page;
  try {
    page = await Web.fetch(String(url), SOURCE_FETCH_MAX_BYTES, PDF_FETCH_MAX_BYTES, 20_000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "timeout") throw Object.assign(new Error(message), { name: "AbortError" });
    throw new Error(message);
  }
  const headers: Record<string, string> = { "content-type": page.contentType };
  return {
    ok: page.status >= 200 && page.status < 300,
    status: page.status,
    url: page.url,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    arrayBuffer: async () => page.bytes,
  } as unknown as Response;
};

export const importApi: Omit<ImportHostApi, keyof PrayerToolkitApi> = {
  getModelStatus: async () => modelStatus(),
  downloadModel: async () => {
    void follow(modelPack(), modelChanged);
  },
  cancelModelDownload: async () => modelPack().store.cancel(),
  removeModel: async () => {
    process_?.stop();
    modelPack().store.remove();
    modelChanged();
  },
  onModelStatus: (cb) => subscribe(modelListeners, cb),
  getModelDevice: async () => {
    const modelPath = modelFile();
    if (!modelPath) return null;
    modelProcess().probe(JSON.stringify({ type: "probe", modelPath }));
    for (let i = 0; i < 100 && !device(); i++) await new Promise((r) => setTimeout(r, 100));
    return device();
  },
  onModelDevice: (cb) => subscribe(deviceListeners, cb),
  startDecision: async (job: number, prompt: DecisionPrompt) => sendJob(job, { type: "decide", prompt }),
  startGenerate: async (job, request) => sendJob(job, { type: "generate", request }),
  cancelDecision: async (job) => process_?.cancel(job),
  onDecision: (cb) => subscribe(decisionListeners, cb),
  getOcrLanguages: async () => ocrLanguages(),
  downloadOcrLanguage: (code) => follow(ocrPack(code), ocrChanged),
  cancelOcrDownload: async (code) => ocrPack(code).store.cancel(),
  removeOcrLanguage: async (code) => {
    ocrPack(code).store.remove();
    ocrChanged();
  },
  onOcrLanguages: (cb) => subscribe(ocrListeners, cb),
  fetchSource: (url) =>
    fetchSource(url, nativeFetch as typeof fetch, (bytes, charset) => Web.decode(bytes, charset), { pdf: true }),
};
