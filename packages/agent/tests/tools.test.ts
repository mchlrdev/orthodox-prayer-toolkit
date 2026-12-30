import { describe, expect, it, vi } from "vitest";
import { TOOLS } from "../src/tools";
import { prayer, setup } from "./fakeHost";

const DE = "de/standard";

describe("app_status, library_list, library_search, app_show", () => {
  it("tells what is open, selected and unsaved", async () => {
    const t = setup();
    t.state.open = {
      id: "ostern",
      columns: [{ lang: "de", variant: "standard" }],
      selection: { block: "v1", variant: { lang: "de", variant: "standard" }, start: 0, end: 8, text: "Christus" },
    };
    await t.edit("ostern", [{ op: "set_kind", block: "v2", kind: "annotation" }]);
    const status = await t.ok("app_status");
    expect(status).toMatchObject({ version: "9.9.9", unsaved: ["ostern"], library: { name: "Test Library", prayers: 2 } });
    expect(status.open).toMatchObject({ prayer: "ostern", columns: [DE], selection: { block: "v1", text: "Christus" } });
  });

  it("lists with filter and paging", async () => {
    const t = setup();
    expect((await t.ok("library_list", { limit: 1 })).next_offset).toBe(1);
    expect((await t.ok("library_list", { query: "abe" })).prayers.map((p: any) => p.id)).toEqual(["abend"]);
    expect((await t.ok("library_list", { unsaved_only: true })).total).toBe(0);
    expect(await t.fail("library_list", { limit: 0 })).toContain("limit must be at least 1");
    expect(await t.fail("library_list", { page: 2 })).toContain("page is unknown");
  });

  it("needs a Library", async () => {
    const t = setup();
    t.host.library = () => null;
    expect(await t.fail("library_list")).toContain("No Library is open");
    expect(await t.ok("app_status")).toMatchObject({ library: null });
  });

  it("finds text with Prayer, Block, Variant and context", async () => {
    const t = setup();
    t.state.invalid.add("abend");
    const found = await t.ok("library_search", { query: "christus" });
    expect(found).toMatchObject({ total: 1, skipped: ["abend"] });
    expect(found.hits[0]).toMatchObject({ prayer: "ostern", block: "v1", variant: DE, offset: 0 });
    expect((await t.ok("library_search", { query: "christus", match_case: true })).total).toBe(0);
    expect((await t.ok("library_search", { query: "e", limit: 1 })).next_offset).toBe(1);
  });

  it("opens a Prayer at a Block", async () => {
    const t = setup();
    await t.ok("app_show", { prayer: "abend", variants: ["cu"], block: "v2" });
    expect(t.state.shown).toEqual([{ id: "abend", variants: [{ lang: "cu", variant: "standard" }], block: "v2" }]);
    expect(await t.fail("app_show", { prayer: "abend", block: "zz" })).toContain('No Block "zz"');
  });
});

describe("prayer_read and prayer_validate", () => {
  it("returns compact Blocks with a revision", async () => {
    const t = setup();
    const read = await t.ok("prayer_read", { prayer: "ostern" });
    expect(read.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(read.blocks[1]).toEqual({
      id: "v1",
      kind: "verse",
      text: { [DE]: "Christus ist erstanden\nvon den Toten.", "cu/standard": "Христос воскресе" },
    });
    expect(read.variants.map((v: any) => v.variant)).toEqual([DE, "cu/standard"]);
    expect(read.errors).toEqual([]);
  });

  it("selects Variants and a Block range, or Prayer JSON", async () => {
    const t = setup();
    const read = await t.ok("prayer_read", { prayer: "ostern", variants: ["cu"], from: "v1", count: 1 });
    expect(read.blocks).toEqual([{ id: "v1", kind: "verse", text: { "cu/standard": "Христос воскресе" } }]);
    expect(read.next_from).toBe("v2");
    const json = await t.ok("prayer_read", { prayer: "ostern", format: "json" });
    expect(json.json).toEqual(prayer("ostern"));
    expect(await t.fail("prayer_read", { prayer: "nope" })).toContain('No Prayer "nope"');
    expect(await t.fail("prayer_read", { prayer: "ostern", variants: ["fr"] })).toContain("Variants: de/standard, cu/standard");
  });

  it("validates a Prayer or JSON", async () => {
    const t = setup();
    expect(await t.ok("prayer_validate", { prayer: "ostern" })).toMatchObject({ valid: true });
    const bad = await t.ok("prayer_validate", { json: { ...prayer("x"), structure: [{ id: "a", kind: "nope", translations: [] }] } });
    expect(bad.valid).toBe(false);
    expect(bad.errors[0]).toMatchObject({ block: "a" });
    expect(await t.fail("prayer_validate", {})).toContain("exactly one");
  });
});

describe("prayers_edit", () => {
  const open = (t: ReturnType<typeof setup>, id = "ostern") => (t.state.open = { id, columns: [], selection: null });

  it("edits the open Prayer without a question, one undo step, with a toast", async () => {
    const t = setup();
    open(t);
    const done = await t.edit("ostern", [
      { op: "set_text", block: "v1", variant: DE, text: "A\nB" },
      { op: "set_kind", block: "v2", kind: "annotation" },
    ]);
    expect(t.state.questions).toEqual([]);
    expect(done.changed[0].blocks).toEqual([
      { id: "v1", kind: "verse", text: { [DE]: "A\nB", "cu/standard": "Христос воскресе" } },
      { id: "v2", kind: "annotation", text: { [DE]: "Ehre sei dem Vater. Amen." } },
    ]);
    expect(t.state.notices).toEqual(["Agent changed 2 blocks"]);
    expect(t.state.drafts.get("ostern")!.past).toHaveLength(1);
    expect(done.changed[0].revision).toBe(await t.revision("ostern"));
  });

  it("undoes from the toast", async () => {
    const t = setup();
    open(t);
    await t.edit("ostern", [{ op: "delete_block", block: "v2" }]);
    t.state.undo!();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.blocks("ostern")).toHaveLength(3);
  });

  it("an older toast's Undo does not take back a newer change", async () => {
    const t = setup();
    open(t);
    await t.edit("ostern", [{ op: "delete_block", block: "v2" }]);
    const older = t.state.undo!;
    await t.edit("ostern", [{ op: "delete_block", block: "v1" }]);
    older();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.blocks("ostern").map((b) => b.id)).toEqual(["h1"]);
    expect(t.state.notices.at(-1)).toContain("Could not undo ostern");
  });

  it("asks before changing a Prayer the agent opened itself: showing it widens no rights", async () => {
    const t = setup();
    open(t);
    const kind = (value: string) => ({ op: "set_kind", block: "v2", kind: value });
    // Showing the Prayer the user has open changes nothing.
    await t.ok("app_show", { prayer: "ostern" });
    await t.edit("ostern", [kind("annotation")]);
    expect(t.state.questions).toEqual([]);

    await t.ok("app_show", { prayer: "abend" });
    const change = async () => ({ edits: [{ prayer: "abend", revision: await t.revision("abend"), ops: [kind("annotation")] }] });
    t.state.answers.push("no");
    expect(await t.fail("prayers_edit", await change())).toContain("declined");
    expect(t.state.drafts.get("abend")!.past).toHaveLength(0);
    // Agreed once, it counts as the user's.
    await t.ok("prayers_edit", await change());
    expect(t.state.questions).toHaveLength(2);
    await t.edit("abend", [kind("heading")]);
    expect(t.state.questions).toHaveLength(2);
  });

  it("asks for other Prayers and for more than one, and honours no and always", async () => {
    const t = setup();
    open(t);
    const both = async () => ({
      edits: [
        { prayer: "ostern", revision: await t.revision("ostern"), ops: [{ op: "set_details", book: "horologion" }] },
        { prayer: "abend", revision: await t.revision("abend"), ops: [{ op: "set_details", book: "horologion" }] },
      ],
    });
    t.state.answers.push("no");
    expect(await t.fail("prayers_edit", await both())).toContain("declined");
    expect(t.state.drafts.get("abend")!.prayer.book).toBeUndefined();
    t.state.answers.push("always");
    await t.ok("prayers_edit", await both());
    expect(t.state.drafts.get("abend")!.prayer.book).toBe("horologion");
    expect(t.state.questions.at(-1)).toMatchObject({ kind: "edit", allowAlways: true });
    await t.edit("abend", [{ op: "set_details", book: "other" }]);
    expect(t.state.questions).toHaveLength(2);
  });

  it("is all or nothing", async () => {
    const t = setup();
    open(t);
    const message = await t.fail("prayers_edit", {
      edits: [
        {
          prayer: "ostern",
          revision: await t.revision("ostern"),
          ops: [{ op: "delete_block", block: "v2" }, { op: "set_kind", block: "zz", kind: "verse" }],
        },
      ],
    });
    expect(message).toContain('ops[1] (set_kind): No block "zz"');
    expect(t.blocks("ostern")).toHaveLength(3);
  });

  it("refuses a stale revision and says what the user changed", async () => {
    const t = setup();
    open(t);
    const revision = await t.revision("ostern");
    t.state.type("ostern", (p) => ({
      ...p,
      structure: p.structure.map((b) => (b.id === "v2" ? { ...b, translations: [{ lang: "de", variant: "standard", lines: ["getippt"] }] } : b)),
    }));
    const message = await t.fail("prayers_edit", { edits: [{ prayer: "ostern", revision, ops: [{ op: "delete_block", block: "v1" }] }] });
    expect(message).toContain("changed since you read it");
    expect(message).toContain('"de/standard":"getippt"');
    expect(t.blocks("ostern")).toHaveLength(3);
  });

  it("refuses when the user types while the question is open", async () => {
    const t = setup();
    let answer!: (a: "yes") => void;
    t.state.answers.push(new Promise((r) => (answer = r)));
    const call = t.call("prayers_edit", {
      edits: [{ prayer: "abend", revision: await t.revision("abend"), ops: [{ op: "delete_block", block: "v2" }] }],
    });
    await vi.waitUntil(() => t.state.questions.length > 0);
    t.state.type("abend", (p) => ({ ...p, book: "getippt" }));
    answer("yes");
    expect(await call).toMatchObject({ ok: false, error: expect.stringContaining("changed since you read it") });
    expect(t.blocks("abend")).toHaveLength(3);
  });

  it("refuses when another Library was opened while asking", async () => {
    const t = setup();
    let answer!: (a: "yes") => void;
    t.state.answers.push(new Promise((r) => (answer = r)));
    const call = t.call("prayers_edit", {
      edits: [{ prayer: "abend", revision: await t.revision("abend"), ops: [{ op: "delete_block", block: "v2" }] }],
    });
    await vi.waitUntil(() => t.state.questions.length > 0);
    t.state.key = "lib-2";
    answer("yes");
    expect(await call).toMatchObject({ ok: false, error: expect.stringContaining("Another Library") });
  });

  it("reports bad arguments and a no-op", async () => {
    const t = setup();
    expect(await t.fail("prayers_edit", { edits: [] })).toContain("at least 1");
    expect(await t.fail("prayers_edit", { edits: [{ prayer: "ostern", revision: "x", ops: [{ op: "paint" }] }] })).toContain(
      "edits[0].ops[0].op must be one of set_text",
    );
    open(t);
    const same = await t.edit("ostern", [{ op: "set_kind", block: "v1", kind: "verse" }]);
    expect(same).toMatchObject({ changed: [], unchanged: ["ostern"] });
  });

  describe("operations", () => {
    const run = async (ops: unknown[], start = prayer("p")) => {
      const t = setup([start]);
      open(t, "p");
      await t.edit("p", ops);
      return t.state.drafts.get("p")!.prayer;
    };
    const fails = async (ops: unknown[]) => {
      const t = setup([prayer("p")]);
      return t.fail("prayers_edit", { edits: [{ prayer: "p", revision: await t.revision("p"), ops }] });
    };
    const de = (p: ReturnType<typeof prayer>, id: string) =>
      p.structure.find((b) => b.id === id)!.translations.find((x) => x.lang === "de");

    it("inserts, moves and deletes Blocks", async () => {
      const p = await run([
        { op: "insert_block", after: "h1", id: "a1", kind: "annotation", translations: [{ variant: DE, text: "Stehend." }] },
        { op: "insert_block", after: null, id: "first" },
        { op: "insert_block", id: "last" },
        { op: "move_block", block: "v2", after: null },
        { op: "delete_block", block: "first" },
      ]);
      expect(p.structure.map((b) => b.id)).toEqual(["v2", "h1", "a1", "v1", "last"]);
      expect(await fails([{ op: "insert_block", id: "v1" }])).toContain("already used");
      expect(await fails([{ op: "move_block", block: "v1", after: "v1" }])).toContain("behind itself");
    });

    it("splits by the words the second Block starts with, per Variant", async () => {
      const p = await run([{ op: "split_block", block: "v2", at: [{ variant: "de", before: "Amen." }], id: "v3" }]);
      expect(de(p, "v2")!.lines).toEqual(["Ehre sei dem Vater."]);
      expect(de(p, "v3")!.lines).toEqual(["Amen."]);
      expect(await fails([{ op: "split_block", block: "v2", at: [{ variant: DE, before: "e" }] }])).toContain("more than once");
      expect(await fails([{ op: "split_block", block: "v2", at: [{ variant: DE, offset: 0 }] }])).toContain("empty Block");
    });

    it("merges with the next Block", async () => {
      const p = await run([{ op: "merge_blocks", block: "v1" }]);
      expect(p.structure.map((b) => b.id)).toEqual(["h1", "v1"]);
      expect(de(p, "v1")!.lines).toEqual(["Christus ist erstanden", "von den Toten.", "Ehre sei dem Vater. Amen."]);
      const joined = await run([{ op: "set_kind", block: "v1", kind: "annotation" }, { op: "merge_blocks", block: "h1" }]);
      expect(de(joined, "h1")!.text).toBe("Ostertroparion Christus ist erstanden\nvon den Toten.");
      expect(await fails([{ op: "merge_blocks", block: "v2" }])).toContain("last Block");
    });

    it("uses the given separator for every language, and a space only where none is given", async () => {
      const two = prayer("p", {
        structure: ["a", "b"].map((id, i) => ({
          id,
          kind: "annotation",
          translations: [
            { lang: "de", variant: "standard", text: i ? "Zwei" : "Eins" },
            { lang: "cu", variant: "standard", text: i ? "два" : "Един" },
          ],
        })),
      });
      const merged = async (separator?: string) => {
        const p = await run([{ op: "merge_blocks", block: "a", ...(separator === undefined ? {} : { separator }) }], two);
        return p.structure[0]!.translations.map((t) => t.text);
      };
      expect(await merged("")).toEqual(["EinsZwei", "Единдва"]);
      expect(await merged("-")).toEqual(["Eins-Zwei", "Един-два"]);
      expect(await merged()).toEqual(["Eins Zwei", "Един два"]);
    });

    it("keeps the notes on words that stay when a text is set as plain words", async () => {
      const marked = await run([{ op: "set_note", block: "v2", variant: DE, match: "Amen." }]);
      const reworded = await run([{ op: "set_text", block: "v2", variant: DE, text: "Ehre sei dem Sohne. Amen." }], marked);
      expect(de(reworded, "v2")!.lines).toEqual([[{ t: "text", v: "Ehre sei dem Sohne. " }, { t: "note", v: "Amen." }]]);
      // Runs say the marks themselves.
      const said = await run([{ op: "set_text", block: "v2", variant: DE, lines: [[{ t: "text", v: "Amen." }]] }], marked);
      expect(de(said, "v2")!.lines).toEqual(["Amen."]);
    });

    it("marks and unmarks an inline note", async () => {
      const marked = await run([{ op: "set_note", block: "v2", variant: DE, match: "Amen." }]);
      expect(de(marked, "v2")!.lines).toEqual([[{ t: "text", v: "Ehre sei dem Vater. " }, { t: "note", v: "Amen." }]]);
      const back = await run([{ op: "set_note", block: "v2", variant: DE, match: "Amen.", remove: true }], marked);
      expect(de(back, "v2")!.lines).toEqual(["Ehre sei dem Vater. Amen."]);
      expect(await fails([{ op: "set_note", block: "v1", variant: DE, start: 0, end: 30 }])).toContain("several verse lines");
    });

    it("sets speakers and their labels, details and custom Kinds", async () => {
      const p = await run([
        { op: "set_speaker", block: "v2", speaker: "choir" },
        { op: "update_variant", variant: DE, speakers: { choir: { name: "Chor" } }, license: "CC BY" },
        { op: "set_details", tone: 5, occasion: "Ostern", kinds: [{ id: "refrain", speaker: true }] },
        { op: "set_kind", block: "v1", kind: "refrain" },
      ]);
      expect(p).toMatchObject({ formatVersion: 3, tone: 5, occasion: "Ostern", kinds: [{ id: "refrain", speaker: true }] });
      expect(p.variants[0]).toMatchObject({ license: "CC BY", speakers: { choir: { name: "Chor" } } });
      expect(p.structure[2]!.speaker).toBe("choir");
      expect(await fails([{ op: "set_speaker", block: "h1", speaker: "choir" }])).toContain("does not take a speaker");
      expect(await fails([{ op: "set_kind", block: "v1", kind: "refrain" }])).toContain("not available");
      expect(await fails([{ op: "set_details", tone: 9 }])).toContain("at most 8");
    });

    it("adds, renames and removes Variants", async () => {
      const p = await run([
        { op: "add_variant", variant: "el/standard", title: "Πάσχα" },
        { op: "set_text", block: "v2", variant: "el", text: "Δόξα" },
        { op: "update_variant", variant: "cu", rename: "cu/civil" },
        { op: "remove_variant", variant: DE },
      ]);
      expect(p.variants.map((v) => `${v.lang}/${v.variant}`)).toEqual(["cu/civil", "el/standard"]);
      expect(p.structure[1]!.translations.map((x) => x.variant)).toEqual(["civil"]);
      expect(await fails([{ op: "add_variant", variant: DE, title: "x" }])).toContain("exists already");
      expect(await fails([{ op: "add_variant", variant: "el", title: "x" }])).toContain('"lang/variant"');
      expect(await fails([{ op: "add_variant", variant: "fr/standard", title: "  " }])).toContain("title is empty");
    });

    it("replaces text, and an empty text drops the translation", async () => {
      const p = await run([
        { op: "replace_text", find: "Christus", replace: "Er" },
        { op: "set_text", block: "v2", variant: DE, text: "" },
      ]);
      expect(de(p, "v1")!.lines![0]).toBe("Er ist erstanden");
      expect(p.structure[2]!.translations).toEqual([]);
      expect(await fails([{ op: "replace_text", find: "Buddha", replace: "x" }])).toContain("not found");
      expect(await fails([{ op: "set_text", block: "v1", variant: DE }])).toContain("exactly one of text or lines");
    });

    it("never leaves a Prayer invalid that was valid", async () => {
      const message = await fails([
        { op: "delete_block", block: "h1" },
        { op: "delete_block", block: "v1" },
        { op: "delete_block", block: "v2" },
      ]);
      expect(message).toContain("would not be a valid Prayer");
    });
  });
});

describe("prayer_undo and prayer_redo", () => {
  it("steps only through the agent's own changes", async () => {
    const t = setup();
    t.state.open = { id: "ostern", columns: [], selection: null };
    expect(await t.fail("prayer_undo", { prayer: "ostern" })).toContain("no change of yours");
    await t.edit("ostern", [{ op: "delete_block", block: "v2" }]);
    expect((await t.ok("prayer_undo", { prayer: "ostern" })).added).toEqual(["v2"]);
    expect((await t.ok("prayer_redo", { prayer: "ostern" })).removed).toEqual(["v2"]);
    t.state.type("ostern", (p) => ({ ...p, book: "getippt" }));
    expect(await t.fail("prayer_undo", { prayer: "ostern" })).toContain("not yours any more");
    expect(t.blocks("ostern")).toHaveLength(2);
  });

  it("says when what it took back came from outside, and keeps the agent's own step", async () => {
    const t = setup();
    t.state.open = { id: "ostern", columns: [], selection: null };
    await t.edit("ostern", [{ op: "delete_block", block: "v2" }]);
    // The app's next step is a change from outside that the text does not show.
    const step = t.host.step;
    t.host.step = async () => ({ outside: true });
    const toasts = t.state.notices.length;
    const answer = await t.ok("prayer_undo", { prayer: "ostern" });
    expect(answer.note).toBe("This took back a change made outside the app, not yours.");
    // The app's Undo says it already: one toast, not two.
    expect(t.state.notices).toHaveLength(toasts);
    t.host.step = step;
    expect((await t.ok("prayer_undo", { prayer: "ostern" })).added).toEqual(["v2"]);
  });
});

describe("prayer_create, prayer_save, prayer_delete", () => {
  it("creates after asking and never overwrites", async () => {
    const t = setup();
    expect(await t.fail("prayer_create", { json: prayer("Ostern") })).toContain("never overwritten");
    expect(await t.fail("prayer_create", { json: { id: "x" } })).toContain("Not a valid Prayer");
    t.state.answers.push("no");
    expect(await t.fail("prayer_create", { json: prayer("neu") })).toContain("declined");
    expect(t.state.drafts.has("neu")).toBe(false);
    expect(await t.ok("prayer_create", { json: prayer("neu") })).toMatchObject({ created: "neu" });
    expect(t.state.questions.at(-1)!.kind).toBe("create");
  });

  it("saves unsaved Prayers after asking", async () => {
    const t = setup();
    t.state.open = { id: "ostern", columns: [], selection: null };
    await t.edit("ostern", [{ op: "delete_block", block: "v2" }]);
    t.state.answers.push("no");
    expect(await t.fail("prayer_save", { prayers: ["ostern"] })).toContain("declined");
    expect(await t.ok("prayer_save", { prayers: ["ostern", "abend"] })).toEqual({ saved: ["ostern"], nothing_to_save: ["abend"] });
    expect(t.state.drafts.get("ostern")!.saved.structure).toHaveLength(2);
    t.state.drafts.get("ostern")!.diskConflict = "changed";
    await t.edit("ostern", [{ op: "delete_block", block: "v1" }]);
    expect(await t.fail("prayer_save", { prayers: ["ostern"] })).toContain("outside the app");
  });

  it("always asks before deleting", async () => {
    const t = setup();
    t.state.answers.push("always");
    await t.ok("prayer_delete", { prayer: "abend" });
    await t.ok("prayer_delete", { prayer: "ostern" });
    expect(t.state.questions).toHaveLength(2);
    expect(t.state.questions.every((q) => q.kind === "delete" && !q.allowAlways)).toBe(true);
    expect(await t.fail("prayer_delete", { prayer: "abend" })).toContain("No Prayer");
  });
});

describe("prayer_export", () => {
  it("returns text formats and Word as base64", async () => {
    const t = setup();
    const file = await t.ok("prayer_export", { prayer: "ostern", format: "json" });
    expect(JSON.parse(file.content)).toEqual(prayer("ostern"));
    const flat = await t.ok("prayer_export", { prayer: "ostern", format: "flat-json", variant: "cu" });
    expect(flat.name).toBe("ostern.cu.standard.flat.json");
    const html = await t.ok("prayer_export", { prayer: "ostern", format: "html", html: { wrapper_tag: "section" } });
    expect(html.content).toContain("<section");
    expect(html.content).toContain("Christus ist erstanden");
    expect((await t.ok("prayer_export", { prayer: "ostern", format: "rtf" })).content).toContain("{\\rtf");
    for (const format of ["docx", "docx-parallel"]) {
      const word = await t.ok("prayer_export", { prayer: "ostern", format });
      expect(word.encoding).toBe("base64");
      expect(word.content.startsWith("UEsDB")).toBe(true);
    }
    expect(await t.fail("prayer_export", { prayer: "ostern", format: "pdf" })).toContain("must be one of");
  });

  it("saves where the user chooses", async () => {
    const t = setup();
    const saved = await t.ok("prayer_export", { prayer: "ostern", format: "docx", deliver: "save_dialog" });
    expect(saved).toEqual({ name: "ostern.de.standard.docx", saved_to: "/chosen/file" });
    t.state.saveTo = null;
    expect((await t.ok("prayer_export", { prayer: "ostern", format: "json", deliver: "save_dialog" })).saved_to).toBeNull();
  });
});

describe("styles_read and styles_edit", () => {
  it("asks about the colour that is stored: a hex is Default", async () => {
    const t = setup();
    await t.ok("styles_edit", { kind: "verse", set: { color: "#ff0000" } });
    expect(t.state.questions.at(-1)!.message).toContain("Color Default.");
    await t.ok("styles_edit", { kind: "verse", set: { color: "#8B2942" } });
    expect(t.state.questions.at(-1)!.message).toContain("Color Accent.");
    expect(JSON.stringify(TOOLS.find((tool) => tool.name === "styles_edit"))).not.toMatch(/primary|hex/);
  });

  it("changes a Kind style after asking, and resets it", async () => {
    const t = setup();
    expect((await t.ok("styles_read")).kinds.verse).toMatchObject({ overridden: [] });
    t.state.answers.push("no");
    expect(await t.fail("styles_edit", { kind: "verse", set: { color: "accent" } })).toContain("declined");
    expect((await t.ok("styles_edit", { kind: "verse", set: { color: "accent" } })).style.color).toBe("accent");
    expect(t.state.questions.at(-1)!.kind).toBe("styles");
    // The Kind by its name, not its id.
    expect(t.state.questions.at(-1)!.title).toBe("Change the style of Verse?");
    // The settings as the app names them.
    await t.ok("styles_edit", { kind: "verse", set: { fontWeight: "700", textAlign: "justify", initialCap: "false" } });
    expect(t.state.questions.at(-1)!.message).toBe(
      "An agent wants to change how “Verse” looks in the whole Library: Bold on, Align Justified, Colored first letter off.",
    );
    expect((await t.ok("styles_edit", { kind: "verse", reset: true })).style.color).not.toBe("accent");
    expect(await t.fail("styles_edit", { kind: "verse", set: { fontSize: "huge" } })).toContain("fontSize");
    expect(await t.fail("styles_edit", { kind: "ghost", reset: true })).toContain("No Kind");
    expect(await t.fail("styles_edit", { kind: "verse" })).toContain("either set or reset");
  });
});

describe("waiting for the user", () => {
  it("says a long import is still running, not that a question is open", async () => {
    const t = setup(undefined, { waitMs: 20 });
    const read = t.host.importSource;
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    t.host.importSource = async (request) => (await held, read(request));
    const first = await t.ok("import_start", { lang: "de", variant: "standard", text: "Ostern" });
    expect((first as { message: string }).message).toBe("Still running in the app. Call request_result for the outcome. Do not repeat this call.");
    go();
    expect(await t.ok("request_result", { request: first.request })).toMatchObject({ status: "done" });
  });

  it("answers waiting, keeps the question open and runs once", async () => {
    const t = setup(undefined, { waitMs: 20 });
    let answer!: (a: "yes") => void;
    t.state.answers.push(new Promise((r) => (answer = r)));
    const first = await t.ok("prayer_delete", { prayer: "abend" });
    expect(first).toMatchObject({ status: "waiting", request: "r1" });
    expect((first as { message: string }).message).toContain("A question is open");
    // A second write queues behind it; a read does not wait.
    const second = await t.ok("prayer_delete", { prayer: "ostern" });
    expect(second).toMatchObject({ status: "waiting", request: "r2" });
    expect((await t.ok("library_list")).total).toBe(2);
    expect(t.state.questions).toHaveLength(1);
    expect(t.runtime.log()[1]!.outcome).toBe("waiting");
    answer("yes");
    expect(await t.ok("request_result", { request: "r1" })).toEqual({ status: "done", result: { deleted: "abend" } });
    expect(await t.ok("request_result", { request: "r2" })).toEqual({ status: "done", result: { deleted: "ostern" } });
    expect(t.state.questions).toHaveLength(2);
    expect(await t.fail("request_result", { request: "r9" })).toContain("No request");
  });

  it("reports a later no", async () => {
    const t = setup(undefined, { waitMs: 10 });
    let answer!: (a: "no") => void;
    t.state.answers.push(new Promise((r) => (answer = r)));
    await t.ok("prayer_delete", { prayer: "abend" });
    answer("no");
    expect(await t.ok("request_result", { request: "r1" })).toMatchObject({ status: "failed", error: expect.stringContaining("declined") });
    expect(t.runtime.log().at(-1)).toMatchObject({ tool: "prayer_delete", outcome: "declined" });
  });

  it("changes nothing after Agent access was turned off", async () => {
    const t = setup(undefined, { waitMs: 10 });
    let answer!: (a: "yes") => void;
    t.state.answers.push(new Promise((r) => (answer = r)));
    await t.ok("prayer_delete", { prayer: "abend" });
    t.runtime.close();
    answer("yes");
    expect(await t.ok("request_result", { request: "r1" })).toMatchObject({ status: "failed" });
    expect(t.state.drafts.has("abend")).toBe(true);
  });
});

it("has a title, description and annotations on every tool", () => {
  for (const tool of TOOLS) {
    expect(tool.name).toMatch(/^[a-z_]+$/);
    expect(tool.title.length).toBeGreaterThan(0);
    expect(tool.description.length).toBeGreaterThan(20);
    expect(tool.input.json.type).toBe("object");
  }
});

describe("an id two files share", () => {
  const shared = () => {
    const t = setup();
    t.host.files = (id) => (id === "ostern" ? ["ostern.json", "sub/ostern.json"] : [`${id}.json`]);
    return t;
  };

  it("is read, but never edited, saved, undone or deleted; both files are named", async () => {
    const t = shared();
    const revision = await t.revision("ostern");
    const calls: [string, object][] = [
      ["prayers_edit", { edits: [{ prayer: "ostern", revision, ops: [{ op: "set_kind", block: "v2", kind: "annotation" }] }] }],
      ["prayer_undo", { prayer: "ostern" }],
      ["prayer_save", { prayers: ["ostern"] }],
      ["prayer_delete", { prayer: "ostern" }],
    ];
    for (const [name, args] of calls) {
      const message = await t.fail(name, args);
      expect(message).toContain("ostern.json, sub/ostern.json");
    }
    expect(t.state.questions).toEqual([]);
    expect(t.state.drafts.get("ostern")).toMatchObject({ past: [] });
  });
});
