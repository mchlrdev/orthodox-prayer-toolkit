import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import { createAgentServer } from "../src";
import { fakeHost } from "./fakeHost";

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

function server() {
  const { host, state } = fakeHost();
  const app = createAgentServer(host);
  const send = async (message: unknown, headers: Record<string, string> = {}) => {
    const answer = await app.handle({ body: typeof message === "string" ? message : JSON.stringify(message), ...headers });
    return { status: answer.status, body: answer.body ? JSON.parse(answer.body) : null };
  };
  const legacy = (method: string, params?: object) => send({ jsonrpc: "2.0", id: 1, method, params });
  const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string | undefined> = {}) =>
    send(
      { jsonrpc: "2.0", id: "m", method, params: { ...params, _meta: META } },
      {
        protocolVersion: "2026-07-28",
        method,
        name: (params.name ?? params.uri) as string,
        ...headers,
      } as Record<string, string>,
    );
  return { app, state, send, legacy, modern };
}

describe("handshake versions", () => {
  it("agrees on the client's version, else offers the newest it has", async () => {
    const { legacy } = server();
    const hello = await legacy("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c", version: "1" } });
    expect(hello.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {}, resources: {}, prompts: {} } });
    expect(hello.body.result.instructions.split("\n").length).toBeLessThanOrEqual(10);
    expect((await legacy("initialize", { protocolVersion: "1999-01-01" })).body.result.protocolVersion).toBe("2025-11-25");
  });

  it("answers notifications with 202, ping with {}, unknown methods with -32601", async () => {
    const { send, legacy } = server();
    expect(await send({ jsonrpc: "2.0", method: "notifications/initialized" })).toEqual({ status: 202, body: null });
    expect((await legacy("ping")).body.result).toEqual({});
    expect((await legacy("nope")).body.error.code).toBe(-32601);
    expect((await send("{")).body.error.code).toBe(-32700);
    expect((await send([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
  });

  it("refuses an unknown MCP-Protocol-Version header", async () => {
    const { send } = server();
    const answer = await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { protocolVersion: "1999-01-01" });
    expect(answer.status).toBe(400);
  });

  it("lists tools whose schemas compile, and calls one", async () => {
    const { legacy } = server();
    const { tools } = (await legacy("tools/list")).body.result;
    const ajv = new Ajv2020({ strict: false });
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema.type).toBe("object");
      ajv.compile(tool.inputSchema);
      ajv.compile(tool.outputSchema);
      expect(tool.annotations.openWorldHint).toBe(false);
    }
    const listed = (await legacy("tools/call", { name: "library_list", arguments: {} })).body.result;
    expect(listed.structuredContent.total).toBe(2);
    expect(JSON.parse(listed.content[0].text)).toEqual(listed.structuredContent);
    expect(listed.resultType).toBeUndefined();
  });

  it("gives argument errors as tool errors and unknown tools as protocol errors", async () => {
    const { legacy } = server();
    const bad = (await legacy("tools/call", { name: "prayer_read", arguments: {} })).body.result;
    expect(bad).toEqual({ content: [{ type: "text", text: "prayer is required" }], isError: true });
    expect((await legacy("tools/call", { name: "rm" })).body.error.code).toBe(-32602);
  });

  it("serves the guides, skills and the prompt", async () => {
    const { legacy } = server();
    const { resources } = (await legacy("resources/list")).body.result;
    expect(resources).toHaveLength(5);
    for (const { uri } of resources) {
      expect((await legacy("resources/read", { uri })).body.result.contents[0].text).toMatch(/^# /);
    }
    expect((await legacy("resources/read", { uri: "file:///etc/passwd" })).body.error.code).toBe(-32602);
    expect((await legacy("resources/templates/list")).body.result.resourceTemplates).toEqual([]);
    expect((await legacy("prompts/list")).body.result.prompts[0].name).toBe("encode_prayer");
    const prompt = (await legacy("prompts/get", { name: "encode_prayer", arguments: { source: "Herr, erbarme dich" } })).body.result;
    expect(prompt.messages[0].content.text).toContain("Herr, erbarme dich");
  });
});

describe("2026-07-28", () => {
  it("discovers without a handshake, with cache hints and server info", async () => {
    const { modern } = server();
    const { result } = (await modern("server/discover")).body;
    expect(result).toMatchObject({ resultType: "complete", cacheScope: "private" });
    expect(result.supportedVersions).toContain("2026-07-28");
    expect(result.ttlMs).toBeGreaterThanOrEqual(0);
    expect(result._meta["io.modelcontextprotocol/serverInfo"].name).toBe("orthodox-prayer-toolkit");
  });

  it("calls tools statelessly", async () => {
    const { modern } = server();
    const answer = await modern("tools/call", { name: "library_list", arguments: {} });
    expect(answer.body.result).toMatchObject({ resultType: "complete", structuredContent: { total: 2 } });
    expect(answer.body.result.ttlMs).toBeUndefined();
    expect((await modern("tools/list")).body.result.ttlMs).toBeGreaterThan(0);
  });

  it("checks the headers against the body", async () => {
    const { modern } = server();
    for (const headers of [{ protocolVersion: "2025-11-25" }, { method: "tools/list" }, { name: "other" }, { name: undefined }]) {
      const answer = await modern("tools/call", { name: "library_list" }, headers);
      expect(answer).toMatchObject({ status: 400, body: { error: { code: -32020 } } });
    }
    const encoded = `=?base64?${Buffer.from("library_list").toString("base64")}?=`;
    expect((await modern("tools/call", { name: "library_list" }, { name: encoded })).status).toBe(200);
  });

  it("refuses unsupported versions, missing fields and removed methods", async () => {
    const { send, modern } = server();
    const old = await send(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2030-01-01" } },
      },
      { protocolVersion: "2030-01-01", method: "tools/list" },
    );
    expect(old).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: "2030-01-01" } } } });
    const bare = await send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
    });
    expect(bare).toMatchObject({ status: 400, body: { error: { code: -32602 } } });
    for (const method of ["ping", "initialize", "subscriptions/listen"]) {
      expect(await modern(method)).toMatchObject({ status: 404, body: { error: { code: -32601 } } });
    }
    const headerOnly = await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { protocolVersion: "2026-07-28" });
    expect(headerOnly.status).toBe(400);
  });
});

it("logs the last 20 calls, newest first", async () => {
  const { app, legacy } = server();
  let told = 0;
  app.onLog(() => told++);
  for (let i = 0; i < 25; i++) await legacy("tools/call", { name: "library_list" });
  await legacy("tools/call", { name: "prayer_read", arguments: { prayer: "zz" } });
  expect(app.log()).toHaveLength(20);
  expect(app.log()[0]).toMatchObject({ tool: "prayer_read", outcome: "error" });
  expect(told).toBe(26);
});
