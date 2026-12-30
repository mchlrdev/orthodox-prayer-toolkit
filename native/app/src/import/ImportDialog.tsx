/**
 * "Import prayer" (ImportTextModal.tsx): paste text (formatting from a web page
 * is kept), paste a web address, or drop or choose a file; say where it is from
 * and in which language. With a draft open, the same dialog adds a translation.
 * A Prayer file (.json) is copied into the Library as it is.
 */
import { Clipboard, cleanup, computed, effect, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { Places } from "toolkit-import";
import { basename } from "path";
import { readFile, stat, writeFile } from "fs/promises";
import type { Source } from "@orthodox-prayer-toolkit/core";
import { PdfWithoutTextError } from "@orthodox-prayer-toolkit/import/importDraft/pdfLayout";
import { inputUrl, readImportInput } from "@orthodox-prayer-toolkit/import/importDraft/readInput";
import { ocrPackFor } from "@orthodox-prayer-toolkit/import/importDraft/useOcrLanguages";
import { ScanCancelled } from "@orthodox-prayer-toolkit/import/importDraft/scanSource";
import { getImportApi, type OcrLanguageStatus } from "@orthodox-prayer-toolkit/import/host";
import type { StartImportInput } from "@orthodox-prayer-toolkit/import/importDraft/useImportDraft";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import {
  painted,
  pagePicture,
  picturesFolder,
  readDocxFile,
  readHtmlText,
  readPdfFile,
  readTextFile,
  removePictures,
  scanImageFile,
  scanPdfFile,
} from "../platform/readers";
import { pick, session } from "../app/store";
import { Button, IconButton } from "../ui/Button";
import { TextField } from "../ui/Field";
import { Pressable } from "../ui/Pressable";
import { LanguagePicker } from "../features/forms/LanguagePicker";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { toast } from "../ui/Feedback";
import { PRESS } from "../ui/motion";
import { ScanPanel, type ScanStep } from "./ScanPanel";
import { sniff } from "./sniff";
import { addLanguageOpen, droppedFile, imports, importOpen, keepPictures, pickImport, attachSource, scanRunning, type SourceFile } from "./store";
import { addLanguageTarget, libraryVariants, type AddLanguageTarget } from "./ui";

/** A file's text shown in the dialog; the whole of it is imported. */
const PREVIEW = 20_000;

const HTML_FILE = /\.(html?|xhtml)$/i;
const PDF_FILE = /\.pdf$/i;
const DOCX_FILE = /\.docx$/i;
const IMAGE_FILE = /\.(png|jpe?g|webp|bmp|gif)$/i;
const PRAYER_FILE = /\.json$/i;
const FILE_TYPES = ["pdf", "docx", "html", "htm", "xhtml", "txt", "md", "png", "jpg", "jpeg", "webp", "bmp", "gif"];

/** A file dropped onto the window or the field: its path. */
export const droppedPath = (uri: string): string => decodeURIComponent(new URL(uri).pathname);

const preview = (text: string): string => (text.length > PREVIEW ? `${text.slice(0, PREVIEW)}\n…` : text);

const pageCount = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/** Error text for people: what went wrong and what to do instead. */
function friendlyError(err: unknown, url: URL | null): string {
  const message = err instanceof Error ? err.message : String(err);
  if (url) return addressError(message, url.hostname);
  if (/no text/i.test(message)) return "No text found in this file.";
  // The system's own words name a path and an error number.
  if (/os error/i.test(message)) return "This file cannot be opened.";
  return message;
}

/** Why an address gave nothing to import, and what to do about it (sourceFetch.ts). */
function addressError(message: string, host: string): string {
  if (/no text/i.test(message)) return "This page has no text to import. Copy the text from the page and paste it here.";
  const status = /answered (\d+)/.exec(message)?.[1];
  if (status) return status === "404" ? `${host} has no page at this address.` : `${host} answered with error ${status}.`;
  if (/not a web page/i.test(message)) return "This address is a file, not a web page. Download it and choose the file.";
  if (/too large/i.test(message)) return "This is too large to load from an address. Download it and choose the file.";
  if (/too long/i.test(message)) return `${host} took too long to answer. Try again.`;
  if (/redirect/i.test(message)) return `${message}.`;
  return `${host} could not be reached. Check the address and the connection.`;
}

/** The name a file fetched from an address is shown and saved under. */
function pdfName(address: URL): string {
  let last = "";
  try {
    last = decodeURIComponent(address.pathname.split("/").pop() ?? "").replace(/[/\\:]/g, "");
  } catch {
    // Not UTF-8 (older sites write windows-1251): the host names it.
  }
  return /\.pdf$/i.test(last) ? last : `${last || address.hostname}.pdf`;
}

/** A dropped image or PDF without a text layer, waiting for text recognition. */
type ScanInput = { kind: "image" | "pdf"; path: string; info: string | null; thumb: string | null; folder: string };

type ScanPhase = { phase: "download"; code: string } | { phase: "recognize"; progress: number };

/** A file already read: its text shows in the field. */
type ReadFile = { source: Source; text: string; path: string };

/** Whether an edit left hardly anything of the text that was there. */
function replaced(old: string, now: string): boolean {
  const short = Math.min(old.length, now.length);
  let head = 0;
  while (head < short && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < short - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return head + tail <= 2 || (head + tail) * 2 < short;
}

export function ImportDialog() {
  const availableVariants = libraryVariants();
  const open = () => importOpen() || addLanguageOpen();
  const draft = pickImport((s) => s.draft.draft);
  const addTo = computed<AddLanguageTarget | null>(() => {
    const d = draft();
    return addLanguageOpen() && d ? addLanguageTarget(d, imports().draft.newSourceId()) : null;
  });
  const defaultVariant = pick((s) => s.library?.manifest?.defaultVariant ?? null);

  type FileInfo = { name?: string; downloaded?: string; filled?: string };
  type Ready = FileInfo & (
    | { kind: "text"; text: string; html?: string }
    | { kind: "file"; read: ReadFile }
    | { kind: "scan"; scan: ScanInput }
    | { kind: "prayer"; name: string; content: string }
  );
  type Input = Ready | { kind: "reading"; path: string; previous: Ready; file: FileInfo };
  const blank = (): Ready => ({ kind: "text", text: "" });
  const input = signal<Input>(blank());
  const shown = () => {
    const value = input();
    return value.kind === "reading" ? value.previous : value;
  };
  const text = () => {
    const value = shown();
    return value.kind === "text" ? value.text : value.kind === "file" ? value.read.text : "";
  };
  const fileName = () => shown().name ?? null;
  const scan = () => { const v = shown(); return v.kind === "scan" ? v.scan : null; };
  const prayerFile = () => { const v = shown(); return v.kind === "prayer" ? v : null; };
  const origin = signal("");
  /** The language of the text; null while "Other language…" has no code. */
  const chosen = signal<ActiveVariant | null>(null);
  /** What the field starts with, per opening. */
  const initial = signal<ActiveVariant | null>(null);
  const busy = signal(false);
  const error = signal<string | null>(null);
  const dragOver = signal(false);
  /** Languages picked for the scan; null: the chosen Variant's language. */
  const picks = signal<string[] | null>(null);
  const phase = signal<ScanPhase | null>(null);
  /** Add language: a column of the draft's Source, or another text. */
  const from = signal<number | "text">("text");
  const languages = signal<OcrLanguageStatus[]>([]);
  /**
   * The ticket of the input. Every change the user makes to it (typing, a
   * paste, a file or address, removing it, the language, closing) stops what
   * runs on it and gives a new one; what comes after an await is taken only
   * with the ticket it began with.
   */
  let ticket = new AbortController();
  const changed = (): AbortSignal => {
    ticket.abort();
    ticket = new AbortController();
    const now = untracked(phase);
    if (now?.phase === "download") void getImportApi().cancelOcrDownload(now.code);
    phase.set(null);
    busy.set(false);
    return ticket.signal;
  };
  const folders = (value: Input): string[] => {
    if (value.kind === "reading") return [...folders(value.previous), ...(value.file.downloaded ? [value.file.downloaded] : [])];
    return [...(value.downloaded ? [value.downloaded] : []), ...(value.kind === "scan" ? [value.scan.folder] : [])];
  };
  const setInput = (next: Input, transfer = false) => {
    const signal = changed();
    const keep = folders(next);
    for (const folder of folders(untracked(input))) {
      if (!keep.includes(folder)) (transfer ? keepPictures : removePictures)(folder);
    }
    const before = untracked(shown).filled;
    const after = next.kind === "reading" ? next.previous.filled : next.filled;
    if (before && before !== after && untracked(origin) === before) origin.set("");
    if (after && !untracked(origin).trim()) origin.set(after);
    input.set(next);
    error.set(null);
    return signal;
  };
  const languageChanged = () => {
    const value = untracked(input);
    if (value.kind === "reading") void dropFile(value.path, value.file);
    else changed();
  };
  const reset = () => {
    setInput(blank());
    origin.set("");
    picks.set(null);
    phase.set(null);
    const target = addTo();
    from.set(target?.columns[0]?.column ?? "text");
    const free = availableVariants().filter((v) => !target?.taken.some((t) => t.lang === v.lang && t.variant === v.variant));
    const fallback = target ? (free[0] ?? null) : (defaultVariant() ?? free[0] ?? null);
    initial.set(fallback);
    chosen.set(fallback);
    const file = droppedFile();
    if (file && !target) void dropFile(file);
    droppedFile.set(null);
  };

  let wasOpen = false;
  effect(() => {
    const now = open();
    untracked(() => {
      if (now && !wasOpen) reset();
      if (!now && wasOpen) setInput(blank());
      wasOpen = now;
    });
  });
  effect(() => {
    const running = phase()?.phase === "recognize";
    queueMicrotask(() => scanRunning.set(running));
  });
  cleanup(() => {
    setInput(blank());
    scanRunning.set(false);
  });

  // The language packs, while a scan waits.
  effect(() => {
    if (!scan()) return;
    const api = getImportApi();
    void api.getOcrLanguages().then((list) => languages.set(list));
    cleanup(api.onOcrLanguages((list) => languages.set(list)));
  });

  const column = () => {
    const target = addTo();
    const at = from();
    return target && at !== "text" ? target.columns.find((c) => c.column === at) : undefined;
  };
  const scanLanguages = computed(() => {
    const own = picks();
    if (own) return own;
    const variant = chosen();
    const pack = variant ? ocrPackFor(variant.lang) : null;
    return pack ? [pack] : [];
  });
  /**
   * The scan that would be recognised. With a column chosen, whatever was
   * picked under "Other text or file" is hidden and takes no part.
   */
  const recognizing = () => (column() ? null : scan());
  const ready = () => {
    if (busy()) return false;
    if (column()) return chosen() !== null;
    if (prayerFile() !== null) return true;
    return (recognizing() ? scanLanguages().length > 0 : text().trim().length > 0) && chosen() !== null;
  };

  const keptHtml = () => { const v = shown(); return v.kind === "text" ? v.html ?? null : null; };
  const keptRead = () => { const v = shown(); return v.kind === "file" ? v.read : null; };
  const url = () => (keptHtml() === null && keptRead() === null ? inputUrl(text()) : null);
  /** A file was read: its text is shown, not edited (formatting and pages stay). */
  const fileRead = () => keptRead() !== null || (keptHtml() !== null && fileName() !== null);

  const close = () => {
    importOpen.set(false);
    addLanguageOpen.set(false);
  };

  /** Hands the Source to the draft and starts the first draft. */
  const create = async (input: StartImportInput, file: SourceFile | null) => {
    const target = addTo();
    // Building the draft holds this thread (0.8 s for a 221-page book): the spinner first.
    const { signal } = ticket;
    busy.set(true);
    await painted();
    if (signal.aborted) return;
    flushPendingEdits();
    if (!attachSource(input, !!target, file)) {
      busy.set(false);
      return cannotAdd();
    }
    setInput(blank(), !!file);
    close();
  };
  const cannotAdd = () => {
    toast({ color: "accent", title: "Cannot add language", message: "The language is already in the draft." });
  };

  const runScan = async (scanned: ScanInput, variant: ActiveVariant) => {
    busy.set(true);
    error.set(null);
    const signalled = ticket.signal;
    const api = getImportApi();
    const codes = [...scanLanguages()];
    try {
      for (const code of codes) {
        const before = (await api.getOcrLanguages()).find((l) => l.code === code);
        if (signalled.aborted) return;
        if (before?.state === "installed") continue;
        phase.set({ phase: "download", code });
        await api.downloadOcrLanguage(code);
        if (signalled.aborted) return;
        const after = (await api.getOcrLanguages()).find((l) => l.code === code);
        if (signalled.aborted) return;
        if (after?.state !== "installed") {
          throw new Error(after?.message ?? `The ${after?.name ?? code} language pack could not be downloaded.`);
        }
      }
      phase.set({ phase: "recognize", progress: 0 });
      const target = addTo();
      const options = {
        ...(target ? { id: target.sourceId } : {}),
        name: fileName() ?? "Scan",
        languages: codes,
        signal: signalled,
        onProgress: (progress: number) => {
          if (!signalled.aborted) phase.set({ phase: "recognize", progress });
        },
      };
      let source: Source;
      let file: SourceFile;
      if (scanned.kind === "image") {
        const read = await scanImageFile(scanned.path, scanned.folder, options);
        source = read.source;
        file = { path: read.image, size: { width: read.width, height: read.height } };
      } else {
        source = await scanPdfFile(scanned.path, scanned.folder, options);
        file = { path: scanned.path };
      }
      if (signalled.aborted) return;
      await create({ source, origin: origin().trim() || (fileName() ?? ""), variant }, file);
    } catch (err) {
      if (!(err instanceof ScanCancelled) && !signalled.aborted) error.set(err instanceof Error ? err.message : String(err));
    } finally {
      if (!signalled.aborted) {
        phase.set(null);
        busy.set(false);
      }
    }
  };

  const addPrayerFile = async (file: { name: string; content: string }) => {
    const { signal } = ticket;
    busy.set(true);
    error.set(null);
    await painted();
    if (signal.aborted) return;
    const problem = await session().importPrayerContent(file.name, file.content);
    // The copy is made; what stands in the dialog by now stays.
    if (signal.aborted) return;
    busy.set(false);
    if (problem) error.set(problem);
    else close();
  };

  const submit = async (): Promise<void> => {
    if (!ready()) return;
    const file = column() ? null : prayerFile();
    if (file) return addPrayerFile(file);
    const variant = chosen();
    if (!variant) return;
    const scanned = recognizing();
    if (scanned) return runScan(scanned, variant);
    const target = addTo();
    const col = column();
    if (col) {
      const ok = attachSource({ column: col.column, origin: origin().trim(), variant }, true, null);
      if (!ok) return cannotAdd();
      close();
      return;
    }
    const id = target ? { id: target.sourceId } : {};
    const kept = keptRead();
    if (kept) {
      const isPdf = kept.source.format === "pdf";
      const source = { ...kept.source, ...id };
      return create(
        { source, origin: origin().trim() || (fileName() ?? ""), variant },
        // The page view draws PDF pages; a Word file is not needed again.
        isPdf ? { path: kept.path } : null,
      );
    }
    busy.set(true);
    error.set(null);
    const address = url();
    const { signal } = ticket;
    try {
      await painted();
      const page = address ? await getImportApi().fetchSource(address.href) : null;
      if (signal.aborted) return;
      if (page?.pdf) return await readAddressPdf(new URL(page.url), page.pdf, signal);
      const { source, originHint } = await readImportInput(
        { text: text(), html: keptHtml(), fileName: fileName() },
        { readHtml: (html, options) => readHtmlText(html, options, signal), fetchSource: async () => page! },
        id,
      );
      if (signal.aborted) return;
      if (source.segments.length === 0) throw new Error("No text found");
      await create({ source, origin: origin().trim() || originHint || "", variant }, null);
    } catch (err) {
      if (!signal.aborted) error.set(friendlyError(err, address));
    } finally {
      if (!signal.aborted) busy.set(false);
    }
  };

  /** A PDF at an address is read as the file it is, and imported when it has its text. */
  const readAddressPdf = async (address: URL, bytes: Uint8Array, signal: AbortSignal) => {
    const folder = picturesFolder();
    const path = `${folder}/${pdfName(address)}`;
    try {
      await writeFile(path, bytes);
    } catch (e) {
      removePictures(folder);
      throw e;
    }
    if (signal.aborted) return removePictures(folder);
    const done = dropFile(path, { downloaded: folder, ...(!origin().trim() ? { filled: address.href } : {}) });
    await done;
    if (keptRead()?.path === path) await submit();
  };

  /** Back to the empty field (the file is dropped). */
  const clearFile = () => { setInput(blank()); };

  async function dropFile(path: string, file: FileInfo = {}): Promise<void> {
    const name = basename(path);
    const previous = untracked(shown);
    const signal = setInput({ kind: "reading", previous, path, file });
    busy.set(true);
    const take = (value: Ready) => setInput({ ...value, ...file, name });
    try {
      await painted();
      if (PRAYER_FILE.test(name) && !addTo()) {
        const content = await readTextFile(path);
        if (signal.aborted) return;
        take({ kind: "prayer", name, content });
        return;
      }
      // A wrong ending does not decide: a PDF named .txt is a PDF.
      const known = IMAGE_FILE.test(name) || PDF_FILE.test(name) || DOCX_FILE.test(name);
      const is = known ? null : sniff(await readFile(path));
      if (signal.aborted) return;
      if (is === "binary") throw new Error("This file cannot be read as text.");
      if (IMAGE_FILE.test(name) || is === "image") {
        await stat(path);
        if (signal.aborted) return;
        take({ kind: "scan", scan: { kind: "image", path, info: null, thumb: path, folder: picturesFolder() } });
        return;
      }
      const pdf = PDF_FILE.test(name) || is === "pdf";
      if (pdf || DOCX_FILE.test(name) || is === "docx") {
        const target = addTo();
        const options = { ...(target ? { id: target.sourceId } : {}), name };
        try {
          const source = pdf ? await readPdfFile(path, options, signal) : await readDocxFile(path, options, signal);
          if (signal.aborted) return;
          if (source.segments.length === 0) throw new Error("No text found in this file.");
          const shown = preview(
            source.segments
              .filter((s) => !s.furniture)
              .map((s) => s.text)
              .join("\n\n"),
          );
          take({ kind: "file", read: { source, text: shown, path } });
        } catch (err) {
          if (signal.aborted) return;
          if (!(err instanceof PdfWithoutTextError)) throw err;
          const folder = picturesFolder();
          const first = await pagePicture(path, 1, 264, folder).catch(() => {
            removePictures(folder);
            // No text, and no first page to show: the file is damaged.
            throw new Error("This PDF cannot be read (damaged or password protected)");
          });
          if (signal.aborted) return removePictures(folder);
          take({ kind: "scan", scan: { kind: "pdf", path, info: pageCount(first.pages), thumb: first.image, folder } });
        }
        return;
      }
      const content = await readTextFile(path);
      if (signal.aborted) return;
      if (!content.trim()) throw new Error("No text found");
      if (HTML_FILE.test(name)) {
        const source = await readHtmlText(content, { name }, signal);
        if (signal.aborted) return;
        if (source.segments.length === 0) throw new Error("No text found");
        const shown = preview(source.segments.map((s) => s.text).join("\n\n"));
        take({ kind: "text", text: shown, html: content });
      } else {
        take({ kind: "text", text: content });
      }
    } catch (err) {
      if (signal.aborted) return;
      setInput(previous);
      const problem = friendlyError(err, null);
      // Beside what stays in the dialog, the problem says which file it is of.
      error.set(fileName() || text().trim() ? `“${name}”: ${problem}` : problem);
    }
  }

  const chooseFile = async () => {
    const extensions = addTo() ? FILE_TYPES : [...FILE_TYPES, "json"];
    const { signal } = ticket;
    const path = await FileDialog.openFile({ title: "Choose a file", filters: [{ name: "Text, documents and pictures", extensions }] });
    // Closed meanwhile: no file for it any more.
    if (path && !signal.aborted) await dropFile(path);
  };

  /** A paste into the empty field may carry formatting beside its text. */
  const edit = (value: string) => {
    const old = untracked(text);
    if (value === old) return;
    const empty = old.trim() === "";
    const name = replaced(old, value) ? undefined : fileName();
    const signal = setInput({ kind: "text", text: value, ...(name ? { name } : {}) });
    if (!empty || value.trim() === "") return;
    void Clipboard.readText().then((plain) => {
      if (signal.aborted) return;
      if (plain.replace(/\r\n?/g, "\n") !== value.replace(/\r\n?/g, "\n")) return;
      const formatted = Places.clipboardHtml(plain);
      if (formatted && untracked(text) === value) {
        setInput({ kind: "text", text: value, html: formatted });
      }
    });
  };

  const scanStep = (): ScanStep | null => {
    const now = phase();
    if (now?.phase === "download") {
      const pack = languages().find((l) => l.code === now.code);
      return {
        label: `Downloading the ${pack?.name.replace(/\s*\(.*\)$/, "") ?? now.code} language pack…`,
        progress: pack && pack.size > 0 ? pack.received / pack.size : 0,
      };
    }
    return now?.phase === "recognize" ? { label: "Recognizing text…", progress: now.progress } : null;
  };

  const fileInfo = () => {
    const kept = keptRead();
    if (!kept) return null;
    // The file's pages, also those without words.
    if (kept.source.format === "pdf") return pageCount(Math.max(...kept.source.segments.map((s) => s.area?.page ?? 1), ...(kept.source.unread ?? [])));
    const n = kept.source.segments.length;
    return `${n} ${n === 1 ? "paragraph" : "paragraphs"}`;
  };

  const rows = (min: number) => Math.min(16, Math.max(min, text().split("\n").length + Math.floor(text().length / 70)));

  const FileChip = (props: { info: string | null }) => (
    <View class="flex-row items-center gap-1.5 self-start rounded-md bg-hover py-1 pl-2 pr-1">
      <Icon name="file-text" size={14} />
      <Text class="text-xs font-medium text-foreground">{fileName() ?? ""}</Text>
      <If when={props.info}>
        <Text class="text-xs text-muted-foreground">{props.info!}</Text>
      </If>
      <IconButton icon="x" iconSize={12} size={24} label="Remove file" onPress={clearFile} />
    </View>
  );

  const Field = () => (
    <View
      testID="import-drop"
      class={`rounded-lg ${dragOver() ? "bg-brand-faint border border-brand-strong" : ""}`}
      onFileDragEnter={() => dragOver.set(true)}
      onFileDragLeave={() => dragOver.set(false)}
      onFileDrop={({ uris }) => {
        dragOver.set(false);
        const uri = uris[0];
        if (uri) void dropFile(droppedPath(uri));
      }}
    >
      <If
        when={prayerFile()}
        else={
      <If
        when={scan()}
        else={
          <View class="gap-2">
            <If when={fileRead()}>
              <FileChip info={fileInfo()} />
            </If>
            <View
              class={`rounded-lg border border-input bg-field px-3 py-2 ${fileRead() ? "cursor-default" : "cursor-text"}`}
              style={{ height: rows(fileRead() ? 6 : 8) * 20 + 16 }}
            >
              <Input
                testID="import-text"
                multiline
                submitBehavior="newline"
                autoFocus
                autoCorrect={false}
                accessibilityLabel="Text"
                placeholder="Paste text or a web address, or drop a file"
                readonly={fileRead()}
                value={text()}
                onChange={({ value }) => edit(value)}
                class={`h-full w-full text-sm ${fileRead() ? "text-muted-foreground" : "text-foreground"} placeholder:text-muted-foreground`}
              />
            </View>
          </View>
        }
      >
        <ScanPanel
          name={fileName() ?? "Scan"}
          info={scan()!.info}
          thumb={scan()!.thumb}
          languages={languages()}
          picked={scanLanguages()}
          busy={busy()}
          step={scanStep()}
          onRemove={busy() ? undefined : clearFile}
          onToggle={(code) => {
            const now = scanLanguages();
            picks.set(now.includes(code) ? now.filter((c) => c !== code) : [...now, code]);
            languageChanged();
          }}
        />
      </If>
        }
      >
        <FileChip info={null} />
      </If>
    </View>
  );

  const Columns = () => (
    <View accessibilityLabel="Where from" class="flex-row gap-0.5 rounded-lg bg-hover p-0.5">
      <Each of={[...(addTo()?.columns.map((c) => c.column as number | "text") ?? []), "text" as const]} key={(v) => String(v)}>
        {(value) => {
          const col = () => addTo()?.columns.find((c) => c.column === value());
          return (
            <Pressable
              accessibilityLabel={col() ? `Column ${col()!.column + 1} of ${col()!.sourceName}` : "Other text or file"}
              accessibilityState={{ selected: from() === value() }}
              onPress={() => {
                if (value() === from()) return;
                from.set(value());
                languageChanged();
              }}
              class={`min-w-0 flex-1 items-start gap-px rounded-md px-2.5 py-1.5 ${from() === value() ? "bg-popover shadow-sm" : "hover:bg-hover"}`}
              style={PRESS}
            >
              <Text class="line-clamp-1 text-[13px] font-medium text-foreground">
                {col() ? `Column ${col()!.column + 1} of ${col()!.sourceName}` : "Other text or file"}
              </Text>
              <If when={col()}>
                <Text class="text-[11px] text-muted-foreground">
                  {`${col()!.count} ${col()!.count === 1 ? "paragraph" : "paragraphs"}`}
                </Text>
              </If>
            </Pressable>
          );
        }}
      </Each>
    </View>
  );

  const summary = () => {
    const target = addTo();
    if (!target) return null;
    return column()
      ? `Paired row by row with ${target.firstColumnCount} ${target.firstName} paragraphs`
      : `Paired in order with ${target.blockCount} ${target.firstName} paragraphs`;
  };

  return (
    <Modal
      open={open()}
      title={addTo() ? "Add translation" : "Import"}
      keys={{ "mod+enter": () => void submit() }}
      size="lg"
      footerGap="xs"
      onClose={() => close()}
      footer={
        <>
          <If when={summary()}>
            <Text class="min-w-0 flex-1 self-center text-xs text-muted-foreground">{summary()!}</Text>
          </If>
          <Button
            onPress={() => {
              if (recognizing() && busy()) changed();
              else close();
            }}
          >
            Cancel
          </Button>
          <Button variant="filled" testID="import-submit" disabled={!ready()} loading={busy() && !recognizing()} onPress={() => void submit()}>
            {recognizing() ? "Recognize text" : addTo() ? "Add translation" : "Import"}
          </Button>
        </>
      }
    >
      <View class="gap-4">
        <If when={addTo() && addTo()!.columns.length > 0}>
          <Columns />
        </If>
        <If
          when={column()}
          else={
            <View class="gap-2">
              <Field />
              <If
                when={url() && !scan() && !error()}
                else={
                  <View class="flex-row items-center gap-2">
                    <If when={!scan() && !fileRead() && !prayerFile() && !text().trim()}>
                      <Button size="compact" testID="choose-file" onPress={() => void chooseFile()}>
                        Choose file…
                      </Button>
                    </If>
                    <If when={error()}>
                      <Text role="alert" class="min-w-0 flex-1 text-xs text-brand">{error()!}</Text>
                    </If>
                  </View>
                }
              >
                <View class="flex-row items-center gap-1">
                  <Icon name="link" size={12} />
                  <Text class="text-xs text-muted-foreground">{url()?.hostname ?? ""}</Text>
                </View>
              </If>
            </View>
          }
        >
          <View class="max-h-56 overflow-hidden rounded-lg border border-input bg-hover px-3 py-2">
            <Text testID="column-preview" class="line-clamp-10 text-sm text-muted-foreground">{column()?.text ?? ""}</Text>
          </View>
        </If>
        <If when={!prayerFile()}>
          <View class="flex-row items-start gap-4">
            <TextField
              class="flex-1"
              label="Source"
              placeholder="Book or website"
              testID="import-origin"
              value={origin()}
              onChange={(v) => origin.set(v)}
            />
            <If when={open()}>
              <LanguagePicker
                class="flex-1"
                label={recognizing() ? "Prayer language" : "Language"}
                testID="import-language"
                library={availableVariants()}
                taken={addTo()?.taken}
                value={initial()}
                onChange={(value) => {
                  const now = untracked(chosen);
                  chosen.set(value);
                  if (now?.lang !== value?.lang || now?.variant !== value?.variant) languageChanged();
                }}
              />
            </If>
          </View>
        </If>
      </View>
    </Modal>
  );
}
