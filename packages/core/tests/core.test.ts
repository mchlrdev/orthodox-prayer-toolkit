import { describe, expect, it } from "vitest";
import {
  DEFAULT_KIND_STYLES,
  FALLBACK_KIND_STYLE,
  exportHtml,
  exportVariant,
  filenameMatchesId,
  findIdCollisions,
  freePrayerId,
  isValidPrayerId,
  prayerIdProblem,
  indexKinds,
  indexVariants,
  isLibraryManifest,
  isPrayerFilename,
  isValidStylePrefixStem,
  normalizeLibraryManifest,
  normalizeStyleColor,
  parseHtmlAttributes,
  resolveDisplayTitle,
  resolveDir,
  resolveLibraryStylePrefixStem,
  resolveStyles,
  sanitizeStyles,
  paragraphStyleName,
  styleNameWithPrefix,
  tagMapFromStyles,
  validate,
  validateForWrite,
  validateStyles,
  kindDisplayLabel,
  isValidKindId,
  sanitizeKindIdInput,
} from "../src/index.js";
import type { Prayer } from "../src/index.js";
import { fixturePrayer, loadJson, loadText } from "./helpers";

const variant = (lang: string, extra: Record<string, unknown> = {}) => ({
  lang,
  variant: "standard",
  title: "T",
  license: "unknown",
  source: "draft",
  ...extra,
});

/** A minimal valid de Prayer; `patch` replaces top-level fields. */
const raw = (patch: Record<string, unknown> = {}) => ({
  id: "p",
  type: "prayer",
  variants: [variant("de")],
  structure: [{ id: "b1", kind: "verse", translations: [] }],
  ...patch,
});

const tropar = () => fixturePrayer("valid-tropar-prokopios.json");
const htmlSample = () => fixturePrayer("html-export-sample.json");
const defaultTags = { heading: "h2", annotation: "p", verse: "p" };
const holyGod = "Holy God, Holy Mighty, Holy Immortal, have mercy on us.";

describe("validate", () => {
  it("reads a title of spaces with a warning and refuses to write it", () => {
    const prayer = tropar();
    prayer.variants[0]!.title = "  ";
    const blank = { path: "/variants/0/title", message: "The title is empty.", code: "title-blank" };
    const read = validate(prayer);
    expect(read).toMatchObject({ ok: true, warnings: [blank] });
    const write = validateForWrite(prayer);
    expect(write).toMatchObject({ ok: false, errors: [blank] });
  });

  it("warns once about text whose translation is not in variants", () => {
    const text = (id: string) => ({ id, kind: "verse", translations: [{ lang: "de", variant: "standart", text: "x" }] });
    const prayer = raw({ structure: [text("b1"), text("b2")] });
    const hidden = { path: "/structure/0/translations/0", code: "translation-unlisted", message: 'Text in "de / standart" has no entry in variants' };
    const read = validate(prayer);
    expect(read.ok).toBe(true);
    expect(read.warnings).toEqual([hidden]);
    expect(validateForWrite(prayer).ok).toBe(true);
    const listed = raw({ structure: [text("b1")], variants: [variant("de"), variant("de", { variant: "standart" })] });
    expect(validate(listed).warnings).toEqual([]);
  });

  it("accepts the multilingual fixture and the minimal Prayer the cases below start from", () => {
    expect(tropar().variants).toHaveLength(2);
    expect(validate(raw()).ok).toBe(true);
  });

  it.each([
    ["no id", { id: undefined }],
    ["empty translation text", { structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "" }] }] }],
    ["duplicate block ids", { structure: [{ id: "x", kind: "verse", translations: [] }, { id: "x", kind: "heading", translations: [] }] }],
    ["an empty kind", { structure: [{ id: "b1", kind: "", translations: [] }] }],
    ["legacy top-level links", { links: { saint_id: "x" } }],
    ["legacy top-level title", { title: "Should not be here" }],
    ["a reserved id", { id: "nul" }],
  ])("rejects %s", (_, patch) => {
    expect(validate(raw(patch)).ok).toBe(false);
  });

  it("accepts optional fields, Blocks without translations and ids with spaces", () => {
    const result = validate(
      raw({
        id: "Our Father_2",
        description: "Morning prayers",
        variants: [variant("de"), variant("en")],
        meta: { custom: { saint_id: "prokopios", feast_rank: 3, published: true, note: null } },
      }),
    );
    expect(result.ok && result.prayer.meta?.custom?.saint_id).toBe("prokopios");
  });

  it("drops rtl false and legacy meta.revised_at from the returned Prayer", () => {
    const rtl = validate(raw({ variants: [variant("ar", { rtl: true })] }));
    expect(rtl.ok && rtl.prayer.variants[0]?.rtl).toBe(true);
    const ltr = validate(raw({ variants: [variant("de", { rtl: false })], meta: { revised_at: "2026-08-09" } }));
    expect(ltr.ok).toBe(true);
    if (ltr.ok) {
      expect("rtl" in ltr.prayer.variants[0]!).toBe(false);
      expect(ltr.prayer.meta).toBeUndefined();
    }
  });
});

describe("resolveDisplayTitle", () => {
  it("prefers the given Variant, then the first, then the id", () => {
    const prayer = tropar();
    const [de, cu] = prayer.variants;
    expect(resolveDisplayTitle(prayer)).toBe(de!.title);
    expect(resolveDisplayTitle(prayer, { lang: cu!.lang, variant: cu!.variant })).toBe(cu!.title);
    expect(resolveDisplayTitle(prayer, { lang: "en", variant: "standard" })).toBe(de!.title);
    expect(resolveDisplayTitle({ id: "orphan", variants: [] })).toBe("orphan");
  });
});

describe("exportVariant", () => {
  it("matches the golden files and omits Blocks without translation", () => {
    expect(exportVariant(tropar(), { lang: "de", variant: "standard" })).toEqual(
      loadJson("flat-tropar-prokopios-de-standard.json"),
    );
    expect(exportVariant(tropar(), { lang: "cu", variant: "synodal-cyrl" })).toEqual(
      loadJson("flat-tropar-prokopios-cu-synodal-cyrl.json"),
    );
  });

  it("keeps empty slots on request, shaped like their siblings", () => {
    const flat = exportVariant(tropar(), {
      lang: "cu",
      variant: "synodal-cyrl",
      includeBlocksWithoutTranslation: true,
    });
    expect(flat.structure[0]).toEqual({ id: "r1", kind: "annotation", text: "" });

    const prayer = raw({
      variants: [variant("de"), variant("en")],
      structure: [{ id: "v1", kind: "verse", translations: [{ lang: "de", variant: "standard", lines: ["a", "b"] }] }],
    }) as Prayer;
    expect(
      exportVariant(prayer, { lang: "en", variant: "standard", includeBlocksWithoutTranslation: true }).structure,
    ).toEqual([{ id: "v1", kind: "verse", lines: [] }]);
  });

  it("throws for an unknown Variant and carries rtl only when true", () => {
    expect(() => exportVariant(tropar(), { lang: "fr", variant: "standard" })).toThrow(/Variant not found/);
    const prayer = raw({
      variants: [variant("ar", { rtl: true }), variant("de")],
      structure: [{ id: "v1", kind: "verse", translations: [{ lang: "ar", variant: "standard", text: "نص" }] }],
    }) as Prayer;
    expect(exportVariant(prayer, { lang: "ar", variant: "standard" }).rtl).toBe(true);
    expect(exportVariant(prayer, { lang: "de", variant: "standard" })).not.toHaveProperty("rtl");
  });
});

describe("exportHtml", () => {
  it("matches the golden fragment and wrapped files", () => {
    expect(exportHtml(htmlSample(), { lang: "de", variant: "standard", tagMap: defaultTags })).toBe(
      loadText("html-sample-de-standard.fragment.html"),
    );
    expect(
      exportHtml(htmlSample(), { lang: "de", variant: "standard", tagMap: defaultTags, wrapper: { enabled: true } }),
    ).toBe(loadText("html-sample-de-standard.wrapped.html"));
  });

  it("omits Blocks without translation unless asked, and falls back to div", () => {
    const en = { lang: "en", variant: "standard" };
    expect(exportHtml(htmlSample(), { ...en, tagMap: defaultTags })).toBe(
      `<p data-kind="verse" dir="ltr">${holyGod}</p>\n`,
    );
    expect(exportHtml(htmlSample(), { ...en, tagMap: defaultTags, includeBlocksWithoutTranslation: true })).toBe(
      [
        '<h2 data-kind="heading" dir="ltr"></h2>',
        '<p data-kind="annotation" dir="ltr"></p>',
        `<p data-kind="verse" dir="ltr">${holyGod}</p>`,
        "",
      ].join("\n"),
    );
    expect(exportHtml(htmlSample(), { ...en, tagMap: { verse: "script" } })).toBe(
      `<div data-kind="verse" dir="ltr">${holyGod}</div>\n`,
    );
  });

  it("escapes text", () => {
    const prayer = raw({
      structure: [{ id: "b1", kind: "annotation", translations: [{ lang: "de", variant: "standard", text: 'A <B> & "C"' }] }],
    }) as Prayer;
    expect(exportHtml(prayer, { lang: "de", variant: "standard", tagMap: { annotation: "p" } })).toBe(
      '<p data-kind="annotation" dir="ltr">A &lt;B&gt; &amp; &quot;C&quot;</p>\n',
    );
  });

  it("lets user wrapper attributes override auto-meta", () => {
    const html = exportHtml(htmlSample(), {
      lang: "en",
      variant: "standard",
      tagMap: defaultTags,
      wrapper: { enabled: true, tag: "section", attributes: { "data-title": "Override", class: "prayer" } },
    });
    expect(html).toMatch(/^<section /);
    expect(html).toContain('data-title="Override"');
    expect(html).toContain('class="prayer"');
    expect(html).toContain('data-lang="en"');
  });

  it("sets dir from the Variant unless the Kind overrides it", () => {
    const prayer = raw({
      variants: [variant("ar", { rtl: true })],
      structure: [
        { id: "h1", kind: "heading", translations: [{ lang: "ar", variant: "standard", text: "Title" }] },
        { id: "v1", kind: "verse", translations: [{ lang: "ar", variant: "standard", text: "نص" }] },
      ],
    }) as Prayer;
    const opts = { lang: "ar", variant: "standard", tagMap: { heading: "h2", verse: "p" } };
    expect(exportHtml(prayer, { ...opts, wrapper: { enabled: true } })).toMatch(/^<article lang="ar" dir="rtl"/);
    const html = exportHtml(prayer, {
      ...opts,
      styles: { heading: { ...FALLBACK_KIND_STYLE, dir: "ltr" }, verse: { ...FALLBACK_KIND_STYLE } },
    });
    expect(html).toContain('<h2 data-kind="heading" dir="ltr">Title</h2>');
    expect(html).toContain('<p data-kind="verse" dir="rtl">نص</p>');
  });
});

describe("html helpers", () => {
  it("resolveDir inherits the Variant unless the Kind sets rtl or ltr", () => {
    expect(resolveDir(undefined, undefined)).toBe("ltr");
    expect(resolveDir(true, undefined)).toBe("rtl");
    expect(resolveDir(true, "ltr")).toBe("ltr");
    expect(resolveDir(false, "rtl")).toBe("rtl");
    expect(resolveDir(true, "inherit")).toBe("rtl");
  });

  it("parseHtmlAttributes takes quoted attributes, refuses handlers and style", () => {
    expect(parseHtmlAttributes('class="prayer" data-x="1"')).toEqual({
      ok: true,
      attributes: { class: "prayer", "data-x": "1" },
    });
    expect(parseHtmlAttributes("  ")).toEqual({ ok: true, attributes: {} });
    const bad = parseHtmlAttributes('onclick="x" style="color:red" class="ok"');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join(" ")).toMatch(/onclick.*style|style.*onclick/is);
  });

  it("tagMapFromStyles keeps allowlisted tags only", () => {
    expect(
      tagMapFromStyles({
        heading: { ...FALLBACK_KIND_STYLE, htmlTag: "h2" },
        verse: { ...FALLBACK_KIND_STYLE, htmlTag: "script" },
        custom: { ...FALLBACK_KIND_STYLE },
      }),
    ).toEqual({ heading: "h2" });
  });
});

describe("kinds", () => {
  it("title-cases preset labels and leaves custom ids alone", () => {
    expect(kindDisplayLabel("subheading")).toBe("Subheading");
    expect(kindDisplayLabel("strophe")).toBe("strophe");
  });

  it("indexes kinds and Variants across Prayers", () => {
    const custom = raw({
      structure: [
        { id: "x", kind: "epistle-intro", translations: [] },
        { id: "y", kind: "annotation", translations: [] },
      ],
    }) as Prayer;
    expect(indexKinds([tropar(), custom])).toEqual(["annotation", "epistle-intro", "verse"]);
    expect(indexVariants([tropar(), { variants: [variant("de"), variant("en")] } as Prayer])).toEqual([
      { lang: "cu", variant: "synodal-cyrl" },
      { lang: "de", variant: "standard" },
      { lang: "en", variant: "standard" },
    ]);
  });

  it("kind ids start with a letter; input is cleaned as it is typed", () => {
    for (const id of ["Test", "strophe_2", "foo-bar"]) expect(isValidKindId(id)).toBe(true);
    for (const id of ["", "Test kind", "1abc"]) expect(isValidKindId(id)).toBe(false);
    expect(sanitizeKindIdInput("Test kind")).toBe("Testkind");
    expect(sanitizeKindIdInput("1abc")).toBe("abc");
    expect(sanitizeKindIdInput("a".repeat(80))).toHaveLength(64);
  });
});

describe("kind styles", () => {
  const style = (extra: Record<string, unknown>) => ({
    verse: { fontSize: "1rem", color: "base", fontWeight: "400", fontStyle: "normal", ...extra },
  });

  it("resolveStyles: library overrides win, defaults fill gaps, unknown kinds fall back", () => {
    const styles = resolveStyles({
      discoveredKinds: ["verse", "annotation", "refrain"],
      libraryOverrides: { verse: { fontSize: "1.5rem", color: "accent", fontWeight: "400", fontStyle: "italic" } },
    });
    expect(styles.verse).toMatchObject({ fontSize: "1.5rem", color: "accent", textAlign: "justify", htmlTag: "p" });
    expect(styles.annotation).toEqual(DEFAULT_KIND_STYLES.annotation);
    expect(styles.refrain).toEqual(FALLBACK_KIND_STYLE);
  });

  it("normalizeStyleColor maps hexes to tokens and refuses other colours", () => {
    expect(normalizeStyleColor(" Accent ")).toBe("accent");
    expect(normalizeStyleColor("#8B2942")).toBe("accent");
    expect(normalizeStyleColor("#000")).toBe("base");
    expect(normalizeStyleColor("#abcdef")).toBe("base");
    expect(normalizeStyleColor("red")).toBeNull();
    expect(normalizeStyleColor("rgb(0,0,0)")).toBeNull();
  });

  it("validateStyles accepts the defaults and normalizes case", () => {
    expect(validateStyles(DEFAULT_KIND_STYLES).ok).toBe(true);
    const ok = validateStyles(style({ textAlign: "Center", dir: "RTL", htmlTag: "blockquote" }));
    expect(ok.ok && ok.styles.verse).toMatchObject({ textAlign: "center", dir: "rtl", htmlTag: "blockquote" });
  });

  it.each([
    ["textAlign", { textAlign: "right" }],
    ["dir", { dir: "auto" }],
    ["htmlTag", { htmlTag: "script" }],
    ["color", { color: "url(javascript:alert(1))" }],
    ["evil", { evil: "x" }],
  ])("validateStyles refuses a bad %s", (field, extra) => {
    const result = validateStyles(style(extra));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.some((e) => e.path.includes(field))).toBe(true);
  });

  it("sanitizeStyles keeps what it can: hex colours become tokens, bad keys go", () => {
    const { styles, errors } = sanitizeStyles({
      verse: { color: "#1a1a1a" },
      heading: { color: "#8b2942" },
      bad: { color: "url(http://x)" },
      "Test kind": { color: "base" },
    });
    expect(styles.verse?.color).toBe("base");
    expect(styles.heading?.color).toBe("accent");
    expect(styles.bad).toBeUndefined();
    expect(styles["Test kind"]).toBeUndefined();
    expect(errors.some((e) => e.message.includes("invalid kind"))).toBe(true);
  });
});

describe("library helpers", () => {
  it("knows which files are Prayers and whether the name matches the id", () => {
    expect(isPrayerFilename("trisagion.json")).toBe(true);
    expect(isPrayerFilename("manifest.json")).toBe(false);
    expect(isPrayerFilename(".orthodox-prayer-toolkit/styles.json")).toBe(false);
    // What a system or a tool keeps in a folder is no part of the Library.
    for (const path of ["._trisagion.json", "sub/.hidden.json", ".Trashes/a.json", "System Volume Information/a.json", "$RECYCLE.BIN/a.json", "sub/$Recycle.Bin/a.json"]) {
      expect(isPrayerFilename(path)).toBe(false);
    }
    expect(filenameMatchesId("tropar-prokopios.json", "tropar-prokopios")).toBe(true);
    expect(filenameMatchesId("wrong.json", "tropar-prokopios")).toBe(false);
  });

  it("finds id collisions, ignoring case", () => {
    expect(
      findIdCollisions([
        { path: "a/foo.json", id: "foo" },
        { path: "b/Foo.json", id: "Foo" },
        { path: "bar.json", id: "bar" },
      ]),
    ).toEqual([{ id: "foo", paths: ["a/foo.json", "b/Foo.json"] }]);
    expect(freePrayerId("Vater Unser", ["vater unser"])).toBe("Vater Unser-2");
    expect(freePrayerId("a", ["a", "a-2"])).toBe("a-3");
  });

  it("keeps the names of the app's own files off Prayers", () => {
    for (const id of ["manifest", "Manifest", "styles", "TEMPLATES"]) {
      expect(prayerIdProblem(id)).toBe(`“${id}” is a name the app uses for its own files.`);
      expect(isPrayerFilename(`${id}.json`)).toBe(false);
      expect(isPrayerFilename(`sub/${id}.json`)).toBe(false);
    }
    expect(prayerIdProblem("manifestation")).toBeNull();
    // A Prayer that lies where the manifest would is none.
    expect(isLibraryManifest({ id: "manifest", description: "a hymn", variants: [], structure: [] })).toBe(false);
    expect(isLibraryManifest({ name: "Old", version: "1", description: "x" })).toBe(true);
  });

  it("accepts spaces, underscores and capitals in Prayer ids, not reserved names", () => {
    for (const id of ["vater-unser", "Vater Unser", "tropar_ton_5", "A", "2024 Ostern", "console"]) {
      expect(prayerIdProblem(id)).toBeNull();
    }
    for (const id of ["", " lead", "trail ", "-x", "x_", "a/b", "ä", "x.y", "a".repeat(121)]) {
      expect(isValidPrayerId(id)).toBe(false);
    }
    expect(prayerIdProblem("CON")).toMatch(/reserved/);
  });

  it("checks and normalizes the library manifest", () => {
    expect(isLibraryManifest({})).toBe(true);
    expect(isLibraryManifest({ description: "x", defaultVariant: { lang: "de", variant: "standard" } })).toBe(true);
    expect(isLibraryManifest({ description: 1 })).toBe(false);
    expect(isLibraryManifest(null)).toBe(false);
    expect(isLibraryManifest({ stylePrefixStem: "bad_stem" })).toBe(false);
    expect(normalizeLibraryManifest({ description: "x", name: "Old", version: "0.1.0", stylePrefixStem: "" })).toEqual({
      description: "x",
    });
    expect(normalizeLibraryManifest({ stylePrefixStem: "liturgy" })).toEqual({ stylePrefixStem: "liturgy" });
  });
});

describe("style prefix", () => {
  it("validates the stem and falls back to opt", () => {
    for (const stem of ["", "opt", "Liturgy2"]) expect(isValidStylePrefixStem(stem)).toBe(true);
    for (const stem of ["1opt", "opt_", "opt-heading"]) expect(isValidStylePrefixStem(stem)).toBe(false);
    expect(resolveLibraryStylePrefixStem(undefined)).toBe("opt");
    expect(resolveLibraryStylePrefixStem("")).toBe("opt");
    expect(resolveLibraryStylePrefixStem("lit")).toBe("lit");
  });

  it("builds style names with an underscore and an _rtl suffix", () => {
    expect(styleNameWithPrefix("opt", "heading")).toBe("opt_heading");
    expect(styleNameWithPrefix("", "heading")).toBe("heading");
    expect(paragraphStyleName("opt", "verse", "ltr")).toBe("opt_verse");
    expect(paragraphStyleName("", "verse", "rtl")).toBe("verse_rtl");
  });
});

it("resolveStyles: a Kind named like an Object property gets a whole style", () => {
  const styles = resolveStyles({ discoveredKinds: ["constructor", "toString"], libraryOverrides: {} });
  expect(styles["constructor"]).toEqual(FALLBACK_KIND_STYLE);
  expect(styles["toString"]).toEqual(FALLBACK_KIND_STYLE);
});
