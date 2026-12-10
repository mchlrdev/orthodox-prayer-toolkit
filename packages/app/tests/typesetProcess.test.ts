import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ utilityProcess: { fork: () => { throw new Error("use the test fork"); } } }));

import { createTypesetProcess } from "../electron/typesetProcess";
import type { TypesetReply, TypesetRequest } from "../electron/typesetWorker";

/** A stand-in engine process: records requests; the test answers them. */
class FakeChild extends EventEmitter {
  sent: TypesetRequest[] = [];
  killed = false;
  postMessage(message: TypesetRequest) {
    this.sent.push(message);
  }
  reply(reply: TypesetReply) {
    this.emit("message", reply);
  }
  kill() {
    this.killed = true;
    this.emit("exit", 0);
    return true;
  }
}

function setup(options: { timeoutMs?: number; idleMs?: number } = {}) {
  const children: FakeChild[] = [];
  const engine = createTypesetProcess("worker.js", {
    ...options,
    fork: () => {
      const child = new FakeChild();
      children.push(child);
      return child as never;
    },
  });
  return { engine, children };
}

afterEach(() => vi.useRealTimers());

describe("print engine process", () => {
  it("answers requests by id", async () => {
    const { engine, children } = setup();
    const done = engine.pageSvg(2, "a".repeat(32));
    const request = children[0]!.sent[0]!;
    expect(request).toMatchObject({ type: "svg", page: 2 });
    children[0]!.reply({ id: request.id, ok: true, value: "<svg/>" });
    await expect(done).resolves.toBe("<svg/>");
  });

  it("sets the last source again in a new process before anything else", async () => {
    const { engine, children } = setup();
    const compiled = engine.compile("SOURCE");
    children[0]!.reply({ id: children[0]!.sent[0]!.id, ok: true, value: { ok: true } });
    await compiled;
    children[0]!.emit("exit", 1); // crash

    const svg = engine.pageSvg(0);
    const fresh = children[1]!;
    expect(fresh.sent.map((m) => m.type)).toEqual(["compile", "svg"]);
    expect(fresh.sent[0]).toMatchObject({ source: "SOURCE" });
    fresh.reply({ id: fresh.sent[1]!.id, ok: true, value: "<svg/>" });
    await expect(svg).resolves.toBe("<svg/>");
  });

  it("fails open requests at once when the process dies or is stopped", async () => {
    const { engine, children } = setup();
    const lost = engine.compile("A");
    children[0]!.emit("exit", 9);
    await expect(lost).rejects.toThrow(/stopped/);

    const stopped = engine.compile("B");
    engine.stop();
    await expect(stopped).rejects.toThrow(/stopped/);
    expect(children[1]!.killed).toBe(true);
  });

  it("replays only a source that compiled without errors", async () => {
    const { engine, children } = setup();
    const good = engine.compile("GOOD");
    children[0]!.reply({ id: children[0]!.sent[0]!.id, ok: true, value: { ok: true } });
    await good;
    const bad = engine.compile("BAD");
    children[0]!.reply({ id: children[0]!.sent[1]!.id, ok: true, value: { ok: false } });
    await bad;
    children[0]!.emit("exit", 1);
    void engine.pageSvg(0).catch(() => undefined);
    expect(children[1]!.sent[0]).toMatchObject({ type: "compile", source: "GOOD" });
  });

  it("restarts a hung engine after the timeout", async () => {
    vi.useFakeTimers();
    const { engine, children } = setup({ timeoutMs: 1000 });
    const good = engine.compile("GOOD");
    children[0]!.reply({ id: children[0]!.sent[0]!.id, ok: true, value: { ok: true } });
    await good;
    const hung = engine.compile("A");
    const check = expect(hung).rejects.toThrow(/did not answer/);
    await vi.advanceTimersByTimeAsync(1000);
    await check;
    expect(children[0]!.killed).toBe(true);
    void engine.pageSvg(0).catch(() => undefined);
    // The source that hung is not set again; the last good one is.
    expect(children[1]!.sent[0]).toMatchObject({ type: "compile", source: "GOOD" });
  });

  it("forgets the book when the print view closes", () => {
    const { engine, children } = setup();
    void engine.compile("A").catch(() => undefined);
    engine.close();
    void engine.pageSvg(0).catch(() => undefined);
    expect(children[1]!.sent.map((m) => m.type)).toEqual(["svg"]);
  });

  it("makes the PDF from the source it is given", async () => {
    const { engine, children } = setup();
    const pdf = engine.pdf("BOOK", {});
    expect(children[0]!.sent[0]).toMatchObject({ type: "pdf", source: "BOOK" });
    children[0]!.reply({ id: children[0]!.sent[0]!.id, ok: true, value: new Uint8Array() });
    await pdf;
    engine.stop();
    void engine.pageSvg(0).catch(() => undefined);
    expect(children[1]!.sent[0]).toMatchObject({ type: "compile", source: "BOOK" });
  });
});
