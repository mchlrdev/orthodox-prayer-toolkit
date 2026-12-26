import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editOp } from "../src/ops";
import { TOOLS } from "../src/tools";

const skill = readFileSync(new URL("../../../skills/orthodox-prayer-toolkit/SKILL.md", import.meta.url), "utf8");
const names = (pattern: RegExp) => [...new Set(skill.match(pattern))].sort();

describe("the operating skill", () => {
  it("names every tool, and no tool that does not exist", () => {
    expect(names(/(?<=`)(app|library|prayer|prayers|styles|request|import)_[a-z_]+(?=`)/g)).toEqual(TOOLS.map((t) => t.name).sort());
  });

  it("lists every edit operation", () => {
    const table = skill.slice(skill.indexOf("| Op | Fields |"), skill.indexOf("- Prefer"));
    const listed = [...table.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);
    const items = editOp.json as { anyOf: { properties: { op: { const: string } } }[] };
    expect(listed).toEqual(items.anyOf.map((o) => o.properties.op.const));
  });
});
