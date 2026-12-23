# Glossary

Shared domain language for humans and agents. Prefer these terms in UI, docs, and code comments.

| Term | Meaning | Avoid |
|------|---------|--------|
| **Library** | A folder of prayer JSON files plus optional `manifest.json`, `.orthodox-prayer-toolkit/styles.json` and `.orthodox-prayer-toolkit/templates.json`. Identity of each prayer is its `id` / `{id}.json` filename. | corpus, vault, workspace, project folder |
| **Library root** | Absolute path of an opened Library. Electron only accepts filesystem ops against roots opened this session (folder dialog or startup examples). | working directory, cwd |
| **Library catalog** | In-memory metadata index of an opened Library: per file, path, id, title, description, validity/errors, kinds used and declared, whether it needs migration, and variants present. Not full Prayer trees. Filled in chunks as files are read so a large Library does not stall the UI or keep every Prayer in RAM. | in-memory corpus, loading all prayers, vault index |
| **Session draft** | In-memory Prayer for a path that is currently selected and/or has unsaved changes, including validation errors and visible variant columns. Several dirty drafts may exist when switching prayers without saving. A clean Prayer that is not selected is not kept — it is read from disk again on the next open. **Refresh** re-reads the selected prayer from disk (and prompts if it has unsaved changes). | buffer, editor state, caching every opened file |
| **Prayer** | One self-contained multilingual JSON document (`Prayer` type). | document (ambiguous), page |
| **Variant** | One `(lang, variant)` edition in the prayer’s registry, with its own title, license, and source. | locale alone, translation file |
| **Block** | One unit in a Prayer `structure` (`id`, `kind`, `translations`). Editor commits and reorder ops mutate Blocks, not free-form HTML. | paragraph, section, row |
| **Kind** | Semantic role id on a block. The four built-in presets (`heading`, `subheading`, `annotation`, `verse`) exist in every Prayer implicitly, keep lowercase ids in JSON, show title-case labels, and cannot be renamed or deleted. Custom kinds are declared per Prayer in its top-level `kinds` (with optional `speaker: true`); a block may only use a preset or a declared kind. Styles remain library-wide per kind id. | tag (HTML), style name |
| **Kind template** | Named set of custom kinds in the Library's `templates.json`. A stamp: creating a Prayer with it copies its kinds into the Prayer's `kinds`; the Prayer keeps no link, so later template edits never touch existing Prayers. "Apply template" on an existing Prayer adds only missing kinds. Not the same as the built-in preset kinds, which are never in a template. | preset (that means the built-in kinds), profile, linked kind set |
| **Kind style** | Visual tokens for a block kind (`fontSize`, `color`, `fontWeight`, `fontStyle`, optional `textAlign` / `initialCap` / `indicate` / `htmlTag` / `dir`). Built-in defaults plus the open library’s `styles.json`. No `speaker` token — Speaker allowance is on the Prayer's kind entry. In the editor, rem `fontSize` is relative to the App settings editor text size. | CSS theme, stylesheet |
| **Kind rename** | Library-wide: renaming a custom kind updates the blocks and `kinds` of every Prayer in the open Library that uses or declares it, all Kind templates, and the library style key. The new id must not exist anywhere in the Library yet (preset, any Prayer, template or style key): kinds are never merged. Confirm when more than one prayer or any template is affected. Refused up front (nothing written) while an affected file is invalid or `templates.json` / `styles.json` is broken. | refactor kind, retag |
| **Prayer layout** | How one Prayer is printed, in `{id}.layout.json` next to the Prayer: one or more Editions. Unset values inherit from the Kind styles and print defaults. Never in the Prayer JSON. | print style, template, book (a Book will hold many Prayers; not built yet) |
| **Edition** | One named way to print a Prayer (e.g. A5 booklet, A6 pocket book): page, text, languages, colours, print values per Kind and Inserts. Complete on its own; editions do not inherit from each other. | version, variant (a Variant is a language version of the text) |
| **Insert** | Something only the print has, placed after a Block in an Edition: page break, blank page, image. Never in the Prayer JSON. | print block, media block |
| **Cover** | An Edition's front, back and spine: a separate sheet (its own PDF), or the first and last page of a booklet. | jacket, title page (the title page is inside the book) |
| **Speaker** | Optional open id on a Block (`priest`, `deacon`, `choir`, …) saying who speaks it. Same for every Variant. Printed as a label, never typed into the text. | role, voice, character |
| **Speaker label** | Per-Variant printed `name` and optional `short` for a Speaker (`Priester` / `P`), stored in the Variant's `speakers` map. Missing name → title-cased id; missing short → first letter of the name. | speaker name (ambiguous), tag |
| **Format version** | Top-level `formatVersion` integer. Missing means `1`; written as `3` when the Prayer declares `kinds`, else `2` when it uses Speakers, else omitted. A file with a newer version than the app supports shows "needs a newer app". | schema version, file version |
| **Flat export** | Single-variant derived document from `exportVariant`. | “compile”, “render” |
| **Word table export** | Two-variant DOCX as a default Word table (one structure block per row). Language gutter (empty middle column) is on by default. When Placement is Own column, a speaker gutter (empty column after Speaker) is also on by default. Both optional. Word needs cell widths so empty columns stay. When the prayer has Speakers, a Speaker column is on by default (Placement: Own column). Word only; not Affinity Place. | newspaper columns, bilingual layout |
| **Source** | Something being imported (pasted text, file, web page, image) with its origin. | document, input |
| **Source segment** | Smallest addressable piece of a Source: verbatim text, look, stable id. Made by a Reader, never by a model. | chunk, line (ambiguous) |
| **Reader** | Deterministic splitter of one format into Source segments. Understands no content. | parser |
| **Text recognition** | Reading the text of a scan (image or PDF without a text layer) with Tesseract. Its segments carry `confidence` and `uncertain` words; language packs download on demand. | OCR (fine in code), vision |
| **Style group** | Source segments with the same look. Target of group corrections. In the UI it has no name: rows that look the same light up together, and the kind menu offers "All 3 like it". | category, class |
| **Number (#4)** | The number of a Source segment in the import view (left of each row, on the PDF frames). The chat chip shows `#4`; instructions may say Abschnitt, Zeile, Nr., #, line, section or just the number. The UI shows no word for it. | section (that means a Block), segment (in the UI) |
| **Import draft** | Provisional Prayer from one or more Sources; its Blocks point at Source segments instead of holding text. Lives in the session until saved as `{id}.json`. | preview file, intermediate JSON |
| **Import operation** | A named change to an Import draft (set kind, split, merge, mark note, exclude, …), the same for the user, the Built-in model and agents. | edit, patch |
| **Tool** | One entry in the Tool directory (read the Library, start an import, apply Import operations, save, …) with purpose, parameter schema and example; the same for agents and, later, the Built-in model. | command (those are app menu commands), endpoint |
| **Agent access** | Local HTTP interface on `127.0.0.1` to the Tool directory, off by default, switched in App settings. No key; only this computer, no web pages. | API server, MCP |
| **Built-in model** | The one local model the app downloads on request (App settings), keeps in its data folder until a model update, and runs offline. Optional: import works without it. | AI, LLM, assistant |
| **Decision** | A question to the Built-in model with a fixed set of answers (role of a block, what a "Label:" is, …); the model gives each answer a probability, nothing else. Below 70 % a decision counts as open. | prompt, classification |
| **Library memory** | The user's corrections of the Built-in model (as examples) and plain-text hints, kept in `.orthodox-prayer-toolkit/memory.json`. Same origin + same look as a correction decides the next import; hints and similar examples go into every Decision. Viewed and reset in Library settings → Memory. | training, profile |
| **Chat pane** | The Assistant mode of the left sidebar (Library \| Assistant): instructions in plain words, run by the Built-in model through the Tool directory. Import changes show as a card with Undo and are marked in the draft until the next edit; changes to other prayers ask first. A new or discarded import starts a new conversation. | chat, copilot |
| **Leave out / Restore** | What the user sees for excluding Source segments from an Import draft (the `setExcluded` operation; in the import, the editor's delete action leaves out). Left-out rows stay visible, struck through, and come back with Restore. | exclude, delete (in the import UI) |
| **Structure (model A)** | Shared block skeleton; texts hang off per-variant translations on each block. | parallel files per language |

## Related

- [Prayer format](prayer-format.md)
- [Library layout](library.md)
- [Overview](overview.md)
