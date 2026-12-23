// Measures the two prototype risks: cold compile of a ~300-page bilingual
// book, and the recompile after a one-character edit near the front.
//   node scripts/bench.mjs [targetPages]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildPrintBook, DEFAULT_KIND_STYLES } from "@orthodox-prayer-toolkit/core";
import { TypesetEngine, bundledFontDir } from "../index.js";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const examples = ["ostergebete", "dankgebete-nach-der-heiligen-kommunion"].map((name) =>
  JSON.parse(readFileSync(`${root}examples/${name}.json`, "utf8")),
);
const columns = [
  { lang: "de", variant: "standard" },
  { lang: "en", variant: "standard" },
];
const target = Number(process.argv[2] ?? 300);

function book(copies, edit = "") {
  const prayers = [];
  for (let i = 0; i < copies; i++) {
    const p = structuredClone(examples[i % examples.length]);
    p.id = `${p.id}-${i}`;
    if (i === 0 && edit) {
      const t = p.structure[2].translations.find((t) => t.lang === "de");
      t.lines[0] = edit + t.lines[0];
    }
    prayers.push(p);
  }
  return buildPrintBook({
    prayers,
    columns,
    styles: DEFAULT_KIND_STYLES,
    title: "Gebetbuch",
    subtitle: "Prototyp",
    layout: { page: { titlePage: true, contents: true, padTo: "16" } },
  });
}

const t0 = performance.now();
const engine = new TypesetEngine([bundledFontDir], false);
console.log(`engine + fonts: ${(performance.now() - t0).toFixed(0)} ms`);

// Find how many prayer copies give ~target pages.
let copies = 4;
let r = engine.compile(book(copies).source);
if (!r.ok) {
  console.error(r.errors.slice(0, 5));
  process.exit(1);
}
const perCopy = (r.pages.length - 3) / copies;
copies = Math.max(1, Math.round((target - 3) / perCopy));

const fresh = new TypesetEngine([bundledFontDir], false);
const base = book(copies);
r = fresh.compile(base.source);
console.log(
  `cold: ${r.pages.length} pages, ${copies} prayers, ${base.source.length} chars: ${r.compileMs.toFixed(0)} ms (total ${r.totalMs.toFixed(0)} ms), anchors ${r.anchors.length}`,
);
const again = fresh.compile(base.source);
console.log(`unchanged recompile: ${again.compileMs.toFixed(0)} ms`);

const times = [];
let text = "";
for (let i = 0; i < 12; i++) {
  text += "x";
  const e = fresh.compile(book(copies, text).source);
  times.push(e.compileMs);
  if (!e.ok) console.error(e.errors.slice(0, 3));
}
times.sort((a, b) => a - b);
console.log(
  `1-char edit on page ~4, 12 runs: median ${times[6].toFixed(0)} ms, min ${times[0].toFixed(0)}, max ${times[11].toFixed(0)}`,
);

// Edit at the end of the book (only the last pages move).
const lastTimes = [];
for (let i = 0; i < 6; i++) {
  const b = book(copies);
  const s = b.source.replace(/#"Amen\."/g, (m, off) => m).replace(/(#")([^"]*)("\]#metadata\("e\|[^"]*-\d+\|[^"]*\|0"\)\]\)\n)(?![\s\S]*#opt-row)/, `$1${"y".repeat(i + 1)}$2$3`);
  const e = fresh.compile(s);
  lastTimes.push(e.compileMs);
}
lastTimes.sort((a, b) => a - b);
console.log(`1-char edit on the last page, 6 runs: median ${lastTimes[3].toFixed(0)} ms`);

let t = performance.now();
const svg = fresh.pageSvg(5);
console.log(`one page SVG: ${(performance.now() - t).toFixed(1)} ms, ${(svg.length / 1024).toFixed(0)} KB`);
t = performance.now();
const pdf = fresh.pdf(base.source);
console.log(`PDF: ${(performance.now() - t).toFixed(0)} ms, ${(pdf.length / 1024 / 1024).toFixed(1)} MB`);
const out = fileURLToPath(new URL("../bench-out", import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/book.pdf`, pdf);
writeFileSync(`${out}/book.typ`, base.source);
writeFileSync(`${out}/page-6.svg`, svg);
console.log(`rss: ${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MB`);
