export type ReleaseNotesEntry = { version: string; items: string[] };

/**
 * User-facing What’s new history, newest first. The dialog lists every
 * entry whose version is ≤ the running app (`getAppInfo().version`);
 * auto-open uses unseen entries only (`version > lastSeen`).
 *
 * Before every push: add tiny bullets for user-visible UI/export changes to the
 * `next` row on top (prepend it if the last release took it), never delete
 * older rows. `pnpm release` names that row after the version it releases.
 */
export const RELEASE_NOTES: ReleaseNotesEntry[] = [
  {
    // The next release. Add bullets here before pushing user-visible UI/export work.
    version: "next",
    items: [
      "A completely new app: the old one offers to install it, and your settings and recent libraries come along",
      "Deleted prayers go to the Trash, and removing a language can be undone",
      "Import also takes prayer files (Data (JSON)) from elsewhere; they are copied into the library",
      "“Add translation” sits next to the columns, with a list of languages to pick from",
      "Export starts with PDF, then Word; HTML tags and other rarely used choices are under Advanced",
      "Menus open from the keyboard with Shift+F10, and text contrast is higher in light and dark",
      "Shorter, clearer wording throughout, with one name for each thing",
      "Adding a translation asks for its title; two translations of one language are told apart",
      "Problems are said in plain words, and built-in speaker names no longer raise warnings",
      "A new speaker takes any name, in any script",
      "“Save a copy…” in the row and File menus; menu entries that cannot act are dimmed",
      "The print view is now called Pages",
      "Dense PDF pages in Import: every paragraph can be picked",
      "Updating a library to the new file format says plainly what it does",
      "Saving, quitting or switching right after typing in a settings field no longer loses the text",
      "Unsaved changes are kept when their file is deleted or renamed outside the app",
      "A changed file asks which version to keep: “Save my version” or “Use the other version”",
      "New library asks about unsaved changes before it creates the folder",
      "An empty title is listed under the problems to fix",
      "License and source that nobody filled in show as empty fields",
      "A prayer changed outside the app writes neither its text nor its print layout until you choose a version",
      "Updating from Library settings names the prayers it left out, and why",
      "New desktop app: unsaved changes are kept aside and offered again after a crash",
      "A library folder that is not there (a stick taken out, a renamed folder) is said; your work stays until it is back",
      "A library on a USB stick or network drive is no longer disturbed by the system’s own files",
      "Kind rename stops and names files it cannot read",
      "A prayer cannot take the names the app uses for its own files (manifest, styles, templates)",
      "A Kind rename that stopped half-way can be finished",
      "Library memory changed outside the app is no longer written over",
      "In dark mode the field you type in no longer looks like one with an error",
      "Find no longer pulls the view away while you type, only a new search moves it",
      "On the pages, Undo goes to what it changed, and editing a long block keeps your place",
      "Undo from the Edit menu scrolls to what it changed, and switching between text and Pages shows the Find hit",
      "Import with two languages: “Pair in order from here on” puts shifted lines right in one go, and each paragraph shows its partner",
      "The assistant marks the first pair it doubts and checks again after a correction; it never parts pairs itself",
      "What you decide in an import stays: no later answer of the assistant changes it, and Undo takes back only your own steps",
      "A stopped sorting can be continued, and Save says when something is not sorted or checked yet",
      "⌘J goes to the next thing to check, ⇧⌘J confirms it; a scan shows the unclear word in its picture",
      "The assistant finds words in quotes in every language and changes nothing when they are not there",
      "Import takes a PDF from a web address, and a new file or text always wins over one still loading",
      "Versions are now dates, such as 29.12.2026",
      "Stray control characters from pasted or imported text no longer stop Word from opening an export",
      "Larger PDFs have time to download, also those with older non-English file names",
    ],
  },
  {
    version: "0.4.2",
    items: [
      "File names may have spaces, underscores and capitals (“Vater Unser”, “tropar_ton_5”)",
      "The font list shows every installed font, each name in its own font",
      "Maximum column width is a slider, from narrow to no limit",
      "Scans in Church Slavonic read with their own language pack instead of the Russian one",
      "Import cuts a heading set in capitals off the text above and below it",
    ],
  },
  {
    version: "0.4.1",
    items: [
      "Built-in model moves to the CPU, in whole or in part, when the GPU has too little memory",
      "App settings and the import progress show where the model runs: GPU with its name, or CPU, and any GPU it leaves unused",
      "The Intel Mac app now includes the Built-in model's runtime, which it was missing",
      "Maximum column width in App settings: Narrow, Medium or Wide, so lines no longer run to the window's edge",
      "Font and size per Variant in App settings, for the editor's display only: pick from the open Library or enter a Variant ahead of time",
      "Import cuts a hymn title off the text below it and rejoins paragraphs split by a page break",
      "Assistant can split a section: “teile 5 vor „Herr“” or “die erste Zeile ist eine eigene Überschrift”",
      "App settings are sorted into sections, like Library and Prayer settings",
    ],
  },
  {
    version: "0.4.0",
    items: [],
  },
  {
    // Next tag (package is 0.3.7). Add bullets here before pushing user-visible UI/export work.
    version: "0.3.8",
    items: [
      "Import prayers from pasted text, web pages, PDF, Word or scans (drop a file anywhere): sort them into blocks beside the original, in one or two languages, and save them to the library",
      "Built-in model (optional download in App settings) sorts an import for you; unsure guesses are marked for checking, and your corrections are remembered for the next import",
      "Assistant in the sidebar: tell it in plain words what to change (speakers, kinds, titles, typos …); every change shows with Undo",
      "Agent access (App settings, off by default): agents like Claude Code can import and sort prayers live in the app",
      "Long prayers open about three times faster and edit smoothly; Cut, Copy and Paste in the Block right-click menu now work",
    ],
  },
  {
    version: "0.3.7",
    items: [
      "Typing while a save runs is no longer lost",
      "Persian and Arabic text keeps its zero-width joiners when edited",
      "Renaming a prayer id keeps the file in its folder and never overwrites another prayer",
      "Files are saved safely: a crash or full disk cannot leave a half-written file",
      "Speakers on headings and annotations are reported and removed when a kind stops taking them",
    ],
  },
  {
    version: "0.3.6",
    items: [
      "UI fixes and improvements",
    ],
  },
  {
    version: "0.3.5",
    items: [
      "Custom kinds now belong to each Prayer (Prayer settings → Kinds)",
      "Kind templates: pick one for a new Prayer or apply it later (Library settings)",
      "Older libraries ask once to migrate; files stay unchanged until you agree",
      "Speaker allowance is set per kind in the Prayer, not in Kind styles",
      "Library settings show all kind styles and offer to remove unused ones",
      "Hovering a block shows the full speaker name next to Kind, in the first visible language",
    ],
  },
  {
    version: "0.3.4",
    items: [
      "Word table Own column prints the Speaker separator (Priester:)",
      "Empty Word table columns stay visible; Speaker gutter is on by default",
      "Export remembers every setting per Prayer",
      "Kind and Speaker menus match the compact right-click menu",
    ],
  },
  {
    version: "0.3.1",
    items: [
      "Commit Block edits on idle (~400ms), Save, or leave — not only on blur",
      "Save commits the current Block without switching",
      "Deleting an inline note no longer leaves a ghost",
      "Set Kind from the Block right-click menu, like Speaker",
    ],
  },
];

/** This repo ships `x.y.z` only — no prerelease / build suffix. */
function parseXyz(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Negative if `a < b`, 0 if equal, positive if `a > b`. Null if either is not `x.y.z`. */
export function compareSemver(a: string, b: string): number | null {
  const pa = parseXyz(a);
  const pb = parseXyz(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  }
  return 0;
}

/** Newest released row (array is newest-first), or `""` if there is none. */
export function newestNotesVersion(notes: readonly ReleaseNotesEntry[]): string {
  return notes.find((entry) => entry.version !== "next")?.version ?? "";
}

/** Entries with version ≤ `runningVersion` and at least one item, newest first. */
export function notesForRunning(
  notes: readonly ReleaseNotesEntry[],
  runningVersion: string,
): ReleaseNotesEntry[] {
  return notes
    .filter((entry) => {
      if (entry.items.length === 0) return false;
      const cmp = compareSemver(entry.version, runningVersion);
      return cmp !== null && cmp <= 0;
    })
    .slice()
    .sort((a, b) => {
      const cmp = compareSemver(b.version, a.version);
      return cmp ?? 0;
    });
}

/**
 * Slice of {@link notesForRunning} newer than `lastSeen`.
 * `lastSeen` null / empty / unparseable → the full running history.
 */
export function unseenNotes(
  notes: readonly ReleaseNotesEntry[],
  lastSeen: string | null,
  runningVersion: string,
): ReleaseNotesEntry[] {
  const visible = notesForRunning(notes, runningVersion);
  if (lastSeen == null || lastSeen.length === 0 || parseXyz(lastSeen) == null) {
    return visible;
  }
  return visible.filter((entry) => {
    const cmp = compareSemver(entry.version, lastSeen);
    return cmp !== null && cmp > 0;
  });
}

/** Auto-open when the running build knows at least one unseen, non-empty entry. */
export function shouldShowWhatsNew(args: {
  lastSeen: string | null;
  runningVersion: string;
  notes: readonly ReleaseNotesEntry[];
}): boolean {
  const { lastSeen, runningVersion, notes } = args;
  return (
    runningVersion.length > 0 &&
    unseenNotes(notes, lastSeen, runningVersion).length > 0
  );
}
