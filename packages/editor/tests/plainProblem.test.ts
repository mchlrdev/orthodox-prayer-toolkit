import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { plainProblem } from "../src/plainProblem";

const prayer = {
  id: "p",
  variants: [
    { lang: "de", variant: "standard" },
    { lang: "de", variant: "church" },
  ],
  structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "church", text: "x" }] }],
} as unknown as Prayer;

const say = (path: string, message: string) => plainProblem({ path, message }, { prayer });

describe("plainProblem", () => {
  it("says that text of an unlisted translation is hidden", () => {
    expect(say("/structure/0/translations/0", 'Text in "de / standart" has no entry in variants')).toBe(
      "Text in de / standart is hidden. Add this translation to show it.",
    );
  });

  it("says a damaged file and missing parts without the parser's words", () => {
    expect(say("/", "Invalid JSON")).toBe("The file is incomplete or has a typing error.");
    expect(say("/", 'Missing required property "variants"')).toBe("This prayer has no languages.");
    expect(say("/structure/0", 'Missing required property "kind"')).toBe("Block 1: “kind” is missing.");
  });

  it("names places and languages, never paths or codes", () => {
    expect(say("/structure/0/translations/0/text", "must be string")).toBe("Block 1, de / church: “text” cannot be read.");
    expect(say("/variants/1/speakers/priest", "Speaker “Priest” has no name in de / church")).toBe(
      "No name for Priester in de / church.",
    );
    expect(say("/variants/1", 'Duplicate variant lang="de" variant="church"')).toBe("de / church is listed twice.");
  });

  it("covers the other files' messages", () => {
    expect(plainProblem({ path: "/templates/0/kinds/1/id", message: "invalid kind id" }, { templates: [{ label: "Hymns" }] })).toBe(
      "“Hymns”, Kind 2: “id” cannot be read.",
    );
    expect(plainProblem({ path: "/hints/1", message: "invalid hint" })).toBe("Hint 2: This entry cannot be read.");
    expect(plainProblem({ path: "/", message: "unexpected token \"<\"" })).toBe("“<” cannot be read.");
  });
});
