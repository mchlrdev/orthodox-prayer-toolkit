# Product decisions — Orthodox Prayer Toolkit

Canonical **product** decisions for this repository. On-disk format details: [prayer-format.md](prayer-format.md). Architecture: [overview.md](overview.md).

> Historically this file lived under Ortho Wiki planning docs; the toolkit is now a standalone GitHub project.

## Goal

A **standalone open-source toolkit** for liturgical prayer texts:

1. Prayers as **self-contained JSON** (one file = one prayer)
2. **Multiple translations** per prayer (language **and** edition/script variant)
3. **Local-first editor** (Electron; browser-first for development): open a library folder, edit, switch variants, save
4. **Exports** for downstream use: flat single-variant JSON, HTML, layout RTF/DOCX, Word table (two variants; language gutter on by default; Own column speaker gutter on by default; both optional)
5. Optional further bridges (e.g. Affinity-oriented workflows) without baking layout into the source

**Content ≠ design:** JSON holds semantics (`kind`, structure, texts). Presentation (preview, web, print) lives in styles and exporters.

Ortho Wiki remains a **future consumer** of a separate prayer library. This toolkit stays standalone (own packages; no WordPress/wiki runtime dependency).

Related: [affinity-bridge.md](affinity-bridge.md).

---

## Locked decisions

| Topic | Decision |
|-------|----------|
| Name | `orthodox-prayer-toolkit` |
| Source format | JSON, schema-validated |
| Markdown as source | no |
| Runtime | Core library + Electron app (browser UI for dev) |
| CLI | no (not in current product scope) |
| Prod library in this repo | no — `examples/` only; production corpus lives elsewhere |
| Storage | local-first folder; create/read/write/delete files |
| Database | no |
| File layout | flat `{id}.json`; identity = `id` |
| Taxonomy | fields on the prayer (`type`, `book`, `occasion`, …), not paths |
| Manifest | optional; collection meta only (`description`, `defaultVariant`, `stylePrefixStem`, …) |
| Languages | per prayer in `variants[]` |
| Direction | optional `rtl: true` on the variant (omit when LTR). Kind `dir` in `styles.json` may override (`rtl` / `ltr`; omit = inherit). |
| Sync across variants | no enforcement; missing translation = omit entry |
| Display title | per variant; no separate canonical English `title` field |
| Styles | not in prayer JSON; library `styles.json` over built-in defaults |
| Preset kinds | `heading`, `subheading`, `annotation`, `verse` — implicit in every prayer, immutable (not renameable/deletable), never listed in `kinds` |
| Custom kinds | Declared per prayer in top-level `kinds` (file stays self-contained). A block kind must be a preset or declared; validation errors otherwise |
| Kind templates | Library `templates.json`; stamps copied into a new prayer, no link back. Applying to an existing prayer is additive. Editing a template never touches prayers |
| Kind rename | Library-wide with confirm (more than one prayer or any template): blocks and `kinds` of every prayer, all templates, style key. Never merges: the new id must not exist anywhere in the library |
| Old-format migration | On open, in memory and additive; writing to disk only after the user confirms. Leftover library-wide kinds become template `legacy-kinds` ("Earlier kinds"). No data loss |
| Speakers on blocks | Optional `speaker` id on a Block, shared by all Variants. Not typed into the text. |
| Speaker labels | Per Variant, inside the prayer file (`variants[].speakers`). No Library speaker list or speaker templates, no app settings needed to read or export. |
| Format version | `formatVersion` is `3` when the prayer declares `kinds`, else `2` when it uses Speakers, else omitted (missing = `1`). Newer than the app → "needs a newer app", not schema errors. |
| Speaker allowance | Per Kind, on the prayer's kind entry (`kinds[].speaker: true`). Verse always; heading, subheading, annotation never; custom Kinds when their entry allows it. Not a style token. |

### Tech stack

| Layer | Choice |
|-------|--------|
| Language | TypeScript |
| Monorepo | pnpm workspaces |
| Core build / app | Vite (app) · tsup (core) |
| UI | React + Mantine |
| Desktop | Electron + electron-builder + electron-updater |
| Tests | Vitest |

Not: hand-maintained shadcn farm in-repo; not WordPress/Convex as toolkit stack.

---

## Architecture (summary)

```
packages/core/     Schema, validate, exports, kinds, styles, library helpers
packages/app/      Electron + React + Mantine — thin over Core
examples/          Dev mini-library only
```

- **Core** is the only business-logic seam (testable without UI).
- **App** is thin: folder I/O, editor, preview, settings (including kind templates and kind styles), export UI.
- A future website loads a **foreign** library and renders with its own pipeline — outside this MVP.

---

## Data model (summary)

Full field list and examples: [prayer-format.md](prayer-format.md).

- **Model A:** shared `structure[]`; texts on block `translations[]` keyed by `(lang, variant)`.
- **Variants:** objects `{ lang, variant, title, license, source }` — not slash-keys.
- **Kinds:** built-in presets `heading`, `subheading`, `annotation`, `verse` exist in every prayer and are fixed (display labels capitalized; not renameable/deletable). Custom kinds are declared per prayer in `kinds` (optionally from a library Kind template); the kind picker shows presets plus that prayer's kinds. Styles stay library-wide per kind id and are editable for all kinds.
- **Inline notes:** optional run arrays (`text` / `note`) inside `text` / `lines`.

---

## Electron / app scope

Shipped and intended behaviour includes:

- Open library folder; list / create / open / save / delete prayers
- Edit identity, variants, structure, translations; switch variants
- Typing in a Block cell commits into the session draft on idle (~400ms), blur, or flush (Save / leave / export / find) — not per keystroke. Schema validation in the UI runs from the session draft, 500ms after it updates: affected blocks are marked, the prayer header shows the issue count
- Undo / redo per prayer across all edits (text, kinds, moves, deletes); one history per open prayer, so deleting a block needs no confirm
- Enter splits a block at the caret (new empty cells in the other columns). Ctrl+Enter (Cmd+Enter on macOS) keeps the structure and sends the text after the caret into the next block in this column — into an empty cell, or in front of text already there. ArrowDown on a block's last visual line / ArrowUp on its first moves the caret into the next / previous block in the same column. Backspace at a block's start joins it onto the block above, Delete at its end pulls the block below in. The block the caret was in keeps its kind and id; text joins with no separator in every variant, verse keeps its lines, and verse ↔ text reshapes like a kind change (notes kept). A block empty in every variant is removed instead. One undo step.
- Speakers: a red chip before the first column's text opens the Speaker dropdown (chip, Block chrome trigger, right-click "Speaker ▸", `Mod+Shift+P`); "No speaker" removes it. The Speakers pane in Prayer settings lists the Speakers of the prayer with name and short per Variant, block counts and delete. Export places Speakers inline (HTML, RTF, DOCX), in a separate column (layout DOCX, Word table; Word table defaults to Own column) or off, using one character style per Speaker (`<prefix>_speaker_<id>`), with name or short form and a separator. Word table Own column adds a second checkbox, "Add empty column after Speaker" (on by default).
- Shortcuts (Cmd on macOS, Ctrl elsewhere): S save, Shift+S save all, O open library, N new prayer, `,` settings, Z / Shift+Z undo / redo, Shift+P Speaker dropdown on the block holding the caret; also listed in the menu bar. Windows/Linux hide the in-window bar by default (Alt to show, or View → Show Menu Bar to pin); every action is also reachable in the app. Zoom: Cmd/Ctrl + `+` / `-` / `0` (and `=` / numpad on Windows/Linux).
- Right-click menus on prayer rows, the prayer list and blocks (Block menu: Kind ▸, and Speaker ▸ when the Kind allows a Speaker; Cut/Copy/Paste when the click is in text)
- The open library folder is watched: unchanged prayers reload from disk, prayers with unsaved edits show "Changed outside the app" / "Deleted outside the app"
- Refresh rescans the library and reloads the open prayer from disk; unsaved prayers are prompted first
- Preview with kind styles (library `styles.json` over built-in defaults)
- Old-format libraries: "Update N prayers to the new file format?" on open
- App settings: appearance (light/dark/system) and editor text size (px). Kind-style sizes (S–XL, stored as rem) scale from that base in the editor; export HTML still uses the stored rem against the consuming page. Display font and size per Variant (`lang` + `variant`, exact match, this computer only, editor only): the Variants of the open Library are listed by themselves, others can be entered ahead of time and sit in a collapsed list. The app keeps no list of languages, and a Library carries no fonts, so it moves freely; a font missing on a computer falls back to the Prayer font.
- Export: flat JSON, HTML, layout RTF/DOCX, Word table (two variants; language gutter on by default; Own column also has a speaker gutter on by default; both optional; Word only). Options are remembered per Prayer (local), including the last format.
- Optional manifest; id collision detection; kind rename across library with confirm
- Kinds per prayer: Prayer settings → Kinds lists the presets plus the prayer's kinds — add (new id or a kind the library knows), delete (blocks fall back to verse, one undo step), Speaker toggle, "Apply template" (additive, undoable); the kind edit dialog in the picker also has the Speaker toggle and delete. New prayer modal picks a Kind template or "No template". Library settings → Kind templates manages templates; Library settings → Kind styles lists all kind styles (library-wide) and offers unused entries for removal
- Auto-update against GitHub Releases ([RELEASE.md](RELEASE.md)); downloads in the background, and "Install and Restart" asks to save or discard unsaved prayers first

---

## What must not enter prayer JSON

- Fonts, colours, weights (except via library `styles.json`)
- HTML page chrome, CMS fields, site navigation
- Affinity frame positions

Semantic flags may be added later; pixels stay out.

---

## Quality rules

1. One file = one logical unit; self-contained  
2. `id` / filename globally unique in the library  
3. Stable block `id`s; `kind` is a preset or declared in the prayer's `kinds`  
4. `verse.lines` = content lines, not layout lines  
5. Separate rubrics/annotations from prayer text via `kind`  
6. No empty translation keys — omit missing ones  
7. License + source per variant; unclear → `draft` / `unknown`

---

## Ortho Wiki / calendar (future)

- Day views should link via stable IDs / metadata — not copy-paste prayer bodies into the calendar.
- Wiki does not own the toolkit; it consumes a library + its own renderer later.
- Older DE-only sketches (`title_de`, fixed `language: "de"`) are superseded by this format.

---

## Out of scope (product)

- CLI
- IDML direct write / automatic book TOC
- Wiki build pipeline / submodule wiring inside this repo
- Cloud sync, multi-user server, database
- Enforcing structural parity across variants
- Shipping a production prayer corpus here

HTML and layout exporters **are in scope** now (Core + app). Affinity-oriented style naming remains documented in [affinity-bridge.md](affinity-bridge.md).

---

## Docs index

→ [Documentation hub](README.md)
