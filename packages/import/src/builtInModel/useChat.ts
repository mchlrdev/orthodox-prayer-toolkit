import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatView } from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { hostAtSend, type ChatHost, type ChatOverrides, type ChatUndo, type ConfirmRequest } from "./chatHost";
import type { useImportDraft } from "../importDraft/useImportDraft";
import type { ChatRecord } from "./chatAbout";
import { runInstruction, type ChatOutcome } from "./chatInstruction";
import { availableRuntime } from "./useFirstDraft";

export type ChatChip = { block: string; label: string };

export type ChatMessage =
  | { id: number; role: "user"; text: string; chips: ChatChip[] }
  | {
      id: number;
      role: "assistant";
      /** Streaming or final text. */
      text: string;
      pending?: boolean;
      outcome?: ChatOutcome;
      /** "Answer n" for answers that changed the Import draft. */
      answer?: number;
      undone?: boolean;
      /** A change of Library Prayers: its Undo, and what that left out. */
      takeBack?: ChatUndo;
      leftOut?: string;
      /** The "remember for future imports?" card was answered. */
      hintAnswered?: boolean;
      /** …or turned down. */
      hintDismissed?: boolean;
      /** A Tool waiting for the user's yes. */
      confirm?: ConfirmRequest & { resolve: (ok: boolean) => void; answered?: boolean };
    };

export type Chat = {
  messages: ChatMessage[];
  running: boolean;
  /** `language`: the one shown, which the instruction is about. */
  send: (text: string, view: ChatView, chips: ChatChip[], language?: ActiveVariant) => Promise<void>;
  stop: () => void;
  undo: (id: number) => void;
  canUndo: (id: number) => boolean;
  answerConfirm: (id: number, ok: boolean) => void;
  /** Close an answer's "remember?" card (Remember or No). */
  answerHint: (id: number) => void;
  dismissHint: (id: number) => void;
  /** The answer whose changes are marked in the import view (null = none). */
  highlighted: number | null;
  hideHighlight: () => void;
};

/**
 * The Chat pane's conversation: each instruction runs on the Built-in model
 * (or the stand-in) through the Tool directory. Import changes come from the
 * model (origin "model", one undo step); confirmations show as cards.
 * The conversation belongs to the open Library and Import draft.
 */
export function useChat(
  /** The app's tools with what the chat changes about them. */
  hostWith: (overrides: ChatOverrides) => ChatHost,
  importDraft: ReturnType<typeof useImportDraft>,
  /** The open Library's root. */
  library: string | null,
): Chat {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [highlighted, setHighlighted] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const answers = useRef(0);
  /** The conversation so far, for follow-ups ("entferne das", "nein, Leser"). */
  const turns = useRef<ChatRecord[]>([]);
  const hostRef = useRef(hostWith);
  hostRef.current = hostWith;
  const importRef = useRef(importDraft);
  importRef.current = importDraft;

  /** Counts the conversations: an answer that comes late belongs to none. */
  const conversation = useRef(0);

  // Another Library, or a new or discarded draft, starts a new conversation: old
  // answers would mark and undo blocks of what is gone (block ids repeat). An
  // open question is answered "no".
  useEffect(() => {
    conversation.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setMessages([]);
    setHighlighted(null);
    answers.current = 0;
    turns.current = [];
  }, [importDraft.session, library]);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const patch = (id: number, change: Partial<Extract<ChatMessage, { role: "assistant" }>>) =>
    setMessages((list) => list.map((m) => (m.id === id && m.role === "assistant" ? { ...m, ...change } : m)));

  /** The answer whose step this was is taken back: its card and its turn say so. */
  const tookBack = (after: unknown) => {
    for (const turn of turns.current) if (turn.about.step?.after === after) turn.takenBack = true;
    setMessages((list) =>
      list.map((m) => (m.role === "assistant" && m.outcome?.kind === "import" && m.outcome.after === after ? { ...m, undone: true } : m)),
    );
  };

  const send = useCallback(async (text: string, view: ChatView, chips: ChatChip[], language?: ActiveVariant) => {
    const instruction = text.trim();
    if (!instruction) return;
    const userId = nextId.current++;
    const replyId = nextId.current++;
    const asked = conversation.current;
    setMessages((list) => [
      ...list,
      { id: userId, role: "user", text: instruction, chips },
      { id: replyId, role: "assistant", text: "", pending: true },
    ]);
    const abort = new AbortController();
    abortRef.current = abort;
    setRunning(true);
    const session = importRef.current.currentSession();
    const sameImport = () => importRef.current.currentSession() === session;
    // Taken now, before anything waits: what the instruction is about.
    const chatHost = hostAtSend(
      hostRef.current({
        changed: (takeBack) => patch(replyId, { takeBack }),
        applyImportOps: (ops) => sameImport() && importRef.current.apply(ops, { origin: { by: "model" } }),
        // The card's press answers; Stop and a new conversation answer "no".
        confirm: (request) =>
          new Promise<boolean>((resolve) => {
            if (abort.signal.aborted) return resolve(false);
            const answer = (ok: boolean) => {
              abort.signal.removeEventListener("abort", stopped);
              patch(replyId, { confirm: { ...request, resolve, answered: true } });
              resolve(ok);
            };
            const stopped = () => answer(false);
            abort.signal.addEventListener("abort", stopped);
            patch(replyId, { confirm: { ...request, resolve: answer } });
          }),
      }),
      sameImport,
    );
    let streamed = "";
    try {
      const runtime = await availableRuntime();
      if (!runtime) {
        patch(replyId, { pending: false, text: "Download the Built-in model to use the assistant." });
        return;
      }
      const outcome = await runInstruction({
        instruction,
        context: { view, blocks: chips.map((c) => c.block), language },
        runtime,
        host: chatHost,
        signal: abort.signal,
        history: turns.current,
        // "rückgängig" / "nein, …": exactly the step an answer made.
        steps: {
          currentStep: (step) => sameImport() ? importRef.current.currentStep(step) : null,
          takeBack: (step) => {
            if (!sameImport() || !importRef.current.takeBack(step)) return false;
            tookBack(step.after);
            return true;
          },
        },
        onAnswerText: (chunk) => {
          streamed += chunk;
          patch(replyId, { text: streamed });
        },
      });
      if (conversation.current !== asked) return;
      if (outcome.turn) turns.current = [...turns.current, outcome.turn].slice(-8);
      if (outcome.kind === "import") {
        answers.current += 1;
        patch(replyId, { pending: false, outcome, answer: answers.current, text: "" });
        setHighlighted(replyId);
      } else {
        patch(replyId, {
          pending: false,
          outcome,
          text: outcome.kind === "answer" || outcome.kind === "none" ? outcome.text : "",
        });
      }
    } catch (error) {
      patch(replyId, {
        pending: false,
        text: abort.signal.aborted ? "Stopped." : `The model stopped: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
        setRunning(false);
      }
    }
  }, []);

  const find = (id: number) => messages.find((m) => m.id === id && m.role === "assistant") as
    | Extract<ChatMessage, { role: "assistant" }>
    | undefined;

  const canUndo = (id: number) => {
    const m = find(id);
    if (!m || m.undone) return false;
    if (m.outcome?.kind === "prayers") return m.takeBack?.stands() === true;
    return m.outcome?.kind === "import" && !!importDraft.currentStep(m.outcome);
  };

  return {
    messages,
    running,
    send,
    stop: () => abortRef.current?.abort(),
    undo: (id) => {
      if (!canUndo(id)) return;
      const takeBack = find(id)?.takeBack;
      if (takeBack) {
        // Marked before it runs: a second press does nothing.
        patch(id, { takeBack: undefined });
        void takeBack.run().then(({ undone, message }) => patch(id, { undone: undone > 0, leftOut: message }));
        return;
      }
      const outcome = find(id)!.outcome;
      if (outcome?.kind !== "import" || !importDraft.takeBack(outcome)) return;
      tookBack(outcome.after);
      if (highlighted === id) setHighlighted(null);
    },
    canUndo,
    answerConfirm: (id, ok) => {
      const m = find(id);
      if (!m?.confirm || m.confirm.answered) return;
      m.confirm.resolve(ok);
    },
    answerHint: (id) => patch(id, { hintAnswered: true }),
    dismissHint: (id) => patch(id, { hintDismissed: true }),
    highlighted,
    hideHighlight: () => setHighlighted(null),
  };
}
