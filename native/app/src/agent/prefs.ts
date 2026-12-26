/** Agent access settings, stored with the app's other settings. */
export type AgentPrefs = {
  enabled: boolean;
  /** Fixed, so an agent is set up once. */
  port: number;
  /** Empty until first switched on. */
  key: string;
};

export const DEFAULT_PORT = 47615;
export const STORAGE_KEY = "orthodox-prayer-toolkit.agent-access";

export function loadAgentPrefs(): AgentPrefs {
  let stored: Partial<AgentPrefs> = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<AgentPrefs>;
  } catch {
    // Unreadable: off, as never set.
  }
  const port = stored.port ?? 0;
  return {
    enabled: stored.enabled === true,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT,
    key: typeof stored.key === "string" ? stored.key : "",
  };
}

export function saveAgentPrefs(prefs: AgentPrefs): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}
