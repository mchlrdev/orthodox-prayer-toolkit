/**
 * Production Electron build without vite-plugin-electron's nested closeBundle.
 *
 * On Windows CI, `ELECTRON=1 vite build` (plugin builds main/preload inside
 * closeBundle) can leave esbuild workers alive and hang forever. This script
 * builds renderer → main → preload as separate top-level Vite builds, then exits.
 *
 * Dev (`pnpm dev:electron`) still uses vite-plugin-electron in vite.config.ts.
 */
import { build as viteBuild, mergeConfig, defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const appVersion = JSON.parse(
  readFileSync(resolve(appRoot, "package.json"), "utf8"),
).version;

// vite-plugin-electron helpers (externalize Node builtins + electron)
const {
  build: buildElectronEntry,
  withExternalBuiltins,
  resolveViteConfig,
} = require("vite-plugin-electron");

async function buildRenderer() {
  console.log("[build-electron] renderer…");
  await viteBuild(
    defineConfig({
      configFile: false,
      root: appRoot,
      define: {
        __APP_VERSION__: JSON.stringify(appVersion),
      },
      plugins: [react()],
      resolve: {
        alias: {
          "@": resolve(appRoot, "src"),
        },
      },
      base: "./",
      build: {
        outDir: "dist",
        emptyOutDir: true,
        // PERF_READABLE=1: unminified renderer, for CPU profiles with names (scripts/perf-print.mjs).
        ...(process.env.PERF_READABLE ? { minify: false } : {}),
      },
    }),
  );
}

async function buildMain() {
  console.log("[build-electron] main…");
  await buildElectronEntry({
    entry: resolve(appRoot, "electron/main.ts"),
    vite: {
      root: appRoot,
      build: {
        outDir: "dist-electron",
        emptyOutDir: true,
        rollupOptions: {
          // Tesseract starts its worker thread from a file in node_modules.
          external: ["electron", "electron-updater", "tesseract.js"],
        },
      },
    },
  });
}

async function buildModelWorker() {
  console.log("[build-electron] model worker…");
  await buildElectronEntry({
    entry: resolve(appRoot, "electron/modelWorker.ts"),
    vite: {
      root: appRoot,
      build: {
        outDir: "dist-electron",
        emptyOutDir: false,
        rollupOptions: {
          // Native module: shipped from node_modules (unpacked from the asar).
          external: ["electron", "node-llama-cpp"],
        },
      },
    },
  });
}

async function buildTypesetWorker() {
  console.log("[build-electron] print engine worker…");
  await buildElectronEntry({
    entry: resolve(appRoot, "electron/typesetWorker.ts"),
    vite: {
      root: appRoot,
      build: {
        outDir: "dist-electron",
        emptyOutDir: false,
        rollupOptions: {
          // Native addon: shipped from node_modules (unpacked from the asar).
          external: ["electron", "@orthodox-prayer-toolkit/typeset"],
        },
      },
    },
  });
}

async function buildPreload() {
  console.log("[build-electron] preload…");
  const config = withExternalBuiltins(
    resolveViteConfig({
      vite: mergeConfig(
        {
          root: appRoot,
          build: {
            outDir: "dist-electron",
            emptyOutDir: false,
            rollupOptions: {
              input: resolve(appRoot, "electron/preload.ts"),
              output: {
                format: "cjs",
                entryFileNames: "preload.cjs",
                inlineDynamicImports: true,
              },
              external: ["electron"],
            },
          },
        },
        {},
      ),
    }),
  );
  await viteBuild(config);
}

async function main() {
  process.chdir(appRoot);
  await buildRenderer();
  await buildMain();
  await buildModelWorker();
  await buildTypesetWorker();
  await buildPreload();
  console.log("[build-electron] done");
  // Ensure CI shells exit even if a stray handle remains.
  process.exit(0);
}

main().catch((error) => {
  console.error("[build-electron] failed:", error);
  process.exit(1);
});
