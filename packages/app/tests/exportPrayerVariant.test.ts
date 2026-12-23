import { describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { exportPrayerVariant } from "../src/session/exportPrayerVariant";
import { samplePrayer, stubApi, unzipTexts } from "./helpers";

const de = { lang: "de", variant: "standard" };
const cu = { lang: "cu", variant: "synodal-cyrl" };
const plainHtml = { tagMap: { verse: "p" }, wrapperEnabled: false, wrapperTag: "article", wrapperAttributes: "" };

/** de + cu, one verse Block; with a speaker when `speaker` is given. */
function prayer(speaker?: string): Prayer {
  const p = samplePrayer();
  p.variants.push({ ...cu, title: "Оутро", license: "unknown", source: "test" });
  p.structure[0]!.translations.push({ ...cu, text: "Господи помилуй." });
  if (speaker) {
    p.formatVersion = 2;
    p.variants[0]!.speakers = { [speaker]: { name: "Priester", short: "P" } };
    p.structure[0]!.speaker = speaker;
  }
  return p;
}

/** Export and return [file name, content] handed to the save dialog. */
async function exported(...args: Parameters<typeof exportPrayerVariant> extends [unknown, ...infer R] ? R : never) {
  const saveExport = vi.fn(async () => "/tmp/out");
  await exportPrayerVariant(stubApi({ saveExport }), ...args);
  return saveExport.mock.calls[0]! as unknown as [string, string | Uint8Array];
}

describe("exportPrayerVariant", () => {
  it("saves flat JSON of the chosen Variant, empty Blocks only on request", async () => {
    const p = prayer();
    p.structure.push({ id: "b2", kind: "annotation", translations: [] });
    const [name, content] = await exported(p, cu);
    expect(name).toBe("morning.cu.synodal-cyrl.flat.json");
    expect(JSON.parse(content as string)).toMatchObject({
      lang: "cu",
      title: "Оутро",
      structure: [{ id: "b1", kind: "verse", text: "Господи помилуй." }],
    });
    const [, withEmpty] = await exported(p, de, "flat-json", { includeBlocksWithoutTranslation: true });
    expect(JSON.parse(withEmpty as string).structure[1]).toEqual({ id: "b2", kind: "annotation", text: "" });
  });

  it("saves HTML, parsing the wrapper attributes", async () => {
    const [name, content] = await exported(prayer(), de, "html", { html: plainHtml });
    expect(name).toBe("morning.de.standard.html");
    expect(content).toBe('<p data-kind="verse" dir="ltr">Herr, erbarme dich.</p>\n');
    const [, wrapped] = await exported(prayer(), de, "html", {
      html: { ...plainHtml, wrapperEnabled: true, wrapperAttributes: 'class="prayer"' },
    });
    expect(wrapped).toMatch(/^<article [^>]*class="prayer"/);
  });

  it("saves Layout RTF as text and DOCX as a zip", async () => {
    const [rtfName, rtf] = await exported(prayer(), de, "layout", { layout: { layoutFormat: "rtf", prefixStem: "opt" } });
    expect(rtfName).toBe("morning.de.standard.rtf");
    expect(rtf).toContain("opt_verse");
    const [docxName, docx] = await exported(prayer(), de, "layout", { layout: { layoutFormat: "docx", prefixStem: "" } });
    expect(docxName).toBe("morning.de.standard.docx");
    expect(unzipTexts(docx as Uint8Array)["word/document.xml"]).toContain("Herr, erbarme dich.");
  });

  it("saves a Word table: language gutter on by default, speaker column from Core", async () => {
    const columns: [typeof de, typeof cu] = [de, cu];
    const grid = async (p: Prayer, gutterColumn?: boolean) => {
      const [name, docx] = await exported(p, de, "docx-parallel", { parallel: { columns, prefixStem: "opt", gutterColumn } });
      expect(name).toBe("morning.de.standard.cu.synodal-cyrl.docx");
      return unzipTexts(docx as Uint8Array)["word/document.xml"]!;
    };
    expect((await grid(prayer())).match(/<w:gridCol/g)).toHaveLength(3);
    expect((await grid(prayer(), false)).match(/<w:gridCol/g)).toHaveLength(2);
    const withSpeaker = await grid(prayer("priest"));
    expect(withSpeaker.match(/<w:gridCol/g)).toHaveLength(5);
    expect(withSpeaker).toContain("Priester:");
  });

  it("passes speaker options, and none when no Block has a speaker", async () => {
    const [, short] = await exported(prayer("priest"), de, "html", {
      html: plainHtml,
      speakers: { placement: "inline", form: "short", separator: ". " },
    });
    expect(short).toContain("P.");
    expect(short).not.toContain("Priester");
    const [, off] = await exported(prayer("priest"), de, "html", { html: plainHtml, speakers: { placement: "off" } });
    expect(off).not.toContain("Priester");

    const [, withOpts] = await exported(prayer(), de, "html", { html: plainHtml, speakers: { placement: "off", form: "short" } });
    const [, without] = await exported(prayer(), de, "html", { html: plainHtml });
    expect(withOpts).toBe(without);
  });
});
