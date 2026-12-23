import { utilityProcess, type UtilityProcess } from "electron";
import type { TypesetCompileResult, TypesetFiles, TypesetPdfOptions, TypesetSlot } from "../typesetService";
import type { TypesetReply, TypesetRequest } from "./typesetWorker";

/** Stop the engine after this long without a request (print view left open, idle). */
const IDLE_MS = 10 * 60 * 1000;
/**
 * After the print view closes the process stays this long with the book and
 * Typst's cache, so opening it again sets the pages warm (a long book takes
 * seconds cold); then it ends and its memory is freed.
 */
const KEEP_AFTER_CLOSE_MS = 3 * 60 * 1000;
/** A process started only to warm up (Print pointed at, not opened) stops sooner. */
const WARM_IDLE_MS = 2 * 60 * 1000;
/** A request taking longer than this means the engine hangs: restart it. */
const REQUEST_TIMEOUT_MS = 2 * 60 * 1000;

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type Body =
  | { type: "compile"; source: string; slot: TypesetSlot }
  | { type: "svg"; page: number; hash?: string; slot: TypesetSlot }
  | { type: "pdf"; source: string; options: TypesetPdfOptions; slot: TypesetSlot }
  | { type: "profile"; bytes: Uint8Array }
  | { type: "families" }
  | { type: "files"; files: TypesetFiles }
  | { type: "fontDir"; dir: string }
  | { type: "warm" };

type Child = { proc: UtilityProcess; pending: Map<number, Pending> };

/** How the engine process is started; replaced in tests. */
export type Fork = (workerPath: string) => UtilityProcess;

const defaultFork: Fork = (workerPath) =>
  utilityProcess.fork(workerPath, [], { serviceName: "Print engine" });

/**
 * Starts the print engine process on demand and stops it when the print view
 * closes (or after a long idle time).
 *
 * A fresh process (after idle, a crash or a hang) first gets the files and
 * sets the last source that compiled without errors again, so it holds the
 * same pages as the old one and page requests never meet an empty engine.
 */
export function createTypesetProcess(
  workerPath: string,
  options: { fork?: Fork; idleMs?: number; warmIdleMs?: number; keepMs?: number; timeoutMs?: number } = {},
) {
  const fork = options.fork ?? defaultFork;
  const idleMs = options.idleMs ?? IDLE_MS;
  const warmIdleMs = options.warmIdleMs ?? Math.min(WARM_IDLE_MS, idleMs);
  const keepMs = options.keepMs ?? KEEP_AFTER_CLOSE_MS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let child: Child | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let nextId = 1;
  /** Per slot, the last source that compiled without errors; replayed after a restart. */
  const lastSource = new Map<TypesetSlot, string>();
  /** The files the book reads (images); given to a fresh process too. */
  let lastFiles: TypesetFiles | null = null;
  /** Font folders added (Libraries' `fonts/`); a fresh process scans them too. */
  const fontDirs = new Set<string>();

  const failAll = (target: Child, message: string) => {
    for (const entry of target.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(message));
    }
    target.pending.clear();
  };

  /** Ends the process; its open requests fail at once. */
  const stop = () => {
    if (idle) clearTimeout(idle);
    idle = null;
    const current = child;
    child = null;
    if (!current) return;
    failAll(current, "The print engine was stopped.");
    current.proc.kill();
  };

  function post(target: Child, body: Body, track: Pending | null): number {
    const id = nextId++;
    if (track) target.pending.set(id, track);
    target.proc.postMessage({ id, ...body } as TypesetRequest);
    return id;
  }

  function start(): Child {
    if (child) return child;
    const proc = fork(workerPath);
    const created: Child = { proc, pending: new Map() };
    proc.on("message", (reply: TypesetReply) => {
      const entry = created.pending.get(reply.id);
      if (!entry) return;
      created.pending.delete(reply.id);
      clearTimeout(entry.timer);
      if (reply.ok) entry.resolve(reply.value);
      else entry.reject(new Error(reply.error));
    });
    proc.on("exit", (code) => {
      if (child === created) child = null;
      failAll(created, `The print engine stopped (code ${code}).`);
    });
    child = created;
    // The engine serializes requests, so these run before anything below.
    for (const dir of fontDirs) post(created, { type: "fontDir", dir }, null);
    if (lastFiles !== null) post(created, { type: "files", files: lastFiles }, null);
    for (const [slot, source] of lastSource) post(created, { type: "compile", source, slot }, null);
    return created;
  }

  const armIdle = (ms: number) => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(stop, ms);
  };

  function call<T>(body: Body): Promise<T> {
    armIdle(idleMs);
    return new Promise<T>((resolve, reject) => {
      // Start first: a fresh process replays the previous source, not this one.
      const target = start();
      const set = body.type === "compile" || body.type === "pdf" ? { source: body.source, slot: body.slot } : null;
      let id = 0;
      const timer = setTimeout(() => {
        target.pending.delete(id);
        reject(new Error("The print engine did not answer in time."));
        // A hung engine: restart it; the next request replays the source.
        if (child === target) stop();
      }, timeoutMs);
      const done = (value: unknown) => {
        // A source with errors leaves the engine's pages as they were, so
        // the source to replay stays the last good one.
        if (set !== null && (body.type === "pdf" || (value as TypesetCompileResult).ok)) lastSource.set(set.slot, set.source);
        resolve(value as T);
      };
      id = post(target, body, { resolve: done, reject, timer });
    });
  }

  return {
    compile: (source: string, slot: TypesetSlot = "main") => call<TypesetCompileResult>({ type: "compile", source, slot }),
    pageSvg: (page: number, hash?: string, slot: TypesetSlot = "main") => call<string>({ type: "svg", page, hash, slot }),
    /** Sets `source` and makes its PDF in one step; it becomes the slot's last source. */
    pdf: (source: string, pdfOptions: TypesetPdfOptions, slot: TypesetSlot = "main") =>
      call<Uint8Array>({ type: "pdf", source, options: pdfOptions, slot }),
    inspectProfile: (bytes: Uint8Array) => call<{ description: string }>({ type: "profile", bytes }),
    families: () => call<string[]>({ type: "families" }),
    /** Replaces the files (images) the book reads. */
    setFiles: (files: TypesetFiles) => {
      const done = call<void>({ type: "files", files });
      // After the call: a process it starts must not get them twice.
      lastFiles = files;
      return done;
    },
    /** Adds the fonts of a folder; kept for every later process. How many were new. */
    addFontDir: (dir: string) => {
      const done = call<number>({ type: "fontDir", dir });
      // After the call: a process it starts must not scan it twice.
      fontDirs.add(dir);
      return done;
    },
    /**
     * Starts the process and its font scan ahead of the print view (Print
     * pointed at), so opening does not wait for them. Does nothing while a
     * process runs; one started here stops after a shorter idle time.
     */
    warm: () => {
      if (child) return;
      armIdle(warmIdleMs);
      post(start(), { type: "warm" }, null);
    },
    /**
     * Print view closed: the process ends after `keepMs` (opening the view
     * again before then finds it warm), and the book is forgotten with it.
     */
    close: () => {
      const forget = () => {
        lastSource.clear();
        lastFiles = null;
        stop();
      };
      if (!child || keepMs <= 0) {
        forget();
        return;
      }
      if (idle) clearTimeout(idle);
      idle = setTimeout(forget, keepMs);
    },
    stop,
  };
}
