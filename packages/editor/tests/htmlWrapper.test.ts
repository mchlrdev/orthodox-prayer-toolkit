/** HTML export checks what it uses: fields of a wrapper that is off are not in the way. */
import { describe, expect, it } from "vitest";
import { renderExport } from "../src/session/renderExport";
import { samplePrayer } from "./helpers";

const column = { lang: "de", variant: "standard" };
const html = (wrapperEnabled: boolean) =>
  renderExport(samplePrayer(), column, "html", {
    html: { tagMap: {}, wrapperEnabled, wrapperTag: "div", wrapperAttributes: "onclick='x' \"" },
  });

describe("HTML export", () => {
  it("exports with wrong wrapper attributes left over when the wrapper is off", async () => {
    expect((await html(false)).content).toContain("Herr, erbarme dich.");
  });

  it("still refuses them when the wrapper is on", async () => {
    await expect(html(true)).rejects.toThrow();
  });
});
