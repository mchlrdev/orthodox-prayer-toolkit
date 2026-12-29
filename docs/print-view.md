# Print view

The print view (**Pages** in the header and the View menu) shows a Prayer as it will be printed, page by page, and keeps it editable. It sets one Prayer with that Prayer's own print layout; there is no book document yet (see Known limits).

This page describes the **native app**. The Electron app's print view reads the same layout files and is described [at the end](#electrons-print-view-legacy).

Open it with the book icon in the editor header. The icon switches back to the editor. While it is on, the right sidebar shows the **print settings** and the Library sidebar folds (it can be opened).

## Using it

**Pages** stand as spreads, the first alone on the right; − and + zoom (100 % fits a spread into the view). What is on screen is what the PDF gets: both are drawn from one layout. The editor view's dot for marked Kinds is not on the pages. Neither is a mark behind Blocks: the native app's pages show no grey plate under the pointer or behind the picked Block (its Kind shows in the pane), only the outlines of inserts and cover sides.

**Undo and Redo** on the pages (native app) take text and layout changes in the order they were made. Leaving the pages keeps the layout as it is and drops its steps: Undo in the text view does not change margins. When another program changes the layout file, older layouts leave the Undo list; on the pages the change itself is one step. Undo that takes back a change from outside says so.

**Typing** works on the pages as in the editor view: a click puts the caret, arrows cross Blocks and pages, dragging selects and scrolls past the view's edge, Enter and Backspace split and join at Block ends, clipboard, undo, input methods, dead keys and spelling marks. There is no bar above a Block. Right-click has the text's menu (Cut, Copy, Paste, Kind, Speaker, add, move, delete) and the page rules of the Block's Kind (start on a new page, keep with next, keep together). A click on a printed speaker label, or Mod+Shift+P, opens the speaker choice; a selection offers to mark it as an inline note, and the pointer over a note to remove it. Find marks its hits and brings the one it is on into view; it searches and replaces only in the printed languages. Switching between text and pages keeps the place and the caret. While typing, hyphenation next to the edit is left out until the text is committed (after a pause of 0.4 s).

**Toolbar:** *Insert* adds a page break, a blank page or a picture (PNG, JPEG, GIF, WebP, SVG or PDF) after the Block with the caret, or after the picked insert. A picture file (not a PDF) dragged onto the pages goes in after the Block above the drop point; while it is dragged the pages are tinted and say so, since the platform gives no position until the drop. Other files are ignored. A click picks an insert; then Delete removes it, Option+↑ / ↓ moves it past the next insert or Block, Escape lets go. The status shows the page count and, when there are any, the **problems** to fix before printing in one list: pages that could not be set (see below), a layout file that cannot be read or saved, soft or unreadable pictures, inserts that lost their Block, a cover title hard to read on its background, a spine too narrow for its title, missing fonts, text no print font covers (up to three of the characters are named; a click opens the languages' fonts). A click on one picks what it is about. Pages are not set when the page size and margins leave a column narrower than 12 mm or the text less than 20 mm high, or when the book would pass 4000 pages: one empty page shows, Export PDF is off, and a click on the problem opens the margins. *Export PDF* saves the edition shown (with more than one edition its name is in the file name); with a separate cover sheet it offers *Book…* and *Cover…*.

**Cover sheet:** with a separate sheet, the sheet (back · spine · front, with crop and fold marks) stands above the book's pages; a click on a side picks it. With *First & last page*, a click on the first or last page picks the front or back. The spine follows the book's page count.

**Print settings pane** (no dialogs). The Content outline is a button above it. Two tabs:

- **Selection** shows what was last clicked on the pages: the Kind of the Block with the caret (fonts per language of the columns, then its settings), a picked insert (where it stands, named by the first words of the Block it follows; Earlier / Later; its settings; the image with its resolution; Remove), or a side of the cover (front: title, image; back: text, image; spine: width and title). Choosing a cover or inserting something scrolls it into view. Nothing picked: the tab is off and the pane shows Book. A click switches to Selection; the caret moving while typing does not.
- **Book** is the edition shown: its name heads the tab (a list once there are several; the ⋯ menu makes a new edition, duplicates, renames, deletes, takes the look of another Prayer's layout — a copy, not a link — and resets the look). Below, in sections that fold: Page (format, bleed, crop marks), Margins, Columns (two columns only), Pages (page header, page number, title page, contents, page count), Text (body size, line height, Block spacing, hyphenation, and *Prayer title*, *Speaker*, *Note*, which open in Selection), Languages (font and size per language), Colours, Cover (None / Separate sheet / First & last page, background, margin, crop marks; links to its sides).

A value the layout does not set shows what it inherits, quieter; a set value is in full ink, and ↺ beside its label inherits again. The trim line on the pages shows while a Page or Margins field has the focus.

Layout changes are saved with the Prayer: **Save** writes the Prayer and its layout file, the Prayer shows *Unsaved* until then, and leaving (another Library, reload, closing the window, an update) asks about unsaved layouts as about unsaved Prayers. Discarding goes back to the file on disk. A layout file changed on disk is read again unless it has unsaved changes here; then nothing is written until the user keeps their version or loads the file, as for a Prayer. A Prayer file removed on disk while its layout has unsaved changes is asked about the same way: keeping it writes both again, closing the Prayer gives the changes up.

## Prayer layout

How a Prayer is printed is stored in its own file next to it: `trisagion.json` → `trisagion.layout.json`. The Prayer JSON is never touched (content ≠ design), so a Prayer moves to another Library together with its layout file. The app renames and deletes the layout file with its Prayer (and follows a Kind rename); a file renamed by hand outside the app must be renamed by hand too.

The file holds one or more **editions** of the Prayer, each with a name (for example *A5 booklet* and *A6 pocket book*). An edition is complete on its own: page, text, fonts, colours, Kinds and inserts; it never inherits from another edition. A Prayer without a layout file has one edition, *Main*.

Every value of an edition is optional. A value it does not set **inherits**: Kind values from the Kind style of the editor (size relative to the body size, weight, italic, colour, alignment, initial), everything else from the print defaults. A Prayer without a layout file prints with the defaults; the file appears with the first change and goes away when only an empty *Main* edition is left.

```jsonc
{
  "formatVersion": 1,
  "editions": [
    {
      "id": "main",
      "name": "A5 booklet",
      "page": { "format": "A5", "bleed": 3, "marginInside": 18, "columnSplit": 50, "folio": "outside", "padTo": "16" },
      "text": { "size": 10.5, "leading": 1.17, "spacing": 9.5, "hyphenate": true },
      "languages": { "cu": { "font": "Ponomar", "scale": 1.1 } },
      "colors": { "accent": { "name": "Rubric Red", "cmyk": [0, 100, 100, 10], "spot": true } },
      "kinds": {
        "heading": { "size": 13, "caps": "small", "keepWithNext": true, "fonts": { "de": "EB Garamond" } },
        "@speaker": { "weight": "600" }
      },
      "inserts": [
        { "id": "i1", "type": "image", "after": "b3", "data": "data:image/png;base64,…", "name": "icon.png", "width": 60 },
        { "id": "i2", "type": "pageBreak", "after": "b7", "to": "right" }
      ]
    },
    { "id": "a6-pocket", "name": "A6 pocket", "page": { "format": "A6" } }
  ]
}
```

| Part | Values |
|------|--------|
| `page` | `format` (A4, A5, A6, B5, B6, 120×190, 6×9 in, `custom` with `width` / `height` in mm), `bleed`, `cropMarks` (default off: most printers add their own; marks sit outside the bleed and the PDF's BleedBox leaves them out), margins `marginInside` / `marginOutside` / `marginTop` / `marginBottom` (mm), `columnGap` (mm), `columnSplit` (first column's share in %, two languages), `runningHead`, `folio` (`outside` / `center` / `none`), `titlePage`, `contents` + `contentsTitle`, `padTo` (`none`, `4`, `8`, `16`, `32`) |
| `text` | Body `size` (pt), `leading` (baseline to baseline, × size), `spacing` between Blocks (pt; default 0.9 × size), `hyphenate` |
| `languages` | Per language tag: `font` and `scale` (size factor, e.g. for scripts that look small) |
| `colors` | Palette by id: `name`, `cmyk` (%), `spot` (own ink / plate, CMYK as fallback). `base` (text, pure K) and `accent` (rubrics) always exist; more can be added |
| `inserts` | Things only the print has, between the Blocks; see below |
| `cover` | Front, back and spine; see below |
| `kinds` | Per Kind id, plus `@title` (Prayer title), `@speaker` and `@note` (inline rubrics): `size` (pt), `weight`, `italic`, `color` (palette id), `caps` (`none` / `upper` / `small`), `tracking` (em), `leading`, `align` (`start` / `center` / `end` / `justify`), `hyphenate`, `firstIndent` (em), `indent` (mm), `initial`, `spaceBefore` / `spaceAfter` (pt), `keepWithNext`, `keepTogether`, `breakBefore` (`none` / `page` / `right`), `fonts` (per language) |

Numbers are kept inside sensible ranges (e.g. sizes 5–72 pt, margins 5–60 mm, bleed 0–10 mm); there is no free positioning. A value the app cannot read is left out and the pane says so; saving keeps in the file what this app cannot read (`layoutWriteText`); a file from a newer app is shown but never rewritten; where unsaved layout changes meet one, "Use the file" gives them up. A file that is not JSON is never written over either: the pages say so, and saving a change moves it to the Trash and starts a new layout (the Electron app leaves it alone). The property list lives in Core (`printProps.ts`) and drives both the file check and the settings pane.

### Inserts

An insert sits after a Block (`after`: its id) or before the first Block (`after: null`); several after the same Block keep their order. There is no free placement and nothing overlaps the text.

| Type | Settings |
|------|----------|
| `pageBreak` | `to`: `next` page or next `right` page (an empty left page it leaves has no running head and no page number; so has one left by a Kind's `breakBefore: right`) |
| `blankPage` | — (no running head, no page number) |
| `image` | `data` (the image as a data URL: PNG, JPEG, GIF, WebP, SVG or PDF, up to 25 MB), `name`, `placement` (`flow` in the text, `page` centred on a page of its own, `bleed` filling the page to the bleed), `width` (% of the text area or column), `column` (`all`, `first`, `second`; two languages), `align`, `spaceBefore` / `spaceAfter` (pt), `keepWithNext` |

Images live in the layout file itself, so it moves alone. An image never grows taller than the text area. The pane shows its effective resolution at the chosen width and warns below 300 dpi. When the Block an insert follows is deleted, the insert is set at the end of the Prayer and the pane says so; moving it up places it again. Copying another Prayer's layout copies its style, not its inserts (they follow that Prayer's Blocks). It copies the look as it is now there, unsaved changes included.

SVG and PDF pictures stay vector in the PDF; of a PDF the first page is used. A layout file can come from anyone, so a picture is read without reaching anything else: in the native app an SVG takes no files and no URLs (only bitmaps written into it), at most 5 MB, 100 000 elements and filters no larger than twice the picture, and a bitmap at most 100 megapixels. A picture that cannot be read is named in the problems. Electron's engine reads only the files the app hands it (`img/<hash>.<ext>`).

### Cover

`cover.mode` says whether and how the edition has a cover:

| Mode | What prints |
|------|-------------|
| `none` | No cover (default). |
| `separate` | A **separate sheet** (its own PDF): back · spine · front on one sheet, with bleed. The book PDF has no cover. The spine is as wide as the book is thick (`spine: auto`: leaves × `paperThickness`, mm per leaf, from the book's page count) or `fixed` (`spineWidth`). `spineText` puts the title on the spine when it is at least 5 mm wide, reading `down` or `up` (`spineDirection`). `cropMarks` (default on) adds crop marks at the corners and fold marks at the spine, outside the bleed; the PDF's BleedBox leaves them out. |
| `pages` | The cover is the **first and last page** of the book (stapled booklet). `insideCover: blank` leaves the inside covers (U2, U3) empty; `content` starts the text on U2. Blank pages are added before the back cover so the page count is a multiple of 4 (or of `padTo`). |

Front: `title` (default: the Prayer's title), `subtitle`, `titlePosition` (`top` / `center` / `bottom`), `titleSize` (pt), `titleColor` (palette id), `frontImage` (data URL + name, like an insert's) placed `framed` inside the cover margin at `frontImageWidth` % or to the `bleed` (fills the front and its bleed). Back: `backText` (lines kept), `backImage` at `backImageWidth` %. Both sides: `background` (palette id or `none`), `margin` (mm from the trim). The title uses the font of the *Prayer title* Kind; the back text the body font of the first column. The subtitle prints in the text colour on paper, and in the title's colour on a coloured `background`.

Copying another Prayer's layout takes the cover's look, not its title, subtitle, back text or images; resetting the style keeps them too.

## How it works

```
Prayer + Kind styles + layout ──► Core printDocumentInput()   rows, looks, inserts, cover
                                          │ only what changed
                              PrintSurface (ext/prayer-editor/src/print)
                                          │
                              Book (crates/prayer-pdf) on the typesetting kernel (crates/prayer-typeset)
                                          │
                          the screen's pages  ◄─┴─►  PDF (krilla)
```

- **Core** (`printStyle.ts`, `printCoverInput.ts`) resolves a Prayer, its visible Variants (one column each, at most two), the Kind styles and the layout into rows with their looks, lengths in pt and colours as palette ids.
- **Book** places title and contents pages, the [kernel](typeset-kernel.md)'s pages, inserts, padding and cover, and says what stands where. The screen and the PDF draw that same list, so neither breaks a line again.
- **One editing model** (`ext/prayer-editor/src/model.rs`) types into the editor view's endless page and into the book; keys, input method, clipboard and spelling are one module for both (`typing.rs`).
- **App** (`native/app/src/print/`): toolbar, pane, inserts and cover. Block actions, menus and the speaker choice are the editor view's (`features/blockActions.ts`).
- **Screen:** colours are converted from CMYK with an ICC profile. SVG pictures are drawn by the app's SVG renderer, PDF pictures by CoreGraphics (macOS; elsewhere they do not show on screen, the PDF has them).
- A Prayer of 1170 Blocks opens in about a quarter of a second, a changed margin reaches the screen in about 0.15 s, a key in about 2 ms.

## Print output

- **Page:** A5 trim, 3 mm bleed, inside 18 mm / outside 14 mm / top 16 mm / bottom 20 mm.
- **Colour:** black text is pure K. Rubrics (notes, speakers, titles) are the spot colour *Rubric Red* (its own plate, CMYK fallback 0/100/100/10). Every palette colour can be a spot colour or a CMYK mix (Book → Colours).
- **Fonts:** by default Source Serif 4, and **Ponomar** for Church Slavonic (`cu`); both are SIL OFL and are built into the app. A layout can name any font installed on the computer or in the Library's `fonts/` folder. A named font that is missing, and text no font covers, are named in the problems.
- **Hyphenation:** by the language's patterns; for `cu` Core adds the hyph-utf8 Church Slavonic points.
- **Front matter:** `titlePage` and `contents` add a title page and a table of contents. Padding pages (`padTo`) and empty left pages before a right page have no running head and no page number. The contents page is headed by `contentsTitle` (default "Contents"; empty: no heading) and runs over more pages when it needs them.
- **Export PDF:** pending typing is committed first. The file has embedded fonts, TrimBox and BleedBox on every page, bookmarks for the Prayer and its headings, and crop marks when the layout asks for them.
- There is **no PDF/X** in the native app yet.

## Known limits

- Only the first two visible Variants become columns.
- No book document yet: no chosen Prayers, order or cover across Prayers.
- Language fonts from App settings are for the editor only; print uses the fonts of the Prayer layout.
- Covers have a fixed arrangement (title, one picture per side, back text); for anything freer, make the cover elsewhere. The spine width is the paper alone: ask the printer about the cover board or glue.

## Electron's print view (legacy)

The Electron app sets the same layout files with Typst. Its view, toolbar and pane match the above, except: typing goes through its editor laid over the pages, a line shows where a dragged picture lands (other files open the import), and it has PDF/X-4 in development builds.

### How it works

```
Prayer + Kind styles ──► Core buildPrintBook() ──► Typst source + geometry
                                                        │
                                   print engine (Typst, own process)
                                                        │
                    pages (SVG), cell positions, PDF ◄──┘
```

- **Core** (`packages/core/src/printBook.ts`) turns Prayers, the visible Variants (one column each, at most two) and Kind styles into Typst source. Before and after each Block cell it writes a marker (`s|prayer|block|column`, `e|…`). Layout rules live here: page size, bleed, mirrored margins, running head, folio, title page, table of contents, padding to a multiple of pages, spot colour.
- **Print engine** (`packages/typeset`) is [Typst](https://typst.app) 0.15 compiled into a native Node addon (Rust, napi-rs). It sets pages incrementally: after an edit only what changed is laid out again (typically 20–35 ms for a 256-page book). It returns page SVGs, the page and position of every marker, and the PDF.
- **App** reads the Prayer's layout file when the Prayer is opened, not when print opens; the print view sets its pages only once that read has settled (read, missing or failed), so opening sets the book once, with its layout.
- **App** (`PrintView.tsx`) shows the SVG pages as spreads. Over them lies **the same `InlineEditor` as the editor view**, for the whole Prayer. Each Block row is placed on the cell Typst gave it (from the markers) and stays invisible until it has focus, so a click lands directly in the editor's text. Everything the editor does works unchanged: caret and selection, arrows across Blocks, Enter / Backspace to split and join, menus, undo, save, and the Content outline (jump and highlight). After the editor's idle commit, Typst sets the pages again and the rows move along.
- Speaker labels are set like Typst sets them: in every column, in the column's print font, followed by a space.
- Editor chrome that has no place on a page (the *Add block* row, the column labels) is hidden in the print view. While Find is open, the editor rows are shown on a paper background so matches can be seen.
- Cell geometry (spreads, text column left, line positions, cells per Block) is computed in Core (`printLayout.ts`), so it is tested without a browser.
- The editor uses the print metrics of each Kind and column: its print font, size (with the language's size factor), line pitch, tracking, indents and capitals. Line pitch (default 1.17em: Core fixes Typst's line top edge at 0.67em, so Source Serif 4 and Ponomar both set at that pitch; an engine test checks it), the first baseline 0.67em below the cell top (the view measures where the browser puts the baseline of each column font and moves the text up by the difference), column widths and gap, the column's print font, and Source Serif 4 at its text optical size (`font-optical-sizing: none`), which is the cut Typst uses. Line breaks then match Typst's.

In Electron the engine runs in a utility process (`electron/typesetWorker.ts`, driven by `electron/typesetProcess.ts`). It is started when the print view opens — or already when the pointer or focus reaches the Print button, so the font scan is done before the click (a process started only that way stops after 2 minutes unused) — and ended 3 minutes after the last print view closed (after a PDF still being saved is done; or after 10 minutes idle), because a long book holds a few hundred MB that the process does not give back otherwise. Opening the view again within those 3 minutes finds the book and Typst's work for it still there, so a long book is not set cold again. Requests run one at a time. A request that gets no answer in 2 minutes fails and the process is ended; when it ends or crashes, open requests fail at once and the next request starts a new process that first sets the last source of each slot that compiled without errors again.

The engine has two **slots**: `main` (the book) and `cover` (the separate cover sheet). Each keeps its own source and last pages, so setting the sheet neither replaces the book's pages nor its memoized work; page images and PDFs name their slot. Typst's memo cache drops entries unused in the last book compile, but not after a cover compile, nor after the same book again (a PDF of what is shown, the view opened again): either would make the next edit start cold. The view sets its source again after an engine failure (up to three times) and asks for missing page images again after each new compile. Page images are asked for with the page hash of the compile they belong to; the engine refuses a page from an older compile and the view asks again. In browser dev the Vite middleware (`vite-plugin-browser-fs.ts`) runs it in the dev server.

The engine sees the bundled print fonts first and then the fonts installed on the computer (not Typst's own built-in fonts). A book that uses only bundled fonts sets the same on every machine. Sources over 32 MB and output profiles over 10 MB are refused.

Content and design stay apart: soft hyphens, fonts and colours exist only in the Typst source, never in the Prayer JSON.

### Print output

- **Page:** A5 trim, 3 mm bleed, inside 18 mm / outside 14 mm / top 16 mm / bottom 20 mm (`DEFAULT_PRINT_GEOMETRY`).
- **Colour:** black text is pure K (`cmyk(0, 0, 0, 100%)`). Rubrics (notes, speakers, titles) are the spot colour *Rubric Red* (its own plate, CMYK fallback 0/100/100/10). Every palette colour can be a spot colour or a CMYK mix (Book → Colours).
- **Language tags:** Typst takes a 2–3 letter language and a 2 letter region only. Core passes `en-US` as language `en`, region `US`, and `sr-Latn` as `sr` (`typstLangArgs`). Print fonts are looked up by the full tag, then by its language (`cu-Cyrs` → Ponomar).
- **Missing glyphs:** text that no print font covers (for example Arabic or Georgian) would print blank. The engine reports those characters as a warning and the print view shows it above the pages.
- **Fonts:** by default Source Serif 4 for most languages and **Ponomar** for Church Slavonic (`cu`); both are SIL OFL and ship in `packages/typeset/fonts`. A layout can name any font installed on the computer or in the Library's `fonts/` folder (scanned when the print view opens; added fonts stay until the app quits; a family that is both installed and in the folder may be taken from either, so keep the same version in both). Where a named font is missing (another computer), Typst sets the text in the fallback (the bundled default), and the print view and the pane say which font is not installed.
- **Front matter:** with `titlePage` and `contents` Core sets a title page and a table of contents (title from `contentsTitle`, default "Contents"). Padding pages added by `padTo` and empty left pages before a right page have no running head and no folio.
- **Hyphenation:** Typst hyphenates the languages it knows. For `cu` Core inserts soft hyphens with the hyph-utf8 Church Slavonic patterns (MIT, `packages/core/src/hyph/cu.ts`, generated by `packages/core/scripts/gen-hyph-cu.mjs`).
- **Export PDF** — PDF 1.6 with creation date; every page has TrimBox and BleedBox. The PDF is made from the source the view shows at that moment (pending edits are committed first). A book with Typst errors is not saved; the view says why. Closing the print view while a PDF is being saved lets the save finish before the engine stops.
- **PDF/X-4 (development builds only):** *PDF/X-4…* and *Choose output profile…* (in the Export PDF menu) are hidden in release builds until the output has passed an external preflight (Acrobat or callas pdfToolbox). What they do:
  - The output profile must be an ICC output (`prtr`) profile in CMYK, at most 10 MB; the engine checks its header and reads its description. The app keeps a copy in its user data (`print-output-profile.icc`). **No profile ships with the app**: ICC profiles are licensed by their makers, so the printer or the user supplies one.
  - `packages/typeset/src/pdfx.rs` finishes Typst's PDF (Typst cannot write PDF/X itself): the output intent with the profile, `OutputConditionIdentifier` *Custom* and the profile description as `OutputCondition` (a registered condition such as FOGRA39 also gets the ICC registry name), `GTS_PDFXVersion`, `Trapped` and the XMP entries (`pdfxid:GTS_PDFXVersion`, `pdf:Trapped`, `xmpMM:VersionID`, `xmpMM:RenditionClass`).

The PDF/X output has been checked for its structure (output intent, boxes, keys, dates) by tests, not yet with a preflight tool.

### Known limits

- **Blocks over a page break:** a click on a later part opens the editor on that page, moved up by the lines Typst set before it (those are clipped). The engine reports where every text line starts on each page, so Core counts these lines exactly (widow and orphan control included), for each column on its own. A column that ended on an earlier page is hidden there. When the caret moves (arrows, typing) into lines on another page, the editor follows it to that page. A Block's editor shows and takes clicks only on its own page piece, so the rest of its text never covers later pages.
- **Hyphenation:** Typst and the browser hyphenate from different dictionaries. Where they split a word differently, the editor's line breaks drift from the page by a line until Typst sets the page again.
- **Test book (development builds only):** 40 copies of the same Prayer, for timing. A click on any copy moves the editor onto that copy.
- Only the first two visible Variants become columns.
- No book document yet: no chosen Prayers, order, page breaks or cover. Templates are not editable.
- Language fonts from App settings are for the editor only; print uses the fonts of the Prayer layout.
- Inserts follow the Blocks of the Prayer itself; in the test book only its first copy has them (and images cannot be dropped on its pages).
- Covers have a fixed arrangement (title, one image per side, back text); for anything freer, make the cover elsewhere. The spine width is the paper alone: ask the printer about the cover board or glue.

### Building the engine

The engine needs Rust (version pinned in `packages/typeset/rust-toolchain.toml`, installed by [rustup](https://rustup.rs)). The addon is not committed; build it once per machine:

```bash
pnpm --filter @orthodox-prayer-toolkit/typeset build:addon       # this machine
pnpm --filter @orthodox-prayer-toolkit/typeset build:addon:mac   # Apple silicon + Intel (release)
```

This writes `packages/typeset/typeset.<platform>-<arch>.node`. Without it the app still runs; the print view shows an error that says how to build it, and the engine tests are skipped.

Other commands:

```bash
pnpm --filter @orthodox-prayer-toolkit/typeset test    # engine tests (skip without addon)
pnpm --filter @orthodox-prayer-toolkit/typeset bench   # ~256-page timing run
cd packages/typeset && cargo test --release --lib      # Rust unit tests (PDF/X)
```

Packaging: `electron-builder.yml` unpacks the package from the asar (native code and fonts must be real files) and leaves out the Rust sources and the cargo `target` folder. `scripts/afterPack.cjs` fails the build when the addon for the target is missing and removes addons for other targets. CI and the release workflow install Rust and build the addon first (both Mac architectures on the Mac runner; Linux on Ubuntu 22.04 for an older glibc; Mac deployment target 11.0). CI also runs the Rust unit tests. `afterPack.cjs` also fails when the print fonts or `THIRD_PARTY_NOTICES.md` are missing from the bundle. After packaging, the release workflow runs `packages/app/scripts/smoke-typeset.mjs`: it loads the engine from the packaged `app.asar.unpacked` and sets a page and a PDF, then runs the packaged app binary as Node (`ELECTRON_RUN_AS_NODE`) and imports the package by its `app.asar` path, as the engine process does.

Licences: `packages/typeset/THIRD_PARTY_NOTICES.md` lists every Rust crate in the addon with its licence texts, plus the font licences, and ships next to the addon. Regenerate it after a change to `Cargo.lock` with `pnpm --filter @orthodox-prayer-toolkit/typeset notices`; CI fails when it is out of date.

macOS: never copy a new addon over one a running process has loaded (the signed file is then killed with SIGKILL). `build-addon.mjs` deletes the old file before copying.
