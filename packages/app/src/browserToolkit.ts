import type { ModelStatus, PrayerToolkitApi } from "../electron/preload";
import { newestNotesVersion, RELEASE_NOTES } from "./releaseNotes";
import { viteAppVersion } from "./viteAppVersion";

const PREFIX = "/__ptk";

const STAND_IN_MODEL: ModelStatus = {
  model: { name: "Stand-in model", version: "dev", size: 0 },
  state: "stand-in",
  received: 0,
};

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed: ${res.status}`);
  }
  return data;
}

/** Browser dev: the output profile for PDF/X-4 lives only in this tab. */
let browserOutputProfile: { name: string; bytes: Uint8Array } | null = null;

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/**
 * Browser-dev implementation of the toolkit API (Vite middleware → examples/).
 */
export function createBrowserToolkitApi(): PrayerToolkitApi {
  return {
    getStartupLibrary: async () => {
      const data = await getJson<{ root: string | null }>(`${PREFIX}/startup`);
      return data.root;
    },

    openLibraryFolder: async () => {
      // Folder picking needs Electron; browser preview stays on examples.
      return null;
    },

    createLibraryFolder: async () => {
      // Creating libraries needs Electron.
      return null;
    },

    openLibraryPath: async () => {
      throw new Error(
        "Browser preview is pinned to the examples library. Run pnpm dev:electron to open another folder.",
      );
    },

    listJsonFiles: async (libraryRoot) => {
      const data = await getJson<{ files: string[] }>(
        `${PREFIX}/list?root=${encodeURIComponent(libraryRoot)}`,
      );
      return data.files;
    },

    readText: async (libraryRoot, relativePath) => {
      const data = await getJson<{ content: string }>(
        `${PREFIX}/read?root=${encodeURIComponent(libraryRoot)}&path=${encodeURIComponent(relativePath)}`,
      );
      return data.content;
    },

    readTexts: async (libraryRoot, relativePaths) => {
      const data = await getJson<{ files: { path: string; text: string }[] }>(
        `${PREFIX}/readTexts`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ root: libraryRoot, paths: relativePaths }),
        },
      );
      return data.files;
    },

    writeText: async (libraryRoot, relativePath, content) => {
      await getJson(`${PREFIX}/write`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: libraryRoot, path: relativePath, content }),
      });
    },

    createText: async (libraryRoot, relativePath, content) => {
      const data = await getJson<{ created: boolean }>(`${PREFIX}/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: libraryRoot, path: relativePath, content }),
      });
      return data.created;
    },

    deleteFile: async (libraryRoot, relativePath) => {
      await getJson(`${PREFIX}/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: libraryRoot, path: relativePath }),
      });
    },

    renameFile: async (libraryRoot, fromRelative, toRelative) => {
      await getJson(`${PREFIX}/rename`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          root: libraryRoot,
          from: fromRelative,
          to: toRelative,
        }),
      });
    },

    exists: async (libraryRoot, relativePath) => {
      const data = await getJson<{ exists: boolean }>(
        `${PREFIX}/exists?root=${encodeURIComponent(libraryRoot)}&path=${encodeURIComponent(relativePath)}`,
      );
      return data.exists;
    },

    readLibraryStyles: async (libraryRoot) => {
      const data = await getJson<{ content: string | null }>(
        `${PREFIX}/styles/library?root=${encodeURIComponent(libraryRoot)}`,
      );
      return data.content;
    },

    writeLibraryStyles: async (libraryRoot, content) => {
      await getJson(`${PREFIX}/styles/library`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: libraryRoot, content }),
      });
    },

    readLibraryTemplates: async (libraryRoot) => {
      const data = await getJson<{ content: string | null }>(
        `${PREFIX}/templates/library?root=${encodeURIComponent(libraryRoot)}`,
      );
      return data.content;
    },

    writeLibraryTemplates: async (libraryRoot, content) => {
      await getJson(`${PREFIX}/templates/library`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: libraryRoot, content }),
      });
    },

    readLibraryMemory: async (libraryRoot) => {
      const data = await getJson<{ content: string | null }>(
        `${PREFIX}/memory/library?root=${encodeURIComponent(libraryRoot)}`,
      );
      return data.content;
    },

    writeLibraryMemory: async (libraryRoot, content) => {
      await getJson(`${PREFIX}/memory/library`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: libraryRoot, content }),
      });
    },

    typesetCompile: (source, slot) =>
      getJson(`${PREFIX}/typeset/compile${slot ? `?slot=${slot}` : ""}`, { method: "POST", body: source }),
    typesetPageSvg: async (index, hash, slot) => {
      const params = new URLSearchParams({ page: String(index), ...(hash ? { hash } : {}), ...(slot ? { slot } : {}) });
      const res = await fetch(`${PREFIX}/typeset/svg?${params}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Page ${index + 1} could not be drawn`);
      return res.text();
    },
    typesetFamilies: () => getJson(`${PREFIX}/typeset/families`),
    typesetLibraryFonts: (libraryRoot) =>
      getJson(`${PREFIX}/typeset/fonts?${new URLSearchParams({ root: libraryRoot })}`, { method: "POST" }),
    typesetSetFiles: async (files) => {
      const form = new FormData();
      for (const [path, bytes] of Object.entries(files)) form.append(path, new Blob([bytes as BlobPart]));
      await getJson(`${PREFIX}/typeset/files`, { method: "POST", body: form });
    },
    typesetWarm: async () => {
      await fetch(`${PREFIX}/typeset/warm`, { method: "POST" });
    },
    typesetClose: async () => {
      await fetch(`${PREFIX}/typeset/close`, { method: "POST" });
    },
    typesetOutputProfile: async () => (browserOutputProfile ? { name: browserOutputProfile.name } : null),
    typesetPickOutputProfile: async () => {
      const file = await pickFile(".icc,.icm");
      if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        // The engine checks it is a CMYK printer profile and reads its name.
        const { description } = (await getJson(`${PREFIX}/typeset/profile`, {
          method: "POST",
          body: bytes as BodyInit,
        })) as { description: string };
        browserOutputProfile = { name: description || file.name.replace(/\.(icc|icm)$/i, ""), bytes };
      }
      return browserOutputProfile ? { name: browserOutputProfile.name } : null;
    },
    typesetSavePdf: async (source, suggestedName, pdfx, slug, slot) => {
      // Browser dev: download instead of a save dialog.
      if (pdfx && !browserOutputProfile) throw new Error("Choose the printer's output profile first.");
      const form = new FormData();
      form.set("source", source);
      if (slug) form.set("slug", String(slug));
      if (slot) form.set("slot", slot);
      if (pdfx) form.set("profile", new Blob([browserOutputProfile!.bytes as BlobPart]));
      const res = await fetch(`${PREFIX}/typeset/pdf`, { method: "POST", body: form });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "PDF could not be made");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${suggestedName || "book"}${pdfx ? " (PDF-X4)" : ""}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return a.download;
    },

    fetchSource: async (address) => {
      const params = new URLSearchParams({ url: address });
      return getJson(`${PREFIX}/fetch?${params}`) as Promise<{
        url: string;
        contentType: string;
        text: string;
      }>;
    },

    // Agent access needs the desktop app (a local server in the main process).
    setAgentAccess: async () => null,
    getAgentAccess: async () => null,
    onAgentRequest: () => () => undefined,
    respondAgentRequest: () => undefined,

    // The Built-in model lives in the desktop app; browser dev uses a stand-in.
    getModelStatus: async () => STAND_IN_MODEL,
    downloadModel: async () => undefined,
    cancelModelDownload: async () => undefined,
    removeModel: async () => undefined,
    onModelStatus: () => () => undefined,
    getModelDevice: async () => null,
    onModelDevice: () => () => undefined,
    // Browser dev decides with the stand-in model in the window (standInModel.ts).
    startDecision: async () => {
      throw new Error("The Built-in model needs the desktop app");
    },
    startGenerate: async () => {
      throw new Error("The Built-in model needs the desktop app");
    },
    cancelDecision: async () => undefined,
    onDecision: () => () => undefined,

    // Text recognition for scans needs the desktop app.
    getOcrLanguages: async () => [],
    downloadOcrLanguage: async () => {
      throw new Error("Text recognition needs the desktop app");
    },
    cancelOcrDownload: async () => undefined,
    removeOcrLanguage: async () => undefined,
    onOcrLanguages: () => () => undefined,
    recognizeImage: async () => {
      throw new Error("Text recognition needs the desktop app");
    },
    cancelRecognize: async () => undefined,
    onOcrProgress: () => () => undefined,

    pickPrayerJson: () =>
      new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";
        input.addEventListener("change", () => {
          const file = input.files?.[0];
          if (!file) {
            resolve(null);
            return;
          }
          void file.text().then((content) => {
            resolve({ name: file.name, content });
          });
        });
        input.addEventListener("cancel", () => resolve(null));
        input.click();
      }),

    saveExport: async (defaultName, content) => {
      const lower = defaultName.toLowerCase();
      const mime = lower.endsWith(".html")
        ? "text/html;charset=utf-8"
        : lower.endsWith(".rtf")
          ? "application/rtf;charset=utf-8"
          : lower.endsWith(".docx")
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : "application/json";
      const blob =
        typeof content === "string"
          ? new Blob([content], { type: mime })
          : new Blob([content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer], {
              type: mime,
            });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = defaultName;
      a.click();
      URL.revokeObjectURL(url);
      return defaultName;
    },

    showItem: async () => {
      // no-op in browser
    },

    basename: async (path) => {
      const parts = path.replace(/\\/g, "/").split("/");
      return parts[parts.length - 1] ?? path;
    },

    onCloseRequested: () => () => {},
    onFindRequested: () => () => {},
    onFindNextRequested: () => () => {},
    confirmClose: () => {},
    watchLibrary: async () => {},
    onLibraryChanged: () => () => {},
    onCommand: () => () => {},
    runEdit: async (action) => {
      if (action === "paste") {
        try {
          const text = await navigator.clipboard.readText();
          if (text) document.execCommand("insertText", false, text);
        } catch {
          // Browser blocked clipboard; shortcuts still paste.
        }
        return;
      }
      document.execCommand(action);
    },
    onInstallRequested: () => () => {},
    confirmInstall: () => {},
    setDirty: () => {},

    getAppInfo: async () => ({
      version: viteAppVersion() ?? newestNotesVersion(RELEASE_NOTES),
      packaged: false,
    }),
    checkForUpdates: async () => ({
      status: "dev" as const,
      version: viteAppVersion() ?? newestNotesVersion(RELEASE_NOTES),
    }),
    installUpdate: async () => ({ ok: false }),
    onUpdateStatus: () => () => {},
  };
}
