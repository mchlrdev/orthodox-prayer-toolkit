/** A wait for the model ends when it is cancelled, whatever its process says. */
import { afterEach, describe, expect, it } from "vitest";
import type { ModelJobMessage } from "../src/host";
import { builtInModelRuntime } from "../src/builtInModel/decisionRuntime";

/** A model process that answers only what the test tells it to. */
function helper(started: Promise<void> = Promise.resolve()) {
  const sent: string[] = [];
  const listeners = new Set<(message: ModelJobMessage) => void>();
  let job = 0;
  (globalThis as { window?: unknown }).window = {
    prayerToolkit: {
      startGenerate: (id: number) => {
        job = id;
        sent.push("start");
        return started;
      },
      cancelDecision: async () => void sent.push("cancel"),
      onDecision: (listener: (message: ModelJobMessage) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
  const say = (message: Omit<Extract<ModelJobMessage, { type: "text" }>, "job"> | { type: "done" | "error"; message?: string }) =>
    listeners.forEach((l) => l({ ...message, job } as ModelJobMessage));
  return { sent, say, listening: () => listeners.size };
}

const ask = (signal: AbortSignal, onText: (chunk: string) => void = () => {}) =>
  builtInModelRuntime().generate({ system: "", user: "" }, onText, signal);

afterEach(() => delete (globalThis as { window?: unknown }).window);

describe("Stop", () => {
  it("starts no job when it came first", async () => {
    const process = helper();
    await expect(ask(AbortSignal.abort())).rejects.toThrow("Stopped");
    expect(process.sent).toEqual([]);
  });

  it("ends the wait for a process that says nothing (waiting, loading, at the start)", async () => {
    const process = helper();
    const abort = new AbortController();
    const answer = ask(abort.signal);
    await Promise.resolve(); // the job has arrived
    abort.abort();
    await expect(answer).rejects.toThrow("Stopped");
    expect(process.sent).toEqual(["start", "cancel"]);
    expect(process.listening()).toBe(0);
  });

  it("cancels again once a job that was still on its way has arrived", async () => {
    let arrived!: () => void;
    const process = helper(new Promise<void>((resolve) => (arrived = resolve)));
    const abort = new AbortController();
    const answer = ask(abort.signal);
    abort.abort();
    await expect(answer).rejects.toThrow("Stopped");
    arrived();
    await Promise.resolve();
    expect(process.sent).toEqual(["start", "cancel", "cancel"]);
  });

  it("in the middle of an answer drops what still comes", async () => {
    const process = helper();
    const abort = new AbortController();
    const text: string[] = [];
    const answer = ask(abort.signal, (chunk) => text.push(chunk));
    process.say({ type: "text", text: "a" });
    abort.abort();
    process.say({ type: "text", text: "b" });
    process.say({ type: "done" });
    await expect(answer).rejects.toThrow("Stopped");
    expect(text).toEqual(["a"]);
  });

  it("is not needed when the process was killed: its error ends the wait", async () => {
    const process = helper();
    const answer = ask(new AbortController().signal);
    process.say({ type: "error", message: "The model process stopped." });
    await expect(answer).rejects.toThrow("The model process stopped.");
  });
});
