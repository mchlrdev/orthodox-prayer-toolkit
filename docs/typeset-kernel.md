# Typesetting kernel

`native/crates/prayer-typeset` is the Rust library that sets the text of the
native editor, Pages and PDF export. It breaks the lines,
cuts the pages and places every glyph, and screen, pointer and caret all read
that one result. The Electron app and the Typst print engine
(`packages/typeset`) do not use it.

The text editor uses one endless page. **Pages** shows the book and its cover.
[PDF export](#pdf) can also save a separate cover sheet.

```
text runs + resolved styles ──► compose() ──► paragraphs (rows of cells)
                                                    │
                  kernel: shape ► break lines ► (cut pages) ► place
                                                    │
             words and glyphs per cell, caret, hit, selection ──► the shell draws
```

It knows neither the Prayer format nor a UI toolkit. Core resolves a Prayer
and its styles: `editorCellStyle` for the editor, `printDocumentInput` for print
(`StyledRow` reads its rows). A cached print row depends on the ordered language and Variant of each column as well as the Block, Variant metadata and resolved styles. The feed drops removed rows and starts fresh for each document.

## Text rules

`compose(look, spans, around)` (`src/compose.rs`) is the one place that says how
a Block's text becomes a paragraph. The caller resolves the Kind style into a
`Look` (Core's `editorCellStyle`; for print, the Prayer layout's values) and
hands over the text as spans of plain text and notes:

- a note takes the note style,
- the first letter of the first line takes the initial's colour, when the
  paragraph starts with a letter,
- a printed speaker label (`Look::speaker`) stands before the text without being
  part of it; the editor instead keeps room for its chip (`first_indent`),
- a cell without text keeps one empty run, so typed text has its style,
- hyphenation points the kernel cannot find (Church Slavonic) come with the span.

## Input

`src/input.rs`. A document is a list of **rows** (one per Block) with one
**cell** per Variant column (1 to n). A cell is a paragraph: language,
direction, font, size, line pitch, alignment, indents and **runs** of text with
weight, italic, colour key, letter spacing and capitals.

- `firstFit` breaks as a browser does (the editor sets it); `minSpace` is how
  narrow a justified line may squeeze its spaces, as a share of their natural
  width (absent: two thirds, the print rule).
- Lengths have one unit of the caller's choice (the editor: CSS px).
- Colours are keys (`base`, `accent`); the shell maps them per theme.
- `marker: "indicate"` on a row is for a control the shell draws itself.
- A `decoration` run is set but is not part of the text.
- Columns are the caller's: `x` and `width` each.
- Rows have page rules, `keepWithNext`, `keepTogether` and `breakBefore`
  (`page` or `right`), which an endless page ignores.
- A row with a `height` is a box without text (an image, a blank page); its
  cells are not set.

## Pages

`Document::set_pages(Some(PageSpec))` puts the same rows on pages of one size
with mirrored margins (odd pages are right pages; `first` is the number of the
first one, for a part of a book); `None` is the endless page.
Columns are then measured from the left of the page's text area.

- Space above the first row of a page is dropped; between two rows stands the
  larger of the one's `after` and the next one's `before`.
- A row splits between lines, each column by itself. A paragraph leaves at least
  `orphans` lines behind and takes `widows` along (both 2). A row starts on a
  page only if **every** column can, so the columns stay in step.
- `keepTogether` rows do not split, `keepWithNext` rows do not end a page,
  `breakBefore` starts a page (`right` may leave a page blank). What cannot be
  kept, such as a row higher than the page, is split anyway.
- A box is never split. When it does not fit it moves on; higher than a page,
  it stands alone. A blank page is a box of the text area's height that starts a
  page. `PageInfo::boxes` says where each landed, for the shell to draw.
- A row with nothing to draw in any column takes no height (its spacing stays,
  as in Typst). On the endless page it keeps its line, to type on.
- `page_of(row)` is the page a row begins on.
- After an edit, pages are cut again from the first one that had looked at a
  changed row until a page begins where an old one did.

## API

```rust
let cell = compose(&look, [Span { text: "Amen.", ..Span::default() }], Around::default());

let mut fonts = FontStore::new();
fonts.add_dir("packages/typeset/fonts");       // bundled; a Library's fonts/ too
fonts.add_system_fonts();
let fonts = Arc::new(fonts);

let mut doc = Document::new(fonts.clone(), vec![Column { x: 12.0, width: 776.0 }]);
doc.set_input(serde_json::from_str(&json)?)?;  // unchanged cells are kept

let rows = doc.row_boxes();                    // every row's place, nothing set yet
let cell = doc.cell_view("v1", 0);             // sets that row: words to draw
let view = doc.view(0.0, 600.0);               // or: all glyph runs on screen

doc.set_cell("v1", 0, Some(cell))?;            // also: replace_row, insert_row,
doc.set_columns(vec![Column { x: 12.0, width: 476.0 }]); // remove_row, move_row
while doc.layout_some(64) > 0 {}               // the rest after the screen

let at = doc.hit(120.0, 40.0).expect("position");
let moved = doc.move_caret(&at, Movement::Down, None).expect("moved");
// pass moved.goal_x on to the next Up/Down
let caret = doc.caret(&moved.position);
let marks = doc.selection_rects(&at, &moved.position, Some((0.0, 600.0)));
let (from, to) = doc.word_at(&at).expect("word");

doc.set_composition(Some(Composition { row: "v1".into(), column: 0, range: 3..3, text: "に".into() }))?;
doc.set_composition(None)?;                    // cancel; commit = set_cell

doc.set_pages(Some(PageSpec::default()));      // A5 in pt
let pages = doc.page_count();
let page = doc.page(0).unwrap();               // fragments: row, column, lines, text range, box
let drawn = doc.page_view(0);                  // words and glyphs, placed on the page
let at = doc.hit_page(0, 80.0, 120.0);
let (page, caret) = doc.caret_on_page(&moved.position).unwrap();
let marks = doc.selection_on_pages(&anchor, &focus);
```

A `Position` is row id, column, UTF-16 offset (as Core counts) and affinity
(which side of a line wrap). The offsets count the text of the cell: its runs
without decoration, verse lines joined by `\n` (`Document::cell_text`).
`utf16_offset` / `utf8_offset` convert.

Glyphs of a composition come in runs with `composing: true`; while it lasts,
positions count the shown text.

## Drawing

`cell_view` gives one cell in its own coordinates (its column's left edge, the
top of its text) with the same content twice:

- **pieces**: draw each with the platform's text call: `text`, `x` (left edge,
  also for right to left), `baseline`, font `family`, `size`, `weight`,
  `italic`, `small_caps`, colour key, `rtl`, `composing`, and the text offsets.
  A piece ends at white space, at a change of font, colour or direction and at
  the line end (an added hyphen is its own piece). With letter spacing, which a
  canvas font cannot say, every letter is its own piece; the editor's -0.01 em
  means it always is.
- **glyph runs** (ids and positions) with the font bytes from
  `fonts().face(run.face)`, for drawing outlines.

The shell must load the same font files under their family names. Drawn alone, a
piece gives the glyphs the kernel set (`tests/drawing.rs`): colour changes
separate shaping, so no ligature or kerning crosses them, and Arabic letters cut
by a colour carry a zero width joiner. `weight` and `italic` are the face's own,
so nothing is emboldened or slanted by the platform. The editor surface carries
its own Source Serif cuts at optical size 16 (`native/app/ext/prayer-editor/fonts`),
as Chromium draws the variable font today.

## How it sets

- **Shaping** (rustybuzz) happens per cell and is independent of the width. A
  change of colour separates shaping, except in cursive scripts, where it would
  take the letters apart.
- **Fonts:** the cell's font, then its `fallbackFonts`, then any font that has
  the character (the store's own folders, a short preferred list, then the
  installed ones by name). What no font has is in `FontStore::missing_chars`,
  named fonts that are not there in `missing_families`.
- **Line breaking:** each line takes what fits, as ragged text does in a browser
  and in Typst. Justified text without `firstFit` (print) is broken optimally
  over the whole hard line (Knuth–Plass with Typst's costs). With `firstFit` a
  line may also end after any space, as in Chromium ("word /"). Justified lines
  fill the column except the last of a hard line. Words wider than the column
  break inside. Hyphenation (hypher, or the points from Core) only when the cell
  asks; the editor does not, as today.
- **Direction:** the Unicode algorithm per line.
- **Text of glyphs:** a glyph run carries the cell's text as shown (speaker
  labels and capitals included, a `-` for added hyphens), and every glyph the
  range it stands for: what a PDF needs for copying and searching.
- **Placement:** rows, columns and lines map to a page and a point in one place
  (`src/place.rs`); the endless page is the case of one page.
- **Line box:** `centered` (each line `pitch` high, like CSS) or `edge` (first
  baseline `top` em below, ends at the last baseline, like the print).

## Speed

A changed cell is shaped and broken again; nothing else is. A new width breaks
lines again from the kept shaping. Rows are laid out when needed: until then
their height is an estimate, so a shell should keep its scroll position by row
id. Shaped cells are cached by their input, which makes undo a lookup.

Measured 2026-12-23 on an M3 (8 threads, release build) for the long Prayer:
Ostergebete × 78, two languages, 1170 rows, 2340 cells. An edit is timed until
the words of the screen are there.

| | median | worst |
|---|---|---|
| typing a character | 0.3 ms | 0.4 ms |
| a line is added, everything below shifts | 0.3 ms | 0.5 ms |
| undo (one cell) | 0.2 ms | 0.3 ms |
| undo by handing over the whole document | 1.2 ms | 1.4 ms |
| insert, move or delete a row | 0.3 ms | 0.4 ms |
| new column width, the screen | 0.5 ms | 0.5 ms |
| new column width, all other rows | 6 ms | 7 ms |
| cold, first screen | 1.5 ms | 3 ms |
| cold, whole document | 28 ms | 30 ms |

On top, once per start: the font scan (15 to 340 ms, depending on the system's
file cache), and reading the whole input from JSON (3 ms).

Pages of the same 1170 rows on A5 (267 pages), an edit until the words of page 1
are there:

| | median | worst |
|---|---|---|
| first cut, all text already set | 0.4 ms | 0.5 ms |
| first cut, setting all text | 28 ms | 31 ms |
| a letter typed on page 1 | 0.2 ms | 0.2 ms |
| a Block inserted on page 1 or in the middle | 0.4 ms | 0.6 ms |

```bash
cargo run --release --example editor_bench   # in native/
cargo run --release --example page_bench
```

## Against Typst

Compared 2026-12-24 with the same Prayers, fonts and print values (A5, two
languages or one): page and position of every Block agree for Ostergebete × 10
(18 pages) and Dankgebete × 3 (16 pages). lorem-300 (56 pages in both) agrees
for 588 of 600 Block cells. All the rest follows from one rule: where one column
cannot start on a page (it would leave a single line), Typst starts the other
column there anyway and moves this one; the kernel moves the Block, so the
columns stay in step. With Typst's rule in place of ours, 599 of 600 agree, the
odd one being that Block itself.

## Limits

- One paragraph per cell; no floats, lists or tables.
- TTF/OTF; of variable axes only weight; no synthetic bold or italic.
- **Same look on every machine** only for what the bundled fonts cover (Latin,
  Cyrillic, Church Slavonic, Greek). Arabic, Hebrew, Georgian and others come
  from installed fonts; shipping fonts for them would close that.
- The first character of a script no used font has costs a search through the
  installed fonts (up to tens of milliseconds, once).
- Where writing direction changes, two text positions share one place; the
  caret passes over one of them.
- Font bytes stay in memory for the life of the process.
- Screen reading (accessibility) is the shell's work.

## PDF

`native/crates/prayer-pdf` lays out the book of one Prayer from Core's
`printDocumentInput` as JSON and writes it with krilla. The layout (`Book`,
`book.rs`) is shared by the native print view and the PDF, so the screen and the
file cannot differ: the body is one `Document` with pages, and title, running
head, page number and contents are small documents of their own (`block.rs`),
placed where `printBook.ts` has them. `Book::page(i)` gives what stands on a
page; `Book::pdf` writes it (`pdf.rs`).

```rust
let input: PrintInput = serde_json::from_str(&json)?;
let out = print_pdf(&input, fonts, &Options { color: ColorMode::Print, authors })?;
// out.pdf, out.pages, out.problems (images and fonts that could not be used)
```

`cargo run --release -p prayer-pdf --example print_pdf -- input.json out.pdf [screen]`

- Sheets carry trim and bleed boxes, and crop marks if asked for. A spot colour
  is its own plate, process colours stay CMYK; `ColorMode::Screen` writes RGB.
- Fonts are embedded as subsets; title and author; bookmarks from the headings.
- An image is PNG, JPEG, GIF or WebP. A broken one is left out and named.
- Text to copy and search: added hyphens are soft hyphens, so a reader finds the
  word whole. A cluster of several glyphs (letter with titlo or accent) carries
  its text as `ActualText`; Apple's PDFKit (Preview) drops some of those marks
  when copying, as it does with the Typst PDFs.
- Not built: the cover; SVG and PDF images (named in `problems`).

Against the Typst print (2026-12-24; Ostergebete, a Tropar, Dankgebete, Church
Slavonic, inserts, 1170 rows of lorem in two columns): the same page counts and
boxes; the pages looked at are the same to the eye; the copied words agree on
every page of all but two cases. Church Slavonic differs in the copied text only
(ours holds all 129 words when read by the PDF's own data, Typst's misses 9),
and lorem on 13 of 218 pages through the column rule below. 1170 rows take
150 ms (218 pages, 840 KB); Typst took 1.8 s (1.5 MB).

## Native print view

`native/app/ext/prayer-editor/src/print/` draws the pages of a `Book` on a
canvas, only the ones near the view; `native/app/src/print/` is the toolbar and
the settings pane over the same layout draft as Electron (`usePrayerLayout`).

- `printFeed.ts` keeps Core's prepared rows for one Prayer and edition between
  switches. Each new surface gets a complete book. Later messages carry only
  changes. Core checks Block and Variant identity, ordered columns and resolved
  styles before reusing a row.
- Export settles the pages and takes a snapshot of the laid-out book, including
  text under the caret. The worker shares immutable shaped text and fonts with
  the surface. Editing can continue while it writes the book or cover PDF.
- Print fonts are registered with the canvas as "Print <family>": the editor's
  Source Serif 4 is another optical size.
- Screen colours come from the CMYK values through the profile Typst uses
  (`print/color.rs`), so the pages look like Electron's.
- Not there yet: PDF/X.

## Checks

```bash
cd native
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
# Looking at a result:
cargo run --release --example render -- crates/prayer-typeset/tests/fixtures/ostergebete.doc.json out.png 820
```

The Rust tests set the documents in `tests/fixtures/*.doc.json`.
`tests/compose.rs` makes each from its Prayer and its resolved styles
(`*.looks.json`); after a wanted change rewrite them with
`UPDATE_FIXTURES=1 cargo test`.

Third-party code: `native/crates/prayer-typeset/NOTICE.md`.
