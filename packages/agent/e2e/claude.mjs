/**
 * A real agent in the real app: `claude -p` (Haiku) does three small jobs over
 * MCP on a copy of the example Library, started from an empty folder with only
 * this server. Questions in the app are answered "Allow". Costs API usage.
 *
 *   node packages/agent/e2e/claude.mjs [job numbers, default 1 2 3]
 */
import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CLOSE, LIBRARY, OPEN_SETTINGS, PORT, WORK, prefs, sleep, ui, withApp } from "./harness.mjs";

const SERVER = "orthodox-prayer-toolkit";
const url = `http://127.0.0.1:${PORT}/mcp`;
const file = (id) => readFileSync(join(LIBRARY, `${id}.json`), "utf8");

/** The copy gets a typo for job 2. */
function prepare() {
  const path = join(LIBRARY, "ostergebete.json");
  writeFileSync(path, readFileSync(path, "utf8").replace("Christus ist erstanden", "Christus ist erstandne"));
}

const jobs = [
  {
    ask: "Which prayers are in the open library, and in which language editions is each? Answer briefly.",
    verify: async (answer) => /oster/i.test(answer) && /prokop/i.test(answer) && /(dank|thanksgiving|communion)/i.test(answer) && /\ben\b|english/i.test(answer),
  },
  {
    ask: "In the Ostergebete there is a spelling mistake in the German Paschal Troparion. Find it, fix it and save the prayer.",
    verify: async () => !file("ostergebete").includes("erstandne") && file("ostergebete").includes("Christus ist erstanden"),
  },
  {
    ask: "Add a heading that reads 'Schlusswort' in German at the very end of the Prokopios troparion. Do not save it.",
    verify: async (_answer, client) => {
      const read = await client.callTool({ name: "prayer_read", arguments: { prayer: "tropar-prokopios" } });
      const last = read.structuredContent.blocks.at(-1);
      return last.kind === "heading" && JSON.stringify(last.text).includes("Schlusswort") && read.structuredContent.unsaved && !file("tropar-prokopios").includes("Schlusswort");
    },
  },
];

function runClaude(folder, ask, log) {
  const env = { ...process.env, ENABLE_TOOL_SEARCH: "false" };
  delete env.CLAUDECODE;
  const out = openSync(log, "w");
  const child = spawn(
    "claude",
    [
      "-p", ask,
      "--model", "claude-haiku-5-5",
      "--mcp-config", join(folder, "mcp.json"),
      "--strict-mcp-config",
      "--tools", "",
      "--allowedTools", `mcp__${SERVER}`,
      "--setting-sources", "",
      "--no-session-persistence",
      "--output-format", "stream-json",
      "--verbose",
      "--max-budget-usd", "0.5",
    ],
    { cwd: folder, env, stdio: ["ignore", out, out] },
  );
  return { child, done: new Promise((resolve) => child.on("close", resolve)).finally(() => closeSync(out)) };
}

/** Say yes to whatever the app asks, and note what it asked. */
function answerQuestions(asked) {
  const out = ui(`if (app.shows("id:agent-question")) { await app.wait(600);
    console.log("ASKED " + app.texts().find((t) => t.endsWith("?")));
    await app.press("id:agent-allow"); }`);
  const match = /ASKED (.*)/.exec(out);
  if (match) asked.push(match[1]);
}

let failed = 0;
async function main() {
  ui(`${OPEN_SETTINGS} await app.press("id:nav:agent"); await app.press("id:agent-enabled");
    await app.press("id:agent-setup"); await app.waitFor("text:${url}"); ${CLOSE} await app.wait(300);`);
  const { key } = prefs();
  const folder = mkdtempSync(join(tmpdir(), "opt-agent-"));
  writeFileSync(
    join(folder, "mcp.json"),
    JSON.stringify({ mcpServers: { [SERVER]: { type: "http", url, headers: { Authorization: `Bearer ${key}` } } } }),
  );
  const client = new Client({ name: "verify", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  const wanted = process.argv.slice(2).map(Number);
  try {
    for (const [i, job] of jobs.entries()) {
      if (wanted.length > 0 && !wanted.includes(i + 1)) continue;
      const log = join(WORK, `claude-${i + 1}.jsonl`);
      const asked = [];
      const started = Date.now();
      const run = runClaude(folder, job.ask, log);
      while (run.child.exitCode === null) {
        await sleep(1500);
        answerQuestions(asked);
        if (Date.now() - started > 240_000) run.child.kill();
      }
      await run.done;
      const lines = readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
      const uses = lines.flatMap((l) => (l.type === "assistant" ? l.message.content.filter((c) => c.type === "tool_use") : []));
      const errors = lines.flatMap((l) => (l.type === "user" ? [l.message.content].flat().filter((c) => c.is_error) : []));
      const result = lines.find((l) => l.type === "result");
      const answer = result?.result ?? "";
      const passed = await job.verify(answer, client);
      if (!passed) failed++;
      console.log(`${passed ? "ok  " : "FAIL"} job ${i + 1}: ${job.ask}`);
      console.log(`     ${((Date.now() - started) / 1000).toFixed(0)} s, ${result?.num_turns} turns, $${result?.total_cost_usd?.toFixed(3)}`);
      console.log(`     tools: ${uses.map((u) => u.name.replace(`mcp__${SERVER}__`, "")).join(" ")}`);
      console.log(`     tool errors: ${errors.length}${errors.map((e) => `\n       ${JSON.stringify(e.content).slice(0, 300)}`).join("")}`);
      console.log(`     asked in the app: ${asked.join(" | ") || "nothing"}`);
      console.log(`     answer: ${answer.replace(/\s+/g, " ").slice(0, 400)}`);
    }
  } finally {
    await client.close().catch(() => {});
    rmSync(folder, { recursive: true, force: true });
  }
}

try {
  await withApp(main, prepare);
} catch (error) {
  failed++;
  console.log(`FAIL run\n     ${error.stack ?? error}`);
}
process.exit(failed ? 1 : 0);
