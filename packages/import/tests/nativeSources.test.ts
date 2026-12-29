/**
 * The native app's side of the readers: the same Sources as jsdom (and so as
 * Electron's browser) from the element trees of the native reader. The
 * `*.tree.json` fixtures are that reader's real answers to `page.html` and to a
 * .docx of `document.xml` and `styles.xml`.
 */

import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readImportInput } from "../src/importDraft/readInput";
import { readDocxElements } from "../src/importDraft/docxSegments";
import { pageInfo, readHtmlDocument, staticElementInfo } from "../src/importDraft/htmlSegments";
import { docxSource, htmlSource, scanImageSource, scanPdfSource } from "../src/importDraft/nativeSources";
import type { OcrLine } from "../src/importDraft/ocrLayout";
import { treeDocument, type TreeElement, type TreeNode } from "../src/importDraft/treeDocument";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const { window } = new JSDOM("");

/** A jsdom element in the reader's tree format. */
function tree(el: Element): TreeElement {
  const word = el.namespaceURI?.includes("wordprocessingml");
  const attributes: Record<string, string> = {};
  for (const a of el.attributes) attributes[a.namespaceURI?.includes("wordprocessingml") ? `w:${a.localName}` : a.name] = a.value;
  const children: TreeNode[] = [];
  for (const child of el.childNodes) {
    if (child.nodeType === 3) children.push(child.nodeValue ?? "");
    else if (child.nodeType === 1) children.push(tree(child as Element));
  }
  return [word ? `w:${el.localName}` : el.tagName, attributes, children];
}

describe("the element tree as a document", () => {
  const page = fixture("page.html");
  const parsed = new window.DOMParser().parseFromString(page, "text/html");

  it("segments a page exactly as the DOM does", () => {
    const facade = treeDocument(tree(parsed.documentElement)) as unknown as Document;
    const fromTree = readHtmlDocument(facade, staticElementInfo, { page: pageInfo(facade) });
    expect(fromTree).toEqual(readHtmlDocument(parsed, staticElementInfo, { page: pageInfo(parsed) }));
    expect(fromTree.segments.length).toBeGreaterThan(5);
  });

  it("answers the selectors the readers use", () => {
    const doc = treeDocument(tree(parsed.documentElement));
    expect(doc.querySelector('meta[property="og:site_name"], meta[name="og:site_name"]')?.getAttribute("content")).toBe(
      "Beispielseite",
    );
    expect(doc.querySelectorAll("main, article, [role=main]")).toHaveLength(1);
    expect(doc.querySelector("p")?.closest("[lang]")).toBeNull();
  });
});

describe("the native reader's answers", () => {
  it("HTML: title, chrome, stylesheet looks, line breaks", () => {
    const source = htmlSource(JSON.parse(fixture("page.tree.json")), { name: "page" });
    expect(source.page).toEqual({ title: "Morgengebet – Beispiel", siteName: "Beispielseite" });
    expect(source.segments.map((s) => [s.text, s.furniture ?? false])).toEqual([
      ["Start", true],
      ["Morgengebet", false],
      ["Dreimal", false],
      ["Heiliger Gott, heiliger Starker,\nheiliger Unsterblicher,\nerbarme Dich unser.", false],
      ["Priester: Gesegnet ist unser Gott, allezeit, jetzt und immerdar und in alle Ewigkeit.", false],
      ["Leser:", false],
      ["Amen.", false],
      ["Impressum", true],
    ]);
    const [, heading, rubric, hymn] = source.segments;
    expect(heading!.look).toMatchObject({ tag: "h1", weight: "bold", size: "32px", align: "center" });
    expect(rubric!.look).toMatchObject({ class: "rubric", style: "italic", color: "rgb(204, 0, 0)", size: "16px" });
    expect(hymn).toMatchObject({ lang: "de", look: { align: "start", color: "rgb(0, 0, 0)" } });
  });

  it("Word: the same Source as from the XML in a DOM", () => {
    const element = (name: string) =>
      new window.DOMParser().parseFromString(fixture(name), "application/xml").documentElement;
    const fromXml = readDocxElements({ document: element("document.xml"), styles: element("styles.xml") });
    const fromTree = docxSource(JSON.parse(fixture("word.tree.json")));
    expect(fromTree).toEqual(fromXml);
    expect(fromTree.segments.map((s) => s.text)).toEqual([
      "Morgengebet",
      "Priester: Gesegnet ist unser Gott.\nAmen.",
      "Ἅγιος ὁ Θεός",
      "Святый Боже",
    ]);
  });
});

describe("recognised scans", () => {
  const line = (text: string, y: number): OcrLine => ({
    text,
    bbox: { x0: 100, y0: y, x1: 900, y1: y + 40 },
    baseline: { x0: 100, y0: y + 32, x1: 900, y1: y + 32 },
    rowHeight: 40,
    confidence: 95,
    words: text.split(" ").map((w, i) => ({
      text: w,
      bbox: { x0: 100 + i * 150, y0: y, x1: 220 + i * 150, y1: y + 40 },
      confidence: 95,
    })),
  });
  const lines = [line("Свѧ_тый Бо_же", 100), line("поми_луй насъ", 150)];

  it("turns the Church Slavonic pack's dashes into hyphens, for that pack only", () => {
    const text = (languages: string[]) =>
      scanImageSource({ image: "", width: 1000, height: 1000, lines }, languages)
        .segments.map((s) => s.text)
        .join(" ");
    expect(text(["cu"])).not.toContain("_");
    expect(text(["rus"])).toContain("_");
  });

  it("places a scanned PDF's areas in points", () => {
    const source = scanPdfSource({ pages: [{ page: 1, width: 500, height: 500, scale: 2, lines }] }, ["rus"]);
    expect(source.format).toBe("pdf");
    expect(source.segments[0]!.area).toMatchObject({ page: 1, x: 50, width: 135 });
  });
});

it("pasted text loses control characters; a vertical tab is a line break", async () => {
  const none = async () => Promise.reject(new Error("unused"));
  const input = { text: "Uno\u000bDue\u0001\u000c\u001fTre", html: null, fileName: null };
  const { source } = await readImportInput(input, { readHtml: none, fetchSource: none });
  expect(source.segments.map((s) => s.text)).toEqual(["Uno\nDueTre"]);
});
