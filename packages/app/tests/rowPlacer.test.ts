// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { placeRows, type RowStyle } from "../src/print/rowPlacer";

function host(ids: string[], columns = 2): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = ids
    .map(
      (id) =>
        `<div class="inline-block" data-block-id="${id}"><div class="split-row">${'<div class="split-cell"></div>'.repeat(columns)}</div></div>`,
    )
    .join("");
  return el;
}

function style(row: Record<string, string>, cells: (Record<string, string> | null)[] = []): RowStyle {
  return { row, cells, key: JSON.stringify([row, cells]) };
}

const row = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-block-id="${id}"]`)!;

describe("placeRows", () => {
  it("writes row and cell styles", () => {
    const el = host(["a"]);
    placeRows(el, new Map([["a", style({ top: "10px", "--plate-top": "-4px" }, [null, { "margin-top": "-3px" }])]]), new WeakMap(), new WeakMap());
    expect(row(el, "a").style.top).toBe("10px");
    expect(row(el, "a").style.getPropertyValue("--plate-top")).toBe("-4px");
    const cells = row(el, "a").querySelectorAll<HTMLElement>(".split-cell");
    expect(cells[0]!.getAttribute("style")).toBeNull();
    expect(cells[1]!.style.marginTop).toBe("-3px");
  });

  it("leaves rows with unchanged styles alone and removes dropped properties", () => {
    const el = host(["a", "b"]);
    const done = new WeakMap<HTMLElement, string>();
    const applied = new WeakMap<HTMLElement, Record<string, string>>();
    const a = style({ top: "1px", "clip-path": "inset(0px)" });
    placeRows(el, new Map([["a", a], ["b", style({ top: "2px" })]]), done, applied);
    // Someone else's change to row a shows whether it was written again.
    row(el, "a").style.color = "red";
    row(el, "a").style.top = "99px";
    placeRows(el, new Map([["a", a], ["b", style({ top: "3px" })]]), done, applied);
    expect(row(el, "a").style.top).toBe("99px");
    expect(row(el, "b").style.top).toBe("3px");
    placeRows(el, new Map([["a", style({ top: "5px" })], ["b", style({ top: "3px" })]]), done, applied);
    expect(row(el, "a").style.top).toBe("5px");
    expect(row(el, "a").style.getPropertyValue("clip-path")).toBe("");
    expect(row(el, "a").style.color).toBe("red");
  });

  it("clears a row that has no place any more", () => {
    const el = host(["a"]);
    const done = new WeakMap<HTMLElement, string>();
    const applied = new WeakMap<HTMLElement, Record<string, string>>();
    placeRows(el, new Map([["a", style({ top: "1px" }, [{ visibility: "hidden" }])]]), done, applied);
    placeRows(el, new Map(), done, applied);
    expect(row(el, "a").style.top).toBe("");
    expect(row(el, "a").querySelector<HTMLElement>(".split-cell")!.style.visibility).toBe("");
  });

  it("styles a remounted cell again", () => {
    const el = host(["a"]);
    const done = new WeakMap<HTMLElement, string>();
    const applied = new WeakMap<HTMLElement, Record<string, string>>();
    const s = new Map([["a", style({ top: "1px" }, [{ "margin-top": "-2px" }])]]);
    placeRows(el, s, done, applied);
    const split = row(el, "a").querySelector(".split-row")!;
    split.firstElementChild!.replaceWith(Object.assign(document.createElement("div"), { className: "split-cell" }));
    // As the mutation observer does for a mounted cell.
    placeRows(el, s, done, applied, true);
    expect((split.firstElementChild as HTMLElement).style.marginTop).toBe("-2px");
  });
});
