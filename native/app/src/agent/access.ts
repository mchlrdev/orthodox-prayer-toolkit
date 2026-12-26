/** Agent access on and off: the server, its requests and the settings' state. */
import { computed, effect, signal, untracked } from "nsh";
import { AgentFiles, AgentServer } from "agent-server";
import { createAgentServer, type CallRecord } from "../../../../packages/agent/src";
import { liveSession, persisted } from "../app/store";
import { liveImports } from "../import/store";
import { settingsSaved } from "../platform/localStorage";
import { toast } from "../ui/Feedback";
import { createHost } from "./host";
import { loadAgentPrefs, saveAgentPrefs, STORAGE_KEY, type AgentPrefs } from "./prefs";
import { withdrawQuestion } from "./question";

export type AccessState =
  | { kind: "off" }
  | { kind: "listening"; port: number }
  | { kind: "error"; message: string; portTaken: boolean };

export const agentPrefs = persisted<AgentPrefs>(loadAgentPrefs, saveAgentPrefs);
export const accessState = signal<AccessState>({ kind: "off" });
export const recentCalls = signal<readonly CallRecord[]>([]);

const PORTS_TO_TRY = 20;

type Running = { server: AgentServer; agent: ReturnType<typeof createAgentServer> };
let running: Running | null = null;

const prefs = () => untracked(() => agentPrefs());

// updates: a restart waits for calls under way (src/updates/app.ts).
let calls = 0;
export const agentCalls = (): number => calls;

async function serve({ server, agent }: Running): Promise<void> {
  for (;;) {
    const request = await server.next();
    if (!request) return;
    const { id, body, protocolVersion, method, name } = request;
    calls++;
    agent
      .handle({ body, protocolVersion, method, name })
      .then((answer) => server.respond(id, answer.status, answer.body ?? undefined))
      .catch((error: unknown) => {
        console.error("Agent request failed", error);
        server.respond(id, 500);
      })
      .finally(() => calls--);
  }
}

function stop(): void {
  if (!running) return;
  running.agent.close();
  withdrawQuestion();
  running.server.stop();
  running = null;
}

/** Listen on the stored port, when switched on. */
function start(): void {
  stop();
  const { enabled, port, key: stored } = prefs();
  if (!enabled) {
    accessState.set({ kind: "off" });
    return;
  }
  try {
    const key = stored || AgentFiles.newKey();
    if (!stored) agentPrefs.set({ ...prefs(), key });
    const server = new AgentServer(port, key);
    const agent = createAgentServer(createHost());
    agent.onLog(() => recentCalls.set([...agent.log()]));
    running = { server, agent };
    accessState.set({ kind: "listening", port: server.port });
    void serve(running);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    accessState.set({ kind: "error", message, portTaken: message.includes("already in use") });
  }
}

/** Once, when the app starts. */
export function startAgentAccess(): void {
  // An open question is about one Library and one import: another of either answers it "no".
  const asked = computed(() => `${liveSession().library?.root}\n${liveImports().draft.session}`);
  effect(() => {
    asked();
    untracked(withdrawQuestion);
  });
  if (prefs().enabled) start();
}

/** What the user switched must hold after a restart, or they must know it does not. */
async function confirmStored(what: string): Promise<void> {
  if (await settingsSaved(STORAGE_KEY)) return;
  toast({ color: "accent", title: "Not saved", message: `${what} could not be stored. After a restart the old setting applies again.`, autoClose: 15_000 });
}

export function setAgentAccess(enabled: boolean): void {
  agentPrefs.set({ ...prefs(), enabled });
  start();
  void confirmStored(enabled ? "Agent access being on" : "Agent access being off");
}

/** The next free port; agents have to be told about it. */
export function useAnotherPort(): void {
  const first = prefs().port;
  for (let port = first + 1; port <= first + PORTS_TO_TRY && port < 65536; port++) {
    agentPrefs.set({ ...prefs(), port });
    start();
    if (untracked(() => accessState()).kind === "listening") return;
  }
  agentPrefs.set({ ...prefs(), port: first });
  start();
}

/**
 * The old key stops working at once. Starting over also closes open questions
 * and forgets "Allow until the app closes".
 */
export function newKey(): void {
  agentPrefs.set({ ...prefs(), key: AgentFiles.newKey() });
  start();
  void confirmStored("The new key");
}
