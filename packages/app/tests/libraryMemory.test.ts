// @vitest-environment jsdom
/** The Library memory's file, written only over what was read from it. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { addMemoryHint, emptyMemory, memoryFileText, type LibraryMemory } from "@orthodox-prayer-toolkit/core";
import { useLibraryMemory } from "@orthodox-prayer-toolkit/import/builtInModel/useLibraryMemory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let disk: string | null = null;
// The app's bridge: what the Library memory is read and written with.
(window as unknown as { prayerToolkit: unknown }).prayerToolkit = {
  readLibraryMemory: async () => disk,
  replaceText: async (_root: string, _path: string, expected: string | null, content: string) => {
    if (disk !== expected) return false;
    disk = content;
    return true;
  },
  onLibraryChanged: () => () => {},
};

const hint = (text: string) => (memory: LibraryMemory) => addMemoryHint(memory, { text, from: "user" }, "2026-01-01T00:00:00.000Z");
const hints = (text: string | null) => (JSON.parse(text!) as LibraryMemory).hints.map((h) => h.text);

async function start(problems: string[]) {
  let memory!: ReturnType<typeof useLibraryMemory>;
  function Probe() {
    memory = useLibraryMemory("/lib", (title) => problems.push(title));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  return { memory: () => memory, unmount: () => act(() => root.unmount()) };
}

describe("a memory file changed outside before a hint is added", () => {
  it("keeps what is there and takes the hint on top", async () => {
    disk = memoryFileText(hint("first")(emptyMemory()));
    const app = await start([]);
    // Another computer's hint arrives, and no watcher has said so yet.
    disk = memoryFileText(hint("theirs")(JSON.parse(disk) as LibraryMemory));
    await act(async () => {
      app.memory().update(hint("mine"));
      await app.memory().settled();
    });
    expect(hints(disk)).toEqual(["first", "theirs", "mine"]);
    expect(app.memory().memory.hints.map((h) => h.text)).toEqual(["first", "theirs", "mine"]);
    await app.unmount();
  });

  it("is left alone where it is damaged now", async () => {
    disk = null;
    const problems: string[] = [];
    const app = await start(problems);
    disk = "{ half";
    await act(async () => {
      app.memory().update(hint("mine"));
      await app.memory().settled();
    });
    expect(disk).toBe("{ half");
    expect(problems).toEqual(["Library memory not saved"]);
    await app.unmount();
  });
});
