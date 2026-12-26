import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { deleteLayoutFile, persistPrayer } from "../src/session/persistPrayer";
import { memoryToolkit } from "./memoryToolkit";

const prayer = (id: string): Prayer => ({
  id,
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "Gebet", license: "x", source: "x" }],
  structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "Amen" }] }],
});

const LAYOUT = '{\n  "formatVersion": 1,\n  "page": { "format": "A6" }\n}\n';

describe("Prayer layout files follow their Prayer", () => {
  it("are renamed with the Prayer", async () => {
    const { api, files } = memoryToolkit({
      "sub/old.json": JSON.stringify(prayer("old")),
      "sub/old.layout.json": LAYOUT,
    });
    const result = await persistPrayer(api, "/lib", "sub/old.json", prayer("new"), JSON.stringify(prayer("old")));
    expect(result).toMatchObject({ ok: true, path: "sub/new.json" });
    expect(files["sub/new.layout.json"]).toBe(LAYOUT);
    expect("sub/old.layout.json" in files).toBe(false);
  });

  it("one left behind at the new name goes to the Trash, not under the Prayer", async () => {
    const { api, files, trash } = memoryToolkit({
      "old.json": JSON.stringify(prayer("old")),
      "old.layout.json": LAYOUT,
      "new.layout.json": "{}\n",
    });
    await persistPrayer(api, "/lib", "old.json", prayer("new"), JSON.stringify(prayer("old")));
    expect(files["new.layout.json"]).toBe(LAYOUT);
    expect(trash).toEqual([{ path: "new.layout.json", text: "{}\n" }]);
  });

  it("follow a change of case only", async () => {
    const { api, files } = memoryToolkit({
      "gebet.json": JSON.stringify(prayer("gebet")),
      "gebet.layout.json": LAYOUT,
    });
    await persistPrayer(api, "/lib", "gebet.json", prayer("Gebet"), JSON.stringify(prayer("gebet")));
    expect(files["Gebet.layout.json"]).toBe(LAYOUT);
    expect("gebet.layout.json" in files).toBe(false);
  });

  it("are deleted with the Prayer", async () => {
    const { api, files } = memoryToolkit({ "a.json": "{}", "a.layout.json": LAYOUT });
    await deleteLayoutFile(api, "/lib", "a.json");
    expect("a.layout.json" in files).toBe(false);
  });
});
