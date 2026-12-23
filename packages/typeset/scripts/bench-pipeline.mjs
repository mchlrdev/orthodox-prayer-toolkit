// Measures what one edit costs in the print view, stage by stage, as the app
// runs it: Core builds the book, the source goes renderer → main → engine
// process (structured clone, two hops), Typst sets it, the result comes back
// the same way, the renderer maps anchors to cells and fetches the SVGs of
// the pages that changed (at most the ones near the viewport).
//   node scripts/bench-pipeline.mjs [runs] [scenario…]
// EDIT=line adds a line's worth of text per run (every edit reflows the rest
// of the book) instead of one character.
import { readFileSync } from "node:fs";
import { serialize, deserialize } from "node:v8";
import { fileURLToPath } from "node:url";
import { buildPrintBook, buildPrintCover, printCells, DEFAULT_KIND_STYLES } from "@orthodox-prayer-toolkit/core";
import { TypesetEngine, bundledFontDir } from "../index.js";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const prayer = JSON.parse(readFileSync(`${root}examples/ostergebete.json`, "utf8"));
const columns = [
  { lang: "de", variant: "standard" },
  { lang: "en", variant: "standard" },
];
const RUNS = Number(process.argv[2] ?? 15);
/** Pages near the viewport the view holds an SVG for. */
const VISIBLE = 6;

/** A Block with German text early in the Prayer, to type into. */
const editIndex = prayer.structure.findIndex((b, i) => i >= 2 && b.translations?.some((t) => t.lang === "de"));

/**
 * One long Prayer: the example's Blocks `n` times, each copy with its own
 * words (so no copy is set from another's memo), as a long service would be.
 */
function longPrayer(n) {
  const p = structuredClone(prayer);
  const words = ["Herr", "Gnade", "Licht", "Ehre", "Frieden", "Lord", "mercy", "light", "glory", "peace"];
  p.structure = Array.from({ length: n }, (_, copy) =>
    prayer.structure.map((b) => ({
      ...structuredClone(b),
      id: `${b.id}-${copy}`,
      translations: b.translations?.map((t) => ({
        ...t,
        ...(t.lines ? { lines: t.lines.map((l, i) => (i === 0 ? `${words[copy % 10]} ${copy}: ${l}` : l)) } : {}),
      })),
    })),
  ).flat();
  return p;
}
const LONG = longPrayer(Number(process.env.COPIES ?? 15));
const LINE = " und wieder und wieder ein Wort, damit die Zeile voll wird und umbricht";

function edited(text, base = prayer) {
  const p = structuredClone(base);
  const t = p.structure[editIndex].translations.find((t) => t.lang === "de");
  t.lines[0] = text + t.lines[0];
  return p;
}

const SCENARIOS = {
  prayer: (p) => ({ prayers: [p], layout: { page: {} }, title: p.variants[0]?.title }),
  stress: (p) => ({
    prayers: Array.from({ length: 40 }, (_, i) => (i === 0 ? p : { ...p, id: `${p.id}~${i}` })),
    layout: { page: { titlePage: true, contents: true, padTo: "16" } },
    title: p.variants[0]?.title,
  }),
  cover: (p) => ({ prayers: [p], layout: { page: {}, cover: { mode: "separate" } }, title: p.variants[0]?.title }),
  long: (p) => ({ prayers: [p], layout: { page: {} }, title: p.variants[0]?.title }),
  longCover: (p) => ({ prayers: [p], layout: { page: {}, cover: { mode: "separate" } }, title: p.variants[0]?.title }),
};
const LONG_SCENARIOS = new Set(["long", "longCover"]);

/** One structured-clone hop (Electron IPC and utilityProcess both clone). */
function hop(value) {
  return deserialize(serialize(value));
}

const ms = (t) => performance.now() - t;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const max = (xs) => Math.max(...xs);

async function run(name) {
  const engine = new TypesetEngine([bundledFontDir], false);
  const make = SCENARIOS[name];
  const stages = { build: [], ipcOut: [], compile: [], ipcBack: [], cells: [], svg: [], cover: [], total: [] };
  let svgPages = [];
  let resultBytes = 0;
  let sourceBytes = 0;
  let prevHashes = [];
  let text = "";
  for (let i = -1; i < RUNS; i++) {
    // Run -1 is the cold set (opening the view); not counted.
    if (i >= 0) text += process.env.EDIT === "line" ? LINE : "x";
    const t0 = performance.now();
    let t = t0;
    const opts = { ...make(edited(text, LONG_SCENARIOS.has(name) ? LONG : prayer)), columns, styles: DEFAULT_KIND_STYLES };
    const book = buildPrintBook(opts);
    const build = ms(t);

    let coverMs = 0;
    if (name === "cover" || name === "longCover") {
      // As the view does it: the cover sheet first, drawn, then the book again.
      t = performance.now();
      const sheet = buildPrintCover({ ...opts, pages: prevHashes.length || 4 });
      const c = await engine.compileAsync(hop(hop(sheet.source)));
      hop(hop(c));
      hop(hop(engine.pageSvg(0, c.pages[0].hash)));
      coverMs = ms(t);
    }

    t = performance.now();
    const sent = hop(hop(book.source));
    const ipcOut = ms(t);
    t = performance.now();
    const result = await engine.compileAsync(sent);
    const compile = ms(t);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    t = performance.now();
    const back = hop(hop(result));
    const ipcBack = ms(t);
    t = performance.now();
    printCells(back.anchors, book.geometry, back.pages);
    const cells = ms(t);

    // Pages whose hash changed, as many as the view shows near the edit.
    t = performance.now();
    const changed = back.pages
      .map((p, index) => ({ p, index }))
      .filter(({ p, index }) => prevHashes[index] !== p.hash)
      .slice(0, VISIBLE);
    for (const { p, index } of changed) hop(hop(engine.pageSvg(index, p.hash)));
    const svg = ms(t);
    prevHashes = back.pages.map((p) => p.hash);
    if (i < 0) {
      console.log(
        `${name}: ${back.pages.length} pages, source ${(book.source.length / 1024).toFixed(0)} KB, cold ${(ms(t0)).toFixed(0)} ms (compile ${compile.toFixed(0)})`,
      );
      continue;
    }
    svgPages.push(changed.length);
    resultBytes = serialize(result).length;
    sourceBytes = serialize(book.source).length;
    Object.entries({ build, ipcOut, compile, ipcBack, cells, svg, cover: coverMs, total: ms(t0) }).forEach(([k, v]) =>
      stages[k].push(v),
    );
  }
  const row = Object.entries(stages)
    .filter(([k, v]) => k !== "cover" || max(v) > 0)
    .map(([k, v]) => `${k} ${median(v).toFixed(1)}/${max(v).toFixed(0)}`)
    .join("  ");
  console.log(`  per edit, median/max ms: ${row}`);
  console.log(
    `  changed pages fetched (median) ${median(svgPages)}, result ${(resultBytes / 1024).toFixed(0)} KB, source ${(sourceBytes / 1024).toFixed(0)} KB`,
  );
  engine.release();
}

for (const name of process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(SCENARIOS)) await run(name);
