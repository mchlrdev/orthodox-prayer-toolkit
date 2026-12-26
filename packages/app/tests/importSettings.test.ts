// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { importDraftToPrayer, readText } from "@orthodox-prayer-toolkit/core";
import { useImportDraft, type ImportDraftSession } from "@orthodox-prayer-toolkit/import/importDraft/useImportDraft";
import { ImportWorkspace } from "../src/components/ImportWorkspace";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  document.body.innerHTML = "";
});

/** The Electron Import preview over a real draft of three paragraphs. */
async function preview() {
  let draft!: ImportDraftSession;
  function Harness() {
    draft = useImportDraft();
    useEffect(() => {
      draft.start({
        source: readText("Ehre sei dem Vater\n\nund dem Sohne\n\nund dem Geiste"),
        origin: "Test",
        variant: { lang: "de", variant: "standard" },
      });
    }, []);
    if (!draft.draft || !draft.prayer) return null;
    return createElement(ImportWorkspace, {
      draft: draft.draft,
      files: draft.files,
      prayer: draft.prayer,
      styles: {},
      styleEditing: { resolved: {}, libraryKinds: ["rubrik"], libraryEnabled: false, onPatchStyle: () => {} },
      templates: [],
      edits: draft.edits,
      canUndo: draft.canUndo,
      canRedo: draft.canRedo,
      onApply: draft.apply,
      onUndo: () => draft.undo(),
      onRedo: () => draft.redo(),
      onDiscard: () => {},
      onSave: () => {},
      onAddLanguage: () => {},
      firstDraft: { progress: null, error: null, stop: () => {}, dismissError: () => {} } as never,
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => act(() => root.unmount());
  await act(async () => root.render(createElement(MantineProvider, { env: "test" } as never, createElement(Harness))));
  return () => draft;
}

const named = (name: string): HTMLElement => {
  const all = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], input")];
  const found = all.find((e) => e.getAttribute("aria-label") === name) ?? all.find((e) => e.textContent?.trim() === name) ?? all.find((e) => e.textContent?.startsWith(name));
  if (!found) throw new Error(`Nothing called "${name}": ${all.map((e) => e.getAttribute("aria-label") ?? e.textContent?.trim()).join(" | ")}`);
  return found;
};

const press = async (element: HTMLElement) => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    element.click();
  });
};

const typeInto = async (input: HTMLElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("Electron Import preview", () => {
  it("opens the Speakers panel from a Block and gives it the new speaker", async () => {
    const draft = await preview();
    await act(async () => {
      document.querySelector("[data-block-id=b2]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    });
    await press(named("Speaker"));
    await press(named("More speakers…"));
    await press(named("Add speaker"));
    await typeInto(named("New speaker id"), "starez");
    await press(named("Add"));
    const prayer = importDraftToPrayer(draft().currentDraft()!);
    expect(prayer.structure.map((b) => b.speaker)).toEqual([undefined, "starez", undefined]);
    expect(prayer.variants[0]!.speakers).toEqual({ starez: { name: "Starez" } });
  });

  it("opens the Kinds panel from a Block and gives it the new Kind", async () => {
    const draft = await preview();
    await act(async () => {
      document.querySelector("[data-block-id=b3]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    });
    await press(named("Kind"));
    await press(named("More kinds…"));
    await press(named("Add kind"));
    await typeInto(document.querySelector<HTMLElement>("input[placeholder^='Pick a library kind']")!, "kehrvers");
    await press(named("Add"));
    const prayer = importDraftToPrayer(draft().currentDraft()!);
    expect(prayer.structure[2]!.kind).toBe("kehrvers");
    expect(prayer.kinds).toEqual([{ id: "kehrvers" }]);
  });
});
