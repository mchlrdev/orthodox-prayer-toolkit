import { utilityProcess, type UtilityProcess } from "electron";
import type { TypesetCompileResult, TypesetPdfOptions } from "../typesetService";
import type { TypesetReply, TypesetRequest } from "./typesetWorker";

/** Stop the engine after this long without a request (print view left open, idle). */
const IDLE_MS = 10 * 60 * 1000;
/** A request taking longer than this means the engine hangs: restart it. */
const REQUEST_TIMEOUT_MS = 2 * 60 * 1000;

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type Body =
  | { type: "compile"; source: string }
  | { type: "svg"; page: number; hash?: string }
  | { type: "pdf"; source: string; options: TypesetPdfOptions }
  | { type: "profile"; bytes: Uint8Array };

type Child = { proc: UtilityProcess; pending: Map<number, Pending> };

/** How the engine process is started; replaced in tests. */
export type Fork = (workerPath: string) => UtilityProcess;

const defaultFork: Fork = (workerPath) =>
  utilityProcess.fork(workerPath, [], { serviceName: "Print engine" });

/**
 * Starts the print engine process on demand and stops it when the print view
 * closes (or after a long idle time).
 *
 * A fresh process (after idle, a crash or a hang) first sets the last source
 * that compiled without errors again, so it holds the same pages as the old
 * one and page requests never meet an empty engine.
 */
export function createTypesetProcess(
  workerPath: string,
  options: { fork?: Fork; idleMs?: number; timeoutMs?: number } = {},
) {
  const fork = options.fork ?? defaultFork;
  const idleMs = options.idleMs ?? IDLE_MS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let child: Child | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let nextId = 1;
  /** The last source that compiled without errors; replayed after a restart. */
  let lastSource: string | null = null;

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
    // The engine serializes requests, so this runs before anything below.
    if (lastSource !== null) post(created, { type: "compile", source: lastSource }, null);
    return created;
  }

  function call<T>(body: Body): Promise<T> {
    if (idle) clearTimeout(idle);
    idle = setTimeout(stop, idleMs);
    return new Promise<T>((resolve, reject) => {
      // Start first: a fresh process replays the previous source, not this one.
      const target = start();
      const source = body.type === "compile" || body.type === "pdf" ? body.source : null;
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
        if (source !== null && (body.type === "pdf" || (value as TypesetCompileResult).ok)) lastSource = source;
        resolve(value as T);
      };
      id = post(target, body, { resolve: done, reject, timer });
    });
  }

  return {
    compile: (source: string) => call<TypesetCompileResult>({ type: "compile", source }),
    pageSvg: (page: number, hash?: string) => call<string>({ type: "svg", page, hash }),
    /** Sets `source` and makes its PDF in one step; it becomes the last source. */
    pdf: (source: string, pdfOptions: TypesetPdfOptions) =>
      call<Uint8Array>({ type: "pdf", source, options: pdfOptions }),
    inspectProfile: (bytes: Uint8Array) => call<{ description: string }>({ type: "profile", bytes }),
    /** Print view closed: end the process and forget the book. */
    close: () => {
      lastSource = null;
      stop();
    },
    stop,
  };
}
