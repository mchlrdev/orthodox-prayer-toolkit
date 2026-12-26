/** What a tool is: one definition with its schema and its code. */
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { AgentHost, LibraryInfo, Question, QuestionKind } from "./host";
import type { Schema } from "./schema";

/** A problem the caller can act on; reaches it as a tool error. */
export class ToolError extends Error {}

/** The user said no. */
export class Declined extends ToolError {}

export type ToolContext = {
  host: AgentHost;
  /** The open Library; throws when there is none. */
  library(): LibraryInfo;
  /**
   * Ask the user before a write, unless they allowed this kind until the app
   * closes. Throws when declined, or when the Library changed meanwhile.
   */
  confirm(question: Omit<Question, "allowAlways">): Promise<void>;
  /** `work` waits for the user (a question, a file chooser): a late answer says so. */
  asks<T>(work: () => Promise<T>): Promise<T>;
  /** Keep what was read under a revision, to report later changes. */
  remember(revision: string, prayer: Prayer): void;
  recall(revision: string): Prayer | undefined;
  /** The last steps an agent made per prayer, so undo never takes the user's. */
  steps: AgentSteps;
  /** The outcome of a call that waits for the user. */
  request(id: string, waitMs: number): Promise<RequestState>;
};

export type AgentStep = { before: Prayer; after: Prayer };
export type AgentSteps = Map<string, { done: AgentStep[]; undone: AgentStep[] }>;

export type RequestState = {
  status: "waiting" | "done" | "failed";
  result?: unknown;
  error?: string;
};

export type Annotations = {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: false;
};

export type Tool<A = never> = {
  name: string;
  title: string;
  description: string;
  input: Schema<A>;
  output: Schema<unknown>;
  annotations: Annotations;
  /**
   * The call changes something and may ask the user: such calls run one at a
   * time and answer "waiting" when the user takes long.
   */
  waits?: boolean | ((args: A) => boolean);
  run(context: ToolContext, args: A): Promise<Record<string, unknown>>;
};

export function defineTool<A>(tool: Tool<A>): Tool<unknown> {
  return tool as unknown as Tool<unknown>;
}

export const READ_ONLY: Annotations = { readOnlyHint: true, openWorldHint: false };

export const writes = (options: { destructive?: boolean; idempotent?: boolean } = {}): Annotations => ({
  readOnlyHint: false,
  destructiveHint: options.destructive === true,
  idempotentHint: options.idempotent === true,
  openWorldHint: false,
});

export type { QuestionKind };
