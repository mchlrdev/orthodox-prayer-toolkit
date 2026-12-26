// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrayerLayoutState } from "@orthodox-prayer-toolkit/editor/usePrayerLayout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Deferred = { resolve: (text: string | null) => void; reject: (error: Error) => void };

/** A toolkit whose layout reads finish only when the test says so. */
function slowToolkit() {
  const reads = new Map<string, Deferred>();
  const api = {
    exists: (_root: string, path: string) =>
      new Promise<boolean>((resolve, reject) => {
        reads.set(path, {
          resolve: (text) => {
            if (text === null) resolve(false);
            else {
              texts.set(path, text);
              resolve(true);
            }
          },
          reject,
        });
      }),
    readText: async (_root: string, path: string) => texts.get(path) ?? "",
    onLibraryChanged: () => () => undefined,
  };
  const texts = new Map<string, string>();
  return { api, reads };
}

describe("usePrayerLayout", () => {
  let root: Root | null = null;
  let renders: PrayerLayoutState[] = [];
  let paths: (string | null)[] = [];
  let toolkit: ReturnType<typeof slowToolkit>;
  let usePrayerLayout: typeof import("@orthodox-prayer-toolkit/editor/usePrayerLayout").usePrayerLayout;

  beforeEach(async () => {
    vi.resetModules();
    toolkit = slowToolkit();
    vi.doMock("@orthodox-prayer-toolkit/editor/host", () => ({
      getToolkitApi: () => toolkit.api,
      isBrowserDev: () => true,
      setPreviewHost: () => undefined,
    }));
    vi.doMock("@orthodox-prayer-toolkit/editor/appCommands", () => ({ notifyUncommittedChange: () => undefined }));
    ({ usePrayerLayout } = await import("@orthodox-prayer-toolkit/editor/usePrayerLayout"));
    renders = [];
    paths = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    vi.restoreAllMocks();
  });

  function Probe(props: { path: string | null; active: boolean }) {
    renders.push(usePrayerLayout("/lib", props.path, props.active));
    paths.push(props.path);
    return null;
  }
  async function show(path: string | null, active: boolean) {
    root ??= createRoot(document.createElement("div"));
    await act(async () => root!.render(createElement(Probe, { path, active })));
  }
  const last = () => renders[renders.length - 1]!;
  const settle = async (path: string, text: string | null | Error) =>
    act(async () => {
      const read = toolkit.reads.get(path)!;
      if (text instanceof Error) read.reject(text);
      else read.resolve(text);
    });

  it("reads the layout with print off and is loaded once the read settles", async () => {
    await show("a.json", false);
    expect(toolkit.reads.has("a.layout.json")).toBe(true);
    expect(last().loaded).toBe(false);
    await settle("a.layout.json", null);
    expect(last().loaded).toBe(true);
  });

  it("is loaded after a failed read too", async () => {
    await show("a.json", true);
    await settle("a.layout.json", new Error("disk"));
    expect(last().loaded).toBe(true);
  });

  it("is not loaded in the first render of another Prayer, nor by a late read of the old one", async () => {
    await show("a.json", true);
    await settle("a.layout.json", null);
    expect(last().loaded).toBe(true);
    toolkit.reads.delete("a.layout.json");
    await show("b.json", true);
    const firstOfB = paths.indexOf("b.json");
    expect(renders[firstOfB]!.loaded).toBe(false);
    expect(last().loaded).toBe(false);
    // A re-read of the old Prayer's file that settles now changes nothing for b.
    expect(toolkit.reads.has("a.layout.json")).toBe(false);
    await show("a.json", true);
    await show("b.json", true);
    await settle("a.layout.json", null);
    expect(last().loaded).toBe(false);
    await settle("b.layout.json", null);
    expect(last().loaded).toBe(true);
  });

  it("closing print forgets the Selection and page count (same Prayer)", async () => {
    await show("a.json", true);
    await settle("a.layout.json", null);
    await act(async () => {
      last().select({ type: "kind", kind: "verse" });
      last().setBookPages(12);
    });
    expect(last().selection).toEqual({ type: "kind", kind: "verse" });
    expect(last().bookPages).toBe(12);
    await show("a.json", false);
    expect(last().selection).toBeNull();
    expect(last().bookPages).toBeNull();
  });
});
