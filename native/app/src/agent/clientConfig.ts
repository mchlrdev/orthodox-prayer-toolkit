/** What the user pastes into an agent to connect it. */
export const SERVER_NAME = "orthodox-prayer-toolkit";

export const endpoint = (port: number): string => `http://127.0.0.1:${port}/mcp`;

export function claudeCommand(port: number, key: string): string {
  return `claude mcp add --scope user --transport http ${SERVER_NAME} ${endpoint(port)} --header "Authorization: Bearer ${key}"`;
}

/** The `mcpServers` form of Cursor, Claude Code's `.mcp.json` and others. */
export function clientJson(port: number, key: string): string {
  const server = { type: "http", url: endpoint(port), headers: { Authorization: `Bearer ${key}` } };
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: server } }, null, 2);
}
