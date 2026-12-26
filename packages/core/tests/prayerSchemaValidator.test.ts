import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import schema from "../schema/prayer.schema.json";
import generated from "../src/generated/prayerSchemaValidator.js";
// @ts-expect-error plain .mjs build script
import { generateValidator, OUTPUT_PATH } from "../scripts/gen-validator.mjs";

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const reference = ajv.compile(schema);

function jsonFiles(dir: string): unknown[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return jsonFiles(path);
    if (!entry.name.endsWith(".json")) return [];
    try {
      return [JSON.parse(readFileSync(path, "utf8")) as unknown];
    } catch {
      return [];
    }
  });
}

const base = {
  id: "a",
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "T", license: "l", source: "s" }],
  structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "x" }] }],
};

/** Every way of breaking a document once: drop, retype or add at every node. */
function mutations(value: unknown): unknown[] {
  const out: unknown[] = [];
  const clone = () => structuredClone(value);
  const walk = (path: (string | number)[], node: unknown) => {
    const set = (next: unknown, remove = false) => {
      const copy = clone() as Record<string | number, unknown>;
      let parent: Record<string | number, unknown> = copy;
      for (const key of path.slice(0, -1)) parent = parent[key] as Record<string | number, unknown>;
      const last = path[path.length - 1]!;
      if (remove) delete parent[last];
      else parent[last] = next;
      out.push(copy);
    };
    if (path.length > 0) {
      set(undefined, true);
      for (const wrong of [null, "", 0, 9, 1.5, true, [], {}, "bad id!", "x".repeat(130), "𝔄"]) set(wrong);
    }
    if (Array.isArray(node)) node.slice(0, 3).forEach((child, i) => walk([...path, i], child));
    else if (node && typeof node === "object") {
      if (path.length > 0) set({ ...node, unexpected: 1 });
      for (const [key, child] of Object.entries(node)) walk([...path, key], child);
    }
  };
  walk([], value);
  return out;
}

describe("generated schema validator", () => {
  it("is what scripts/gen-validator.mjs writes for the current schema (run `pnpm --filter @orthodox-prayer-toolkit/core gen`)", () => {
    expect(readFileSync(OUTPUT_PATH, "utf8")).toBe(generateValidator());
  });

  it("goes stale when the schema changes", () => {
    const changed = structuredClone(schema) as { required: string[] };
    changed.required.push("description");
    expect(generateValidator(changed)).not.toBe(readFileSync(OUTPUT_PATH, "utf8"));
  });

  it("agrees with ajv on valid and invalid prayers", () => {
    const real = [
      ...jsonFiles(join(__dirname, "../../../examples")),
      ...jsonFiles(join(__dirname, "fixtures")),
    ];
    const documents = [
      null,
      [],
      "x",
      {},
      base,
      ...mutations(base),
      ...real,
      ...real.slice(0, 4).flatMap(mutations),
    ];
    let valid = 0;
    let invalid = 0;
    for (const document of documents) {
      const expected = reference(document);
      const expectedErrors = reference.errors ?? null;
      const actual = generated(document);
      expect(actual).toBe(expected);
      expect(generated.errors ?? null).toEqual(expectedErrors);
      if (expected) valid++;
      else invalid++;
    }
    expect(valid).toBeGreaterThan(3);
    expect(invalid).toBeGreaterThan(100);
  });
});
