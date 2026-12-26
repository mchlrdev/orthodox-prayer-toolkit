/**
 * What Import needs from the app around it, beyond the editor's host: the
 * Built-in model and the OCR language packs (download, keep, run) and fetching
 * a web page the user named. Each app implements it on its
 * `window.prayerToolkit`.
 *
 * Reading a file is not here: each app has its own file handles (bytes in
 * Electron, paths in the native app), and both turn what they read into
 * Source segments with the pure readers of `importDraft/`.
 */

import type { DecisionPrompt } from "@orthodox-prayer-toolkit/core";
import { getToolkitApi, type PrayerToolkitApi } from "@orthodox-prayer-toolkit/editor/host";

export type ModelState =
  | "absent"
  | "paused"
  | "downloading"
  | "verifying"
  | "installed"
  | "error"
  /** Browser dev: no download; a stand-in model answers instead. */
  | "stand-in";

export type ModelStatus = {
  model: { name: string; version: string; size: number };
  state: ModelState;
  /** Bytes of this version on disk (complete files plus partial downloads). */
  received: number;
  /** While downloading. */
  bytesPerSecond?: number;
  /** An older installed version: the app update brought a new model. */
  previousVersion?: string;
  /** For `error`. */
  message?: string;
  /** The files are (or came from) a copy already on this computer (native app). */
  local?: boolean;
};

/** Where the Built-in model runs. */
export type ModelDevice = {
  /** All layers on the GPU, some of them, or none. */
  placement: "gpu" | "partial" | "cpu";
  backend: "metal" | "cuda" | "vulkan" | null;
  /** The GPUs in use; on the CPU, the ones that were tried. */
  gpus: string[];
  /** Every GPU the runtime sees, used or not. */
  listed: string[];
  /** The GPU was tried and did not have enough memory (or refused). */
  fallback: boolean;
  /** False while this is only what a load would pick; the model is not loaded yet. */
  loaded: boolean;
};

/** A device plus the GPUs of this computer the model does not use. */
export type ModelDeviceInfo = ModelDevice & { others: string[] };

export type GenerateRequest = {
  system: string;
  user: string;
  maxTokens?: number;
  /** JSON schema the answer must follow (a grammar holds the model to it). */
  json?: object;
};

/** Answer to a running model job. */
export type ModelJobMessage =
  | { type: "item"; job: number; index: number; probabilities: number[] }
  | { type: "text"; job: number; text: string }
  | { type: "done"; job: number; text?: string }
  | { type: "error"; job: number; message: string };

export type OcrLanguageStatus = {
  code: string;
  name: string;
  size: number;
  state: ModelState;
  received: number;
  message?: string;
};

export type FetchedSource = {
  /** Final URL after redirects. */
  url: string;
  contentType: string;
  text: string;
  /** The bytes, when the address is a PDF and the app reads those. */
  pdf?: Uint8Array;
};

export type ImportHostApi = PrayerToolkitApi & {
  /** The Built-in model: status, download (resumes), cancel (keeps the partial file), delete. */
  getModelStatus: () => Promise<ModelStatus>;
  downloadModel: () => Promise<void>;
  cancelModelDownload: () => Promise<void>;
  removeModel: () => Promise<void>;
  onModelStatus: (cb: (status: ModelStatus) => void) => () => void;
  /** Where the Built-in model runs (null: not installed or unknown), and when that changes. */
  getModelDevice: () => Promise<ModelDeviceInfo | null>;
  onModelDevice: (cb: (device: ModelDeviceInfo) => void) => () => void;
  /** Decisions on the Built-in model (in its own process); answers arrive per item. */
  startDecision: (job: number, prompt: DecisionPrompt) => Promise<void>;
  /** Free text from the Built-in model; chunks arrive as "text" messages on `onDecision`. */
  startGenerate: (job: number, request: GenerateRequest) => Promise<void>;
  cancelDecision: (job: number) => Promise<void>;
  onDecision: (cb: (message: ModelJobMessage) => void) => () => void;
  /** Tesseract language packs for scans: download on demand, kept for offline use. */
  getOcrLanguages: () => Promise<OcrLanguageStatus[]>;
  downloadOcrLanguage: (code: string) => Promise<void>;
  cancelOcrDownload: (code: string) => Promise<void>;
  removeOcrLanguage: (code: string) => Promise<void>;
  onOcrLanguages: (cb: (languages: OcrLanguageStatus[]) => void) => () => void;
  /** Fetch a web page for the import (http/https, size-capped). */
  fetchSource: (url: string) => Promise<FetchedSource>;
};

export const getImportApi = (): ImportHostApi => getToolkitApi() as ImportHostApi;
