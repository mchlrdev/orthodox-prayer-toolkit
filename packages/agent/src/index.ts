/**
 * Agent access: an MCP server over an {@link AgentHost}. Transport and guard
 * are native (`native/app/ext/agent-server`).
 */
import type { AgentHost } from "./host";
import { createProtocol } from "./protocol";
import { createRuntime, type RuntimeOptions } from "./runtime";

export type * from "./host";
export { ToolError } from "./tool";
export { INSTRUCTIONS, LEGACY_VERSIONS, MODERN_VERSION, type HttpRequest, type HttpResponse } from "./protocol";
export { LOG_SIZE, WAIT_MS, type CallRecord } from "./runtime";
export { TOOLS } from "./tools";

export function createAgentServer(host: AgentHost, options: RuntimeOptions = {}) {
  const runtime = createRuntime(host, options);
  return {
    /** Answer one HTTP request the guard let through. */
    handle: createProtocol(host, runtime),
    /** The last calls, newest first. */
    log: runtime.log,
    onLog: runtime.onLog,
    close: runtime.close,
  };
}
