# Print view

The print view shows a Prayer as it will be printed, page by page, and keeps it editable. For now it sets one Prayer in a fixed A5 layout; there is no book document yet (see Known limits).

Open it with the book icon in the editor header. The icon switches back to the editor.

## How it works

```
Prayer + Kind styles ──► Core buildPrintBook() ──► Typst source + geometry
                                                        │
                                   print engine (Typst, own process)
                                                        │
                    pages (SVG), cell positions, PDF ◄──┘
```

- **Core** (`packages/core/src/printBook.ts`) turns Prayers, the visible Variants (one column each, at most two) and Kind styles into Typst source. Before and after each Block cell it writes a marker (`s|prayer|block|column`, `e|…`). Layout rules live here: page size, bleed, mirrored margins, running head, folio, title page, table of contents, padding to a multiple of pages, spot colour.
- **Print engine** (`packages/typeset`) is [Typst](https://typst.app) 0.15 compiled into a native Node addon (Rust, napi-rs). It sets pages incrementally: after an edit only what changed is laid out again (typically 20–35 ms for a 256-page book). It returns page SVGs, the page and position of every marker, and the PDF.
- **App** (`PrintView.tsx`) shows the SVG pages as spreads. Over them lies **the same `InlineEditor` as the editor view**, for the whole Prayer. Each Block row is placed on the cell Typst gave it (from the markers) and stays invisible until it has focus, so a click lands directly in the editor's text. Everything the editor does works unchanged: caret and selection, arrows across Blocks, Enter / Backspace to split and join, menus, undo, save, and the Content outline (jump and highlight). After the editor's idle commit, Typst sets the pages again and the rows move along.
- Speaker labels are set like Typst sets them: in every column, in the column's print font, followed by a space.
- Editor chrome that has no place on a page (the *Add block* row, the column labels) is hidden in the print view. While Find is open, the editor rows are shown on a paper background so matches can be seen.
- Cell geometry (spreads, text column left, line positions, cells per Block) is computed in Core (`printLayout.ts`), so it is tested without a browser.
- The editor uses the print metrics: the print size, line pitch (1.17em: Core fixes Typst's line top edge at 0.67em, so Source Serif 4 and Ponomar both set at that pitch; an engine test checks it), the first baseline 0.67em below the cell top (the view measures where the browser puts the baseline of each column font and moves the text up by the difference), column widths and gap, the column's print font, and Source Serif 4 at its text optical size (`font-optical-sizing: none`), which is the cut Typst uses. Line breaks then match Typst's.

In Electron the engine runs in a utility process (`electron/typesetWorker.ts`, driven by `electron/typesetProcess.ts`). It is started when the print view opens and ended when the last print view closes, after a PDF still being saved is done (or after 10 minutes idle), because a long book holds a few hundred MB that the process does not give back otherwise. Requests run one at a time. A request that gets no answer in 2 minutes fails and the process is ended; when it ends or crashes, open requests fail at once and the next request starts a new process that first sets the last source that compiled without errors again. The view sets its source again after an engine failure (up to three times) and asks for missing page images again after each new compile. Page images are asked for with the page hash of the compile they belong to; the engine refuses a page from an older compile and the view asks again. In browser dev the Vite middleware (`vite-plugin-browser-fs.ts`) runs it in the dev server.

The engine sees only the bundled print fonts, not installed system fonts or Typst's own built-in fonts, so the same book sets the same on every machine. Sources over 32 MB and output profiles over 10 MB are refused.

Content and design stay apart: soft hyphens, fonts and colours exist only in the Typst source, never in the Prayer JSON.

## Print output

- **Page:** A5 trim, 3 mm bleed, inside 18 mm / outside 14 mm / top 16 mm / bottom 20 mm (`DEFAULT_PRINT_GEOMETRY`).
- **Colour:** black text is pure K (`cmyk(0, 0, 0, 100%)`). Rubrics (notes, speakers, titles) are the spot colour *Rubric Red* (its own plate, CMYK fallback 0/100/100/10). The **Spot red** switch turns it into a CMYK mix instead.
- **Language tags:** Typst takes a 2–3 letter language and a 2 letter region only. Core passes `en-US` as language `en`, region `US`, and `sr-Latn` as `sr` (`typstLangArgs`). Print fonts are looked up by the full tag, then by its language (`cu-Cyrs` → Ponomar).
- **Missing glyphs:** text that no print font covers (for example Arabic or Georgian) would print blank. The engine reports those characters as a warning and the print view shows it above the pages.
- **Fonts:** Source Serif 4 for most languages, **Ponomar** for Church Slavonic (`cu`). Both are SIL OFL and ship in `packages/typeset/fonts`. System fonts are not used.
- **Front matter:** with `frontMatter` Core sets a title page and a table of contents (title from `contentsTitle`, default "Contents"). Padding pages added by `padPagesTo` have no running head and no folio.
- **Hyphenation:** Typst hyphenates the languages it knows. For `cu` Core inserts soft hyphens with the hyph-utf8 Church Slavonic patterns (MIT, `packages/core/src/hyph/cu.ts`, generated by `packages/core/scripts/gen-hyph-cu.mjs`).
- **Save print PDF…** — PDF 1.6 with creation date; every page has TrimBox and BleedBox. The PDF is made from the source the view shows at that moment (pending edits are committed first). A book with Typst errors is not saved; the view says why. Closing the print view while a PDF is being saved lets the save finish before the engine stops.
- **PDF/X-4 (development builds only):** *Save PDF/X-4…* and *Choose output profile (.icc)…* are hidden in release builds until the output has passed an external preflight (Acrobat or callas pdfToolbox). What they do:
  - The output profile must be an ICC output (`prtr`) profile in CMYK, at most 10 MB; the engine checks its header and reads its description. The app keeps a copy in its user data (`print-output-profile.icc`). **No profile ships with the app**: ICC profiles are licensed by their makers, so the printer or the user supplies one.
  - `packages/typeset/src/pdfx.rs` finishes Typst's PDF (Typst cannot write PDF/X itself): the output intent with the profile, `OutputConditionIdentifier` *Custom* and the profile description as `OutputCondition` (a registered condition such as FOGRA39 also gets the ICC registry name), `GTS_PDFXVersion`, `Trapped` and the XMP entries (`pdfxid:GTS_PDFXVersion`, `pdf:Trapped`, `xmpMM:VersionID`, `xmpMM:RenditionClass`).

The PDF/X output has been checked for its structure (output intent, boxes, keys, dates) by tests, not yet with a preflight tool.

## Known limits

- **Blocks over a page break:** a click on a later part opens the editor on that page, moved up by the lines Typst set before it (those are clipped). The engine reports where every text line starts on each page, so Core counts these lines exactly (widow and orphan control included), for each column on its own. A column that ended on an earlier page is hidden there. When the caret moves (arrows, typing) into lines on another page, the editor follows it to that page. A Block's editor shows and takes clicks only on its own page piece, so the rest of its text never covers later pages.
- **Hyphenation:** Typst and the browser hyphenate from different dictionaries. Where they split a word differently, the editor's line breaks drift from the page by a line until Typst sets the page again.
- **Test book (development builds only):** 40 copies of the same Prayer, for timing. A click on any copy moves the editor onto that copy.
- Only the first two visible Variants become columns.
- No book document yet: no chosen Prayers, order, page breaks or cover. Templates are not editable.
- Language fonts from App settings are not used for print yet; print uses the print fonts above.

## Building the engine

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
