// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { FontInput } from "../src/components/PrintPane";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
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
  cleanup = null;
  document.body.innerHTML = "";
});

const families = Array.from({ length: 200 }, (_, i) => `Family ${i}`);

describe("FontInput", () => {
  it("builds the family options only while the dropdown is open", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    cleanup = () => act(() => root.unmount());
    await act(async () => {
      root.render(
        createElement(
          MantineProvider,
          null,
          createElement(FontInput, {
            label: "Body font",
            value: undefined,
            inherited: "Serif",
            families,
            onChange: () => {},
          }),
        ),
      );
    });
    expect(document.querySelectorAll("[role=option]").length).toBe(0);
    const input = host.querySelector("input")!;
    await act(async () => {
      input.focus();
      input.click();
    });
    expect(document.querySelectorAll("[role=option]").length).toBe(200);
  });
});
