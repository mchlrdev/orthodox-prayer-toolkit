import type { Plugin } from "vite";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  createFileExclusive,
  deleteFileHolding,
  renameNoReplace,
  replaceFile,
  resolveUnderRoot,
  walkJsonFiles,
} from "./nodeFs";
import { fetchSource } from "../import/src/importDraft/sourceFetch";
import {
  checkTypesetSlug,
  LIBRARY_FONT_DIR,
  typesetAddFontDir,
  checkTypesetSource,
  MAX_OUTPUT_PROFILE,
  MAX_TYPESET_SOURCE,
  typesetCompile,
  typesetFamilies,
  typesetInspectProfile,
  typesetPageSvg,
  typesetPdf,
  typesetRelease,
  typesetSetFiles,
  typesetWarm,
  checkTypesetSlot,
  checkTypesetFiles,
  MAX_TYPESET_FILES,
} from "./typesetService";

const PREFIX = "/__ptk";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Request body as bytes; rejects (and stops reading) past `limit`. */
function readBytes(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(Buffer.from(c));
    });
    req.on("end", () => resolveBody(new Uint8Array(Buffer.concat(chunks))));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/**
 * Dev-only filesystem bridge so the renderer can run in a normal browser
 * against the toolkit examples/ library (no Electron required).
 */
export function prayerToolkitBrowserFs(toolkitRoot: string): Plugin {
  const examplesRoot = resolve(toolkitRoot, "examples");

  return {
    name: "prayer-toolkit-browser-fs",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith(PREFIX)) {
          next();
          return;
        }

        try {
          const url = new URL(req.url, "http://localhost");
          const route = url.pathname.slice(PREFIX.length);

          if (route === "/typeset/compile" && req.method === "POST") {
            const body = await readBytes(req, MAX_TYPESET_SOURCE * 4);
            sendJson(res, 200, await typesetCompile(checkTypesetSource(Buffer.from(body).toString("utf8")), checkTypesetSlot(url.searchParams.get("slot"))));
            return;
          }
          if (route === "/typeset/svg" && req.method === "GET") {
            const page = Number(url.searchParams.get("page"));
            const hash = url.searchParams.get("hash") ?? undefined;
            if (!Number.isInteger(page) || page < 0 || (hash !== undefined && !/^[0-9a-f]{32}$/.test(hash))) {
              sendJson(res, 400, { error: "Invalid page" });
              return;
            }
            try {
              const svg = await typesetPageSvg(page, hash, checkTypesetSlot(url.searchParams.get("slot")));
              res.statusCode = 200;
              res.setHeader("Content-Type", "image/svg+xml");
              res.end(svg);
            } catch (err) {
              sendJson(res, 409, { error: err instanceof Error ? err.message : String(err) });
            }
            return;
          }
          if (route === "/typeset/profile" && req.method === "POST") {
            try {
              sendJson(res, 200, await typesetInspectProfile(await readBytes(req, MAX_OUTPUT_PROFILE)));
            } catch (err) {
              sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
            }
            return;
          }
          if (route === "/typeset/pdf" && req.method === "POST") {
            try {
              const raw = await readBytes(req, MAX_TYPESET_SOURCE * 4 + MAX_OUTPUT_PROFILE);
              const form = await new Response(raw as BodyInit, {
                headers: { "Content-Type": String(req.headers["content-type"] ?? "") },
              }).formData();
              const source = checkTypesetSource(form.get("source"));
              const profile = form.get("profile");
              const slug = checkTypesetSlug(Number(form.get("slug")));
              const pdf = await typesetPdf(
                source,
                {
                  ...(profile instanceof Blob ? { outputProfile: new Uint8Array(await profile.arrayBuffer()) } : {}),
                  slug,
                },
                checkTypesetSlot(form.get("slot")),
              );
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/pdf");
              res.end(Buffer.from(pdf));
            } catch (err) {
              sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
            }
            return;
          }
          if (route === "/typeset/files" && req.method === "POST") {
            const raw = await readBytes(req, MAX_TYPESET_FILES + 1024 * 1024);
            const form = await new Response(raw as BodyInit, {
              headers: { "Content-Type": String(req.headers["content-type"] ?? "") },
            }).formData();
            const files: Record<string, Uint8Array> = {};
            for (const [path, value] of form) {
              if (value instanceof Blob) files[path] = new Uint8Array(await value.arrayBuffer());
            }
            await typesetSetFiles(checkTypesetFiles(files));
            sendJson(res, 200, { ok: true });
            return;
          }
          if (route === "/typeset/fonts" && req.method === "POST") {
            const root = url.searchParams.get("root") || examplesRoot;
            sendJson(res, 200, await typesetAddFontDir(resolveUnderRoot(root, LIBRARY_FONT_DIR)));
            return;
          }
          if (route === "/typeset/families" && req.method === "GET") {
            sendJson(res, 200, await typesetFamilies());
            return;
          }
          if (route === "/typeset/warm" && req.method === "POST") {
            await typesetWarm();
            sendJson(res, 200, { ok: true });
            return;
          }
          if (route === "/typeset/close" && req.method === "POST") {
            await typesetRelease();
            sendJson(res, 200, { ok: true });
            return;
          }

          if (route === "/fetch" && req.method === "GET") {
            try {
              sendJson(res, 200, await fetchSource(url.searchParams.get("url") ?? ""));
            } catch (err) {
              sendJson(res, 400, {
                error: err instanceof Error ? err.message : String(err),
              });
            }
            return;
          }

          if (route === "/startup" && req.method === "GET") {
            sendJson(res, 200, {
              root: existsSync(examplesRoot) ? examplesRoot : null,
            });
            return;
          }

          if (route === "/list" && req.method === "GET") {
            const root = url.searchParams.get("root") || examplesRoot;
            if (resolve(root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const files: string[] = [];
            walkJsonFiles(root, root, files);
            sendJson(res, 200, { files: files.sort() });
            return;
          }

          if (route === "/read" && req.method === "GET") {
            const root = url.searchParams.get("root") || examplesRoot;
            const relativePath = url.searchParams.get("path");
            if (!relativePath) {
              sendJson(res, 400, { error: "path required" });
              return;
            }
            if (resolve(root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(root, relativePath);
            sendJson(res, 200, { content: readFileSync(full, "utf8") });
            return;
          }

          if (route === "/readTexts" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              paths: unknown;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const relativePaths = body.paths;
            if (
              !Array.isArray(relativePaths) ||
              !relativePaths.every((p): p is string => typeof p === "string")
            ) {
              sendJson(res, 400, { error: "paths must be a string array" });
              return;
            }
            const MAX_READ_TEXTS = 100;
            if (relativePaths.length > MAX_READ_TEXTS) {
              sendJson(res, 400, {
                error: `Too many paths (max ${MAX_READ_TEXTS})`,
              });
              return;
            }
            const files = relativePaths.map((relativePath) => {
              const full = resolveUnderRoot(body.root, relativePath);
              return { path: relativePath, text: readFileSync(full, "utf8") };
            });
            sendJson(res, 200, { files });
            return;
          }

          if (route === "/write" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              path: string;
              content: string;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(body.root, body.path);
            mkdirSync(dirname(full), { recursive: true });
            writeFileSync(full, body.content, "utf8");
            sendJson(res, 200, { ok: true });
            return;
          }

          if (route === "/create" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              path: string;
              content: string;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(body.root, body.path);
            sendJson(res, 200, { created: createFileExclusive(full, body.content) });
            return;
          }

          if (route === "/replace" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              path: string;
              expected: string | null;
              content: string;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(body.root, body.path);
            sendJson(res, 200, { replaced: replaceFile(full, body.expected, body.content) });
            return;
          }

          if (route === "/delete" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              path: string;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(body.root, body.path);
            rmSync(full, { force: true });
            sendJson(res, 200, { ok: true });
            return;
          }

          if (route === "/delete-text" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              path: string;
              expected: string;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(body.root, body.path);
            sendJson(res, 200, { deleted: deleteFileHolding(full, body.expected) });
            return;
          }

          if (route === "/rename" && req.method === "POST") {
            const body = JSON.parse(await readBody(req)) as {
              root: string;
              from: string;
              to: string;
            };
            if (resolve(body.root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const from = resolveUnderRoot(body.root, body.from);
            const to = resolveUnderRoot(body.root, body.to);
            renameNoReplace(from, to);
            sendJson(res, 200, { ok: true });
            return;
          }

          if (route === "/exists" && req.method === "GET") {
            const root = url.searchParams.get("root") || examplesRoot;
            const relativePath = url.searchParams.get("path");
            if (!relativePath) {
              sendJson(res, 400, { error: "path required" });
              return;
            }
            if (resolve(root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const full = resolveUnderRoot(root, relativePath);
            sendJson(res, 200, { exists: existsSync(full) });
            return;
          }

          const configFile =
            route === "/styles/library"
              ? ".orthodox-prayer-toolkit/styles.json"
              : route === "/templates/library"
                ? ".orthodox-prayer-toolkit/templates.json"
                : route === "/memory/library"
                  ? ".orthodox-prayer-toolkit/memory.json"
                  : null;

          if (configFile && req.method === "GET") {
            const root = url.searchParams.get("root") || examplesRoot;
            if (resolve(root) !== resolve(examplesRoot)) {
              sendJson(res, 403, { error: "Only examples library allowed in browser dev" });
              return;
            }
            const path = resolveUnderRoot(root, configFile);
            sendJson(res, 200, {
              content: existsSync(path) ? readFileSync(path, "utf8") : null,
            });
            return;
          }

          if (route === "/export" && req.method === "POST") {
            // Browser: download via Content-Disposition
            const body = JSON.parse(await readBody(req)) as {
              defaultName: string;
              content: string;
            };
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.setHeader(
              "Content-Disposition",
              `attachment; filename="${body.defaultName.replace(/"/g, "")}"`,
            );
            res.end(body.content);
            return;
          }

          sendJson(res, 404, { error: `Unknown route ${route}` });
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    },
  };
}
