/**
 * The real session hook over an in-memory Library, with the folder watcher in
 * the test's hand. The test file needs `// @vitest-environment jsdom` and
 * `vi.resetModules()` before each `startSession`.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, onTestFinished, vi } from "vitest";
import { isPrayerFilename, type Prayer, type PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import type { SessionNotice } from "../src/session";
import { prayerFileText } from "../src/session/persistPrayer";
import { memoryToolkit } from "./memoryToolkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export type Session = ReturnType<typeof import("../src/usePrayerSession").usePrayerSession>;

export const layoutOf = (page: { marginInside?: number; marginOutside?: number }): PrayerLayoutFile =>
  ({ formatVersion: 1, editions: [{ id: "main", name: "Main", page }] }) as unknown as PrayerLayoutFile;
export const layoutText = (file: PrayerLayoutFile): string => JSON.stringify(file);
export const marginsOf = (file: PrayerLayoutFile): { inside: number | null; outside: number | null } => {
  const page = (file as unknown as { editions?: { page?: { marginInside?: number; marginOutside?: number } }[] }).editions?.[0]?.page;
  return { inside: page?.marginInside ?? null, outside: page?.marginOutside ?? null };
};
export const textOf = (prayer: Prayer): string => prayer.structure[0]!.translations![0]!.text;
export const withText = (prayer: Prayer, text: string): Prayer => {
  const next = structuredClone(prayer);
  next.structure[0]!.translations![0]!.text = text;
  return next;
};

export async function startSession(files: Record<string, string>, change?: (toolkit: ReturnType<typeof memoryToolkit>) => void) {
  const toolkit = memoryToolkit(files);
  change?.(toolkit);
  let changed: ((e: { root: string; paths: string[] }) => void) | null = null;
  toolkit.api.getStartupLibrary = async () => "/lib";
  toolkit.api.onLibraryChanged = (listener) => {
    changed = listener;
    return () => (changed = null);
  };
  vi.doMock("../src/host", () => ({ getToolkitApi: () => toolkit.api, isBrowserDev: () => false }));
  const { usePrayerSession } = await import("../src/usePrayerSession");
  const drafts = await import("../src/layoutDrafts");
  let session!: Session;
  const notices: SessionNotice[] = [];
  // One function for every render: a new one would start the hook's effects again.
  const onNotice = (n: SessionNotice) => void notices.push(n);
  function Probe() {
    session = usePrayerSession({ onNotice });
    return null;
  }
  const root: Root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  // Also where a test does not say so: nothing of it outlives the test.
  onTestFinished(() => act(() => root.unmount()));
  const count = Object.keys(files).filter(isPrayerFilename).length;
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(session.sidebarEntries).toHaveLength(count);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    get session() {
      return session;
    },
    toolkit,
    drafts,
    notices,
    unmount: () => act(() => root.unmount()),
    async open(path: string) {
      await act(async () => void (await session.openEntry(session.sidebarEntries.find((e) => e.path === path)!)));
      await act(async () => drafts.loadLayout("/lib", path));
    },
    /** The folder watcher saw the Prayer's file change. */
    async seen(path: string) {
      await act(async () => {
        changed!({ root: "/lib", paths: [path] });
        await settle();
      });
    },
    /** Another program writes the Prayer's file. */
    async write(path: string, prayer: Prayer) {
      toolkit.files[path] = prayerFileText(prayer);
      await this.seen(path);
    },
    /** Another program writes (or removes) the layout file; the pages read it. */
    async writeLayout(path: string, text: string | null) {
      const file = path.replace(/\.json$/, ".layout.json");
      if (text === null) delete toolkit.files[file];
      else toolkit.files[file] = text;
      await act(async () => drafts.loadLayout("/lib", path));
    },
  };
}
