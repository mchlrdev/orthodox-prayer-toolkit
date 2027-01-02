/** A release's notes, grouped. Releases before the native app have one flat `items` list. */
export type ReleaseNotesEntry = {
  version: string;
  new?: string[];
  better?: string[];
  fixed?: string[];
  items?: string[];
};

export type NoteGroup = { heading: "New" | "Better" | "Fixed" | null; items: string[] };

/** What a release shows: its groups in this order, the empty ones left out. */
export function noteGroups(entry: ReleaseNotesEntry): NoteGroup[] {
  const groups: NoteGroup[] = [
    { heading: null, items: entry.items ?? [] },
    { heading: "New", items: entry.new ?? [] },
    { heading: "Better", items: entry.better ?? [] },
    { heading: "Fixed", items: entry.fixed ?? [] },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** A release's notes as the update manifest carries them; `""` if it has none. */
export function notesMarkdown(entry: ReleaseNotesEntry): string {
  return noteGroups(entry)
    .map(({ heading, items }) => `${heading ? `${heading}\n` : ""}${items.map((item) => `- ${item}\n`).join("")}`)
    .join("\n");
}

/**
 * User-facing What’s new history, newest first. The dialog lists every
 * entry whose version is ≤ the running app (`getAppInfo().version`);
 * auto-open uses unseen entries only (`version > lastSeen`).
 *
 * Before every push: add a short line for each user-visible UI/export change to
 * `new`, `better` or `fixed` of the `next` row on top (prepend it if the last
 * release took it), never delete older rows. `pnpm release` names that row
 * after the version it releases.
 */
export const RELEASE_NOTES: ReleaseNotesEntry[] = [
  {
    // The next release. Add lines here before pushing user-visible UI/export work (docs/RELEASE.md).
    version: "2027.102.1",
    fixed: ["Export settings stay with a renamed prayer and go with a deleted one"],
  },
  {
    version: "2026.1231.1",
    new: [
      "A completely new app; your recent Libraries come along",
      "Pages shows a prayer as it prints, with its own layout",
      "Unsaved changes come back after a crash",
      "Import also takes prayer files and PDF web addresses",
      "“Save a copy…” for any prayer",
    ],
    better: [
      "Export starts with PDF; rare choices are under Advanced",
      "Deleted prayers go to the Trash",
      "Removing a language can be undone",
      "Two-language imports realign shifted lines in one go",
      "The Assistant and its model are off until turned on in App settings",
    ],
    fixed: [
      "Changes made outside the app are not overwritten",
      "Text typed just before saving or quitting is not lost",
      "Find no longer moves the view while you type",
      "Pasted control characters no longer break Word exports",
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

/** Entries with version ≤ `runningVersion` and at least one note, newest first. */
export function notesForRunning(
  notes: readonly ReleaseNotesEntry[],
  runningVersion: string,
): ReleaseNotesEntry[] {
  return notes
    .filter((entry) => {
      if (noteGroups(entry).length === 0) return false;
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

/**
 * The versions the dialog shows opened: the unseen ones. Who has seen none
 * (or saw them all) gets the newest only, not the whole history.
 */
export function openVersions(
  notes: readonly ReleaseNotesEntry[],
  lastSeen: string | null,
  runningVersion: string,
): string[] {
  const all = notesForRunning(notes, runningVersion);
  const unseen = lastSeen && parseXyz(lastSeen) ? unseenNotes(notes, lastSeen, runningVersion) : [];
  return (unseen.length > 0 ? unseen : all.slice(0, 1)).map((entry) => entry.version);
}
