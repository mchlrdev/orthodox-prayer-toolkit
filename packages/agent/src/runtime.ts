/**
 * Running tools: argument checks, one write at a time, questions to the user,
 * "waiting" answers, and the log of recent calls.
 */
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { AgentHost, LibraryInfo, QuestionKind } from "./host";
import * as s from "./schema";
import { Declined, ToolError, type AgentSteps, type RequestState, type Tool, type ToolContext } from "./tool";
import { TOOLS } from "./tools";

/** MCP clients give up after about a minute. */
export const WAIT_MS = 40_000;
const MAX_QUEUED = 8;
const MAX_REQUESTS = 50;
const MAX_SNAPSHOTS = 60;
export const LOG_SIZE = 20;

export type Outcome = { ok: true; result: Record<string, unknown> } | { ok: false; error: string; declined?: true };

export type CallRecord = { at: number; tool: string; outcome: "ok" | "error" | "declined" | "waiting" };

export const waitingResult = s.object({
  status: s.literal("waiting"),
  request: s.string(),
  message: s.string(),
});

export type RuntimeOptions = { waitMs?: number; now?: () => number; tools?: Tool<unknown>[] };

export function createRuntime(host: AgentHost, options: RuntimeOptions = {}) {
  const waitMs = options.waitMs ?? WAIT_MS;
  const now = options.now ?? Date.now;
  const tools = options.tools ?? TOOLS;
  const grants = new Set<QuestionKind>();
  const snapshots = new Map<string, Prayer>();
  const steps: AgentSteps = new Map();
  const requests = new Map<string, { state: RequestState; done: Promise<void> }>();
  const log: CallRecord[] = [];
  const logListeners = new Set<() => void>();
  let libraryKey: string | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let queued = 0;
  /** Questions and file choosers open in the app. */
  let asking = 0;
  let serial = 0;
  let closed = false;

  const logged = () => logListeners.forEach((listener) => listener());
  const note = (tool: string, outcome: CallRecord["outcome"]): CallRecord => {
    const entry = { at: now(), tool, outcome };
    log.unshift(entry);
    if (log.length > LOG_SIZE) log.pop();
    logged();
    return entry;
  };
  const outcomeOf = (o: Outcome): CallRecord["outcome"] => (o.ok ? "ok" : o.declined ? "declined" : "error");

  function library(): LibraryInfo {
    const open = host.library();
    if (!open) throw new ToolError("No Library is open in the app. Ask the user to open one.");
    return open;
  }

  /** What was read or undone belongs to one Library. */
  function follow(key: string | undefined): void {
    if (key === libraryKey) return;
    libraryKey = key;
    snapshots.clear();
    steps.clear();
  }

  async function asks<T>(work: () => Promise<T>): Promise<T> {
    asking++;
    try {
      return await work();
    } finally {
      asking--;
    }
  }

  function contextFor(key: string | undefined): ToolContext {
    const stillHere = () => {
      if (closed) throw new ToolError("Agent access was turned off; nothing was changed");
      if (host.library()?.key !== key) throw new ToolError("Another Library was opened meanwhile; nothing was changed");
    };
    return {
      host,
      library,
      asks,
      async confirm(question) {
        stillHere();
        if (!grants.has(question.kind)) {
          const allowAlways = question.kind !== "delete" && question.kind !== "import";
          const answer = await asks(() => host.ask({ ...question, allowAlways }));
          // Turning access off closes the question; that is not the user's no.
          stillHere();
          if (answer === "no") throw new Declined("The user declined; nothing was changed. Do not try again unless they ask.");
          if (answer === "always" && allowAlways) grants.add(question.kind);
        }
        stillHere();
      },
      remember(revision, prayer) {
        snapshots.delete(revision);
        snapshots.set(revision, prayer);
        if (snapshots.size > MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value!);
      },
      recall: (revision) => snapshots.get(revision),
      steps,
      async request(id, wait) {
        const request = requests.get(id);
        if (!request) throw new ToolError(`No request "${id}"`);
        if (request.state.status === "waiting") await within(request.done, wait);
        return request.state;
      },
    };
  }

  async function execute(tool: Tool<unknown>, args: unknown): Promise<Outcome> {
    const key = host.library()?.key;
    follow(key);
    try {
      return { ok: true, result: await tool.run(contextFor(key), args as never) };
    } catch (error) {
      if (error instanceof ToolError) {
        return { ok: false, error: error.message, ...(error instanceof Declined ? { declined: true as const } : {}) };
      }
      console.error(`Tool ${tool.name} failed`, error);
      return { ok: false, error: `The app failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  /** Run after every earlier write; answer "waiting" when the user takes long. */
  async function executeQueued(tool: Tool<unknown>, args: unknown): Promise<Outcome> {
    if (queued >= MAX_QUEUED) {
      note(tool.name, "error");
      return { ok: false, error: "Too many changes are waiting for the user; wait for them (request_result)" };
    }
    queued++;
    const key = host.library()?.key;
    const job = queue.then(async (): Promise<Outcome> => {
      try {
        if (closed) return { ok: false, error: "Agent access was turned off; nothing was changed" };
        if (host.library()?.key !== key) {
          return { ok: false, error: "Another Library was opened meanwhile; nothing was changed" };
        }
        return await execute(tool, args);
      } finally {
        queued--;
      }
    });
    queue = job.catch(() => undefined);

    const quick = await within(job, waitMs);
    if (quick) {
      note(tool.name, outcomeOf(quick));
      return quick;
    }
    const id = `r${++serial}`;
    const entry = note(tool.name, "waiting");
    const state: RequestState = { status: "waiting" };
    const request = {
      state,
      done: job.then((o) => {
        state.status = o.ok ? "done" : "failed";
        if (o.ok) state.result = o.result;
        else state.error = o.error;
        entry.outcome = outcomeOf(o);
        logged();
      }),
    };
    requests.set(id, request);
    if (requests.size > MAX_REQUESTS) requests.delete(requests.keys().next().value!);
    return {
      ok: true,
      result: {
        status: "waiting",
        request: id,
        message:
          asking > 0
            ? "A question is open in the app. Tell the user, then call request_result. Do not repeat this call."
            : "Still running in the app. Call request_result for the outcome. Do not repeat this call.",
      },
    };
  }

  return {
    tools,
    /** Null for a tool that does not exist. */
    async call(name: string, args: unknown): Promise<Outcome | null> {
      const tool = tools.find((t) => t.name === name);
      if (!tool) return null;
      const value = args ?? {};
      const problem = tool.input.check(value, "");
      if (problem) {
        note(name, "error");
        return { ok: false, error: problem };
      }
      const waits = typeof tool.waits === "function" ? tool.waits(value as never) : tool.waits === true;
      if (waits) return executeQueued(tool, value);
      const outcome = await execute(tool, value);
      note(name, outcomeOf(outcome));
      return outcome;
    },
    log: (): readonly CallRecord[] => log,
    onLog(listener: () => void): () => void {
      logListeners.add(listener);
      return () => logListeners.delete(listener);
    },
    /** Agent access is turned off: open questions change nothing any more. */
    close(): void {
      closed = true;
      grants.clear();
    },
  };
}

export type Runtime = ReturnType<typeof createRuntime>;

/** The promise's value, or null after `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
