import type { DecisionBatch, DecisionPrompt } from "@orthodox-prayer-toolkit/core";
import type { GenerateRequest, ModelJobMessage } from "../host";
import { getImportApi } from "../host";

/** Answers Decisions and writes free text: the Built-in model (desktop) or the stand-in model. */
export type DecisionRuntime = {
  decide: (
    batch: DecisionBatch,
    prompt: DecisionPrompt,
    onItem: (index: number, probabilities: number[]) => void,
    signal: AbortSignal,
  ) => Promise<void>;
  /** Free text: chat answers, translations, explicit text changes. */
  generate: (request: GenerateRequest, onText: (chunk: string) => void, signal: AbortSignal) => Promise<string>;
};

let nextJob = 1;

/**
 * Run one job in the model process and follow its messages until it ends.
 * Cancelling ends the wait at once: the process may still be loading.
 */
function job(
  start: (id: number) => Promise<void>,
  onMessage: (message: ModelJobMessage) => void,
  signal: AbortSignal,
): Promise<string> {
  const api = getImportApi();
  const id = nextJob++;
  return new Promise<string>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Stopped"));
    const end = () => {
      unsub();
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      end();
      void api.cancelDecision(id);
      reject(new Error("Stopped"));
    };
    const unsub = api.onDecision((message) => {
      if (message.job !== id) return;
      if (message.type === "item" || message.type === "text") {
        onMessage(message);
        return;
      }
      end();
      if (message.type === "done") resolve(message.text ?? "");
      else reject(new Error(message.message));
    });
    signal.addEventListener("abort", onAbort);
    start(id).then(
      () => {
        // The first cancel may have come before the job was there.
        if (signal.aborted) void api.cancelDecision(id);
      },
      (error: unknown) => {
        end();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** The Built-in model in its own process (via the main process). */
export function builtInModelRuntime(): DecisionRuntime {
  const api = getImportApi();
  return {
    async decide(_batch, prompt, onItem, signal) {
      await job(
        (id) => api.startDecision(id, prompt),
        (m) => {
          if (m.type === "item") onItem(m.index, m.probabilities);
        },
        signal,
      );
    },
    generate(request, onText, signal) {
      return job(
        (id) => api.startGenerate(id, request),
        (m) => {
          if (m.type === "text") onText(m.text);
        },
        signal,
      );
    },
  };
}
