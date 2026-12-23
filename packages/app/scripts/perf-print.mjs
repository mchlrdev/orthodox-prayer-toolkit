/**
 * Print view timings in the built Electron app (not shipped; see
 * docs/performance.md → Print view).
 *
 *   PERF_READABLE=1 node scripts/build-electron.mjs   # once, after changes
 *   node scripts/perf-print.mjs [prayer-id] [--edits N] [--profile out.cpuprofile] [--reopen]
 *   node scripts/perf-print.mjs --long 150 [--cover] …
 *
 * The Library is a temporary copy of `examples/`. `--long N` adds the
 * Prayer `perf-long`: ostergebete's Blocks N times, each copy with its own
 * words (150: 2250 Blocks, 169 pages in two columns); `--cover` gives it a
 * separate cover sheet. Other flags: --profile-open, --profile-reopen,
 * --trace (style/layout by event and invalidation cause), --css "<rules>"
 * (an experiment), --shot file.png (a focused row, for pixel comparisons).
 *
 * Starts the app with a fresh profile on the examples Library, opens the
 * Prayer, points at Print (warm), opens the print view and types N
 * characters into an early Block, one per idle commit. Reports:
 *   open    Print click → page count shown and first page image decoded
 *   edit    keystroke → the pages set again (status no longer busy)
 *   blocked longest task and sum of long tasks (> 50 ms) per step
 * With --profile, a CPU profile of the edits (self time per function); with
 * --trace, renderer main-thread time of the edits by event (style, layout…).
 */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const long = Number(flag("--long", 0));
const prayerId = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? (long ? "perf-long" : "ostergebete");
const edits = Number(flag("--edits", 5));
const profileOut = flag("--profile", null);
const reopen = args.includes("--reopen");
const trace = args.includes("--trace");
const port = 9300 + Math.floor(Math.random() * 500);

const userData = mkdtempSync(join(tmpdir(), "ptk-perf-"));
const library = join(userData, "perf-library");
cpSync(resolve(appRoot, "../../examples"), library, { recursive: true });
if (long) writeLongPrayer(long, args.includes("--cover"));
// The Library opens from the recent list without a dialog only when trusted.
writeFileSync(join(userData, "trusted-libraries.json"), JSON.stringify([library]));
const electronBin = join(appRoot, "node_modules/.bin/electron");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(
  electronBin,
  [
    ".",
    `--user-data-dir=${userData}`,
    `--remote-debugging-port=${port}`,
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
  ],
  { cwd: appRoot, env, stdio: ["ignore", "ignore", "pipe"] },
);
let stderr = "";
child.stderr.on("data", (d) => (stderr += d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageTarget() {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && /index\.html/.test(t.url));
      if (page) return page;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`The app did not start.\n${stderr}`);
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(String(e.data));
    if (msg.method) listeners.get(msg.method)?.(msg.params);
    const p = msg.id && pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  });
  const ready = new Promise((r) => ws.addEventListener("open", r));
  return {
    ready,
    close: () => ws.close(),
    on: (method, fn) => listeners.set(method, fn),
    send(method, params = {}) {
      const msgId = ++id;
      ws.send(JSON.stringify({ id: msgId, method, params }));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(msgId);
          reject(new Error(`CDP ${method} timed out`));
        }, 120_000);
        pending.set(msgId, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
      });
    },
  };
}

let cdp;
const debug = process.env.PERF_DEBUG ? (...a) => console.error("[perf]", ...a) : () => undefined;
async function evaluate(expression) {
  debug(expression.slice(0, 80).replace(/\s+/g, " "));
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

/** Runs in the page: helpers for waiting and long tasks. */
const PAGE_HELPERS = `
window.__perf = {
  tasks: [],
  wait: async (test, ms = 60000) => {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const v = test();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("timeout: " + test);
  },
  frame: () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))),
  take() { const t = this.tasks; this.tasks = []; return { longest: Math.max(0, ...t), sum: t.reduce((a, b) => a + b, 0) }; },
};
new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__perf.tasks.push(Math.round(e.duration)))).observe({ type: "longtask" });
true`;

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

try {
  const target = await pageTarget();
  cdp = connect(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await evaluate(`new Promise((r) => { const go = () => document.body.innerText.includes("Library") ? r(true) : setTimeout(go, 50); go(); })`);
  // Fresh profile: the examples Library as the recent one, What's new seen.
  await evaluate(`(() => {
    localStorage.setItem("orthodox-prayer-toolkit.recent-libraries", JSON.stringify([{ path: ${JSON.stringify(library)}, lastOpened: Date.now() }]));
    localStorage.setItem("orthodox-prayer-toolkit.whats-new", JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }));
    setTimeout(() => location.reload(), 50);
    return true;
  })()`);
  await sleep(1500);
  await evaluate(PAGE_HELPERS);
  await evaluate(`(async () => {
    const recent = await __perf.wait(() => [...document.querySelectorAll("button, [role=button]")].find((b) => b.textContent.includes("perf-library")));
    recent.click();
    return true;
  })()`);

  // Open the Prayer (editor view).
  const openPrayer = await evaluate(`(async () => {
    const btn = await __perf.wait(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(prayerId)})));
    __perf.take();
    const t0 = performance.now();
    btn.click();
    await __perf.wait(() => document.querySelector(".inline-block [contenteditable=true]"));
    await __perf.frame();
    return { ms: Math.round(performance.now() - t0), rows: document.querySelectorAll(".inline-block").length, ...__perf.take() };
  })()`);
  console.log(`prayer ${prayerId}: ${openPrayer.rows} rows, editor open ${openPrayer.ms} ms, blocked longest ${openPrayer.longest} / sum ${openPrayer.sum} ms`);

  const openPrint = (warm) =>
    evaluate(`(async () => {
      const b = document.querySelector('[aria-label="Print view"]');
      if (${warm}) { b.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); await new Promise((r) => setTimeout(r, 2000)); }
      __perf.take();
      const t0 = performance.now();
      b.click();
      await __perf.wait(() => /page/.test(document.querySelector(".print-status")?.textContent ?? ""));
      const status = performance.now() - t0;
      const img = await __perf.wait(() => document.querySelector(".print-page-img"));
      await img.decode().catch(() => undefined);
      await __perf.frame();
      const image = performance.now() - t0;
      // Done: nothing set any more (with a separate cover, the sheet too).
      const st = () => document.querySelector(".print-status");
      await new Promise((r) => setTimeout(r, 50));
      await __perf.wait(() => st()?.dataset.busy !== "true");
      return { status: Math.round(status), image: Math.round(image), settled: Math.round(performance.now() - t0), pages: st().textContent, ...__perf.take() };
    })()`);

  const extraCss = flag("--css", null);
  if (extraCss) {
    // Experiment: extra CSS before the print view opens.
    await evaluate(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(extraCss)}; document.head.append(s); return true; })()`);
  }
  const profileOpen = args.includes("--profile-open");
  if (profileOpen) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  const open = await openPrint(true);
  if (profileOpen) summarize((await cdp.send("Profiler.stop")).profile);
  console.log(`print open (warmed): pages shown ${open.status} ms, first image ${open.image} ms, settled ${open.settled} ms (${open.pages}); blocked longest ${open.longest} / sum ${open.sum} ms`);
  await sleep(1500);

  if (profileOut) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  if (args.includes("--drop-has")) {
    // Experiment: without the :has() rules (does their invalidation cost?).
    const dropped = await evaluate(`(() => { let n = 0; for (const sheet of document.styleSheets) { const rules = sheet.cssRules; for (let i = rules.length - 1; i >= 0; i--) if (rules[i].cssText.includes(":has(")) { sheet.deleteRule(i); n++; } } return n; })()`);
    console.log(`dropped ${dropped} :has() rules`);
  }
  const traceEvents = [];
  let traceDone = null;
  if (trace) {
    cdp.on("Tracing.dataCollected", (p) => traceEvents.push(...p.value));
    traceDone = new Promise((r) => cdp.on("Tracing.tracingComplete", r));
    await cdp.send("Tracing.start", {
      categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking,blink,v8",
      transferMode: "ReportEvents",
    });
  }
  const times = [];
  const blocked = [];
  for (let i = 0; i < edits; i++) {
    await evaluate(`(() => {
      const rows = document.querySelectorAll(".inline-block [contenteditable=true]");
      const el = rows[Math.min(3, rows.length - 1)];
      // Focus once, as a person typing on would; refocusing restyles more.
      if (document.activeElement !== el) {
        el.focus();
        const sel = getSelection(); sel.selectAllChildren(el); sel.collapseToEnd();
      }
      __perf.take();
      window.__t0 = performance.now();
      return true;
    })()`);
    await cdp.send("Input.insertText", { text: "x" });
    const r = await evaluate(`(async () => {
      const s = () => document.querySelector(".print-status");
      await __perf.wait(() => s()?.dataset.busy === "true", 5000).catch(() => undefined);
      await __perf.wait(() => s()?.dataset.busy !== "true");
      await __perf.frame();
      const ms = Math.round(performance.now() - window.__t0);
      // Late work (validation 500 ms after the commit, page images) counts as blocked time.
      await new Promise((r) => setTimeout(r, 900));
      return { ms, ...__perf.take() };
    })()`);
    times.push(r.ms);
    blocked.push(r);
  }
  if (trace) {
    await cdp.send("Tracing.end");
    await traceDone;
    summarizeTrace(traceEvents);
  }
  if (profileOut) {
    const { profile } = await cdp.send("Profiler.stop");
    writeFileSync(profileOut, JSON.stringify(profile));
    summarize(profile);
  }
  console.log(
    `edit (keystroke → pages set, includes the 400 ms idle commit): median ${median(times)} ms [${times.join(", ")}]; blocked longest median ${median(blocked.map((b) => b.longest))} / sum median ${median(blocked.map((b) => b.sum))} ms`,
  );

  const shot = flag("--shot", null);
  if (shot) {
    // A focused row over a page (plate, ring, text), without the caret: for pixel comparisons.
    await evaluate(`(async () => {
      const s = document.createElement("style"); s.textContent = "*{caret-color:transparent!important}"; document.head.append(s);
      const el = document.querySelectorAll(".inline-block [contenteditable=true]")[3];
      el.focus(); el.closest(".inline-block").scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, 1500));
      return true;
    })()`);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(shot, Buffer.from(data, "base64"));
  }
  if (reopen) {
    await evaluate(`(async () => { document.querySelector('[aria-label="Print view"]').click(); await new Promise((r) => setTimeout(r, 1500)); return true; })()`);
    const profileReopen = args.includes("--profile-reopen");
    if (profileReopen) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
      await cdp.send("Profiler.start");
    }
    const again = await openPrint(true);
    if (profileReopen) summarize((await cdp.send("Profiler.stop")).profile);
    console.log(`print re-open (warmed): pages shown ${again.status} ms, first image ${again.image} ms, settled ${again.settled} ms; blocked longest ${again.longest} / sum ${again.sum} ms`);
  }
} finally {
  cdp?.close();
  child.kill();
  await sleep(300);
  rmSync(userData, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
}

/** Prints the top functions by self time. */
function summarize(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const dt = profile.timeDeltas;
  profile.samples.forEach((id, i) => {
    const n = byId.get(id);
    const f = n.callFrame;
    const key = `${f.functionName || "(anonymous)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
  });
  // Who calls the native layout reads (forced layout).
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n);
  const callers = new Map();
  profile.samples.forEach((id, i) => {
    const n = byId.get(id);
    if (!/getBoundingClientRect|getClientRects|offsetHeight|offsetWidth/.test(n.callFrame.functionName)) return;
    const chain = [];
    for (let p = parent.get(id); p && chain.length < 4; p = parent.get(p.id)) chain.push(`${p.callFrame.functionName || "(anon)"}:${p.callFrame.lineNumber + 1}`);
    const key = `${n.callFrame.functionName} ← ${chain.join(" ← ")}`;
    callers.set(key, (callers.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
  });
  if (callers.size) {
    console.log("layout reads by caller (ms):");
    for (const [k, v] of [...callers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${v.toFixed(0).padStart(6)}  ${k}`);
  }
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  console.log("top self time (ms):");
  for (const [k, v] of top) console.log(`  ${v.toFixed(0).padStart(6)}  ${k}`);
}

/** Main-thread time of the renderer by top-level trace event (self time not split). */
function summarizeTrace(events) {
  const main = events.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain");
  const ofMain = events.filter((e) => main && e.pid === main.pid && e.tid === main.tid && e.ph === "X" && e.dur);
  const total = new Map();
  for (const e of ofMain) total.set(e.name, (total.get(e.name) ?? 0) + e.dur / 1000);
  const names = ["RunTask", "FunctionCall", "v8.callFunction", "UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "UpdateLayer", "HitTest", "ParseHTML", "Decode Image", "ImageDecodeTask", "MajorGC", "MinorGC", "V8.GC_SCAVENGER", "IntersectionObserverController::computeIntersections", "ScheduleStyleRecalculation", "InvalidateLayout"];
  const reasons = new Map();
  for (const e of events) {
    if (!/InvalidationTracking/.test(e.name)) continue;
    const d = e.args?.data ?? {};
    const k = `${e.name.replace("InvalidationTracking", "")}: ${d.reason ?? d.changedAttribute ?? d.changedClass ?? d.changedId ?? d.changedPseudo ?? d.selectors?.[0]?.selector ?? "?"} on ${d.nodeName ?? "?"}`;
    reasons.set(k, (reasons.get(k) ?? 0) + 1);
  }
  if (reasons.size) {
    console.log("style/layout invalidations during the edits (count):");
    for (const [k, v] of [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${String(v).padStart(6)}  ${k}`);
  }
  console.log("renderer main thread during the edits (ms, inclusive):");
  for (const [k, v] of [...total.entries()].filter(([k]) => names.includes(k) || total.get(k) > 50).sort((a, b) => b[1] - a[1]).slice(0, 20))
    console.log(`  ${v.toFixed(0).padStart(6)}  ${k}`);
}

/** The long test Prayer (see the header) in the temporary Library. */
function writeLongPrayer(copies, cover) {
  const base = JSON.parse(readFileSync(join(library, "ostergebete.json"), "utf8"));
  const words = ["Herr", "Gnade", "Licht", "Ehre", "Frieden", "Lord", "mercy", "light", "glory", "peace"];
  const p = structuredClone(base);
  p.id = "perf-long";
  p.variants = p.variants.map((v) => ({ ...v, title: `Perf long (${copies})` }));
  p.structure = Array.from({ length: copies }, (_, copy) =>
    base.structure.map((b) => ({
      ...structuredClone(b),
      id: `${b.id}-${copy}`,
      translations: b.translations?.map((t) => ({
        ...t,
        ...(t.lines ? { lines: t.lines.map((l, i) => (i === 0 ? `${words[copy % 10]} ${copy}: ${l}` : l)) } : {}),
        ...(t.text ? { text: `${words[copy % 10]} ${copy}: ${t.text}` } : {}),
      })),
    })),
  ).flat();
  writeFileSync(join(library, "perf-long.json"), JSON.stringify(p, null, 2));
  if (cover) {
    writeFileSync(
      join(library, "perf-long.layout.json"),
      JSON.stringify({ formatVersion: 1, editions: [{ id: "main", name: "Main", cover: { mode: "separate" } }] }),
    );
  }
}
