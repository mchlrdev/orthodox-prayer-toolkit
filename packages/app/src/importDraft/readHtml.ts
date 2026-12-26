/**
 * HTML Reader with the browser: the page is made safe, laid out in a frame and
 * its computed styles become the segments' look. The segmentation itself is
 * `htmlSegments.ts` (shared with the native app, which computes those styles
 * in Rust).
 */

import type { SegmentLook, Source } from "@orthodox-prayer-toolkit/core";
import {
  NEVER_SHOWN,
  pageInfo,
  readHtmlDocument,
  staticElementInfo,
  type ElementInfoFn,
  type ReadHtmlOptions,
} from "@orthodox-prayer-toolkit/import/importDraft/htmlSegments";

export {
  pageInfo,
  readHtmlDocument,
  staticElementInfo,
  type ElementInfo,
  type ElementInfoFn,
  type ReadHtmlOptions,
} from "@orthodox-prayer-toolkit/import/importDraft/htmlSegments";

const UNSAFE_ELEMENTS =
  "script, iframe, frame, frameset, object, embed, link, base, meta, noscript, " +
  "img, picture, video, audio, source, track, svg, canvas, input, select, textarea, form";

/** Drop everything that could run, load or submit; keep text and inline styles. */
export function sanitizeHtml(doc: Document): void {
  for (const el of [...doc.querySelectorAll(UNSAFE_ELEMENTS)]) {
    // A form's text stays; only its element goes.
    if (el.tagName === "FORM") el.replaceWith(...el.childNodes);
    else el.remove();
  }
  for (const el of [...doc.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (
        name.startsWith("on") ||
        name === "src" ||
        name === "srcset" ||
        name === "action" ||
        name === "formaction" ||
        name === "href" ||
        name === "xlink:href" ||
        name === "srcdoc"
      ) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

/** Look from the browser's computed styles (the page laid out in a frame). */
export function computedElementInfo(win: Window): ElementInfoFn {
  return (el) => {
    const cs = win.getComputedStyle(el);
    const display = cs.display;
    const hidden =
      NEVER_SHOWN.has(el.tagName) || display === "none" || cs.visibility === "hidden";
    const block = !display.startsWith("inline") && display !== "contents";
    const pre = cs.whiteSpace.startsWith("pre") || cs.whiteSpace === "break-spaces";
    const look: SegmentLook = {
      weight: Number(cs.fontWeight) >= 600 || cs.fontWeight === "bold" ? "bold" : "normal",
      style: cs.fontStyle,
      size: cs.fontSize,
      color: cs.color,
      align: cs.textAlign,
    };
    return { hidden, block, pre, look };
  };
}

const FRAME_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:";

/**
 * Read HTML with the browser's layout: the sanitized page is laid out in a
 * sandboxed frame (no scripts, no network) and its computed styles become
 * the segments' look. Falls back to {@link staticElementInfo}.
 */
export async function readHtml(html: string, options: ReadHtmlOptions = {}): Promise<Source> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  options = { ...options, page: options.page ?? pageInfo(doc) };
  sanitizeHtml(doc);
  const csp = doc.createElement("meta");
  csp.setAttribute("http-equiv", "Content-Security-Policy");
  csp.setAttribute("content", FRAME_CSP);
  doc.head.prepend(csp);

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:900px;height:900px;border:0;pointer-events:none";
  const loaded = new Promise<void>((resolve) => {
    frame.addEventListener("load", () => resolve(), { once: true });
  });
  frame.srcdoc = `<!doctype html>${doc.documentElement.outerHTML}`;
  document.body.append(frame);
  try {
    await loaded;
    const laidOut = frame.contentDocument;
    const win = frame.contentWindow;
    if (!laidOut?.body || !win) return readHtmlDocument(doc, staticElementInfo, options);
    return readHtmlDocument(laidOut, computedElementInfo(win), options);
  } finally {
    frame.remove();
  }
}
