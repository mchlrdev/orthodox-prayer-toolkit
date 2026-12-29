# Overview

Orthodox Prayer Toolkit is a **standalone** open-source toolkit for liturgical prayer texts:

1. **Prayer JSON** — one self-contained file per prayer, multilingual (language + edition variant)
2. **Core library** — validate, index kinds, resolve styles, export flat / HTML / layout
3. **Desktop editor** — a local-first app over a folder of JSON files. The product is the **native app** (`native/app`, on nsh); the **Electron app** (`packages/app`) is legacy until it is removed.

It is designed so a future website or print pipeline can **consume** a prayer library without owning the editor or embedding CMS fields in the source.

## Design principles

| Principle | Meaning |
|-----------|---------|
| Content ≠ design | Prayer JSON holds semantics (`kind`, structure, texts). Colors/fonts live in the library's kind styles (`styles.json`). |
| Self-contained files | A single `{id}.json` is valid alone — no database, no required manifest. |
| Flat libraries | Taxonomy is fields on the prayer (`type`, `book`, `occasion`), not folder paths. |
| Core as the test seam | Business rules live in `@orthodox-prayer-toolkit/core`. The app stays thin (I/O + UI). |
| Local-first | The library is a directory on disk. No multi-user server in this project. |

## Architecture

```
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ native/app (the product)     │   │ packages/app (legacy)        │
│ nsh: TSX + Rust text surface │   │ Electron + React + Mantine   │
└──────────────┬───────────────┘   └──────────────┬───────────────┘
               │     each implements the host     │
┌──────────────▼──────────────────────────────────▼───────────────┐
│ packages/editor: the editor without a UI                        │
│ session · Prayer edits · catalog · find and replace · prefs     │
└──────────────────────────────┬──────────────────────────────────┘
┌──────────────────────────────▼──────────────────────────────────┐
│ packages/core                                                   │
│ validate · exports · indexKinds · resolveStyles · library helpers│
└──────────────────────────────┬──────────────────────────────────┘
┌──────────────────────────────▼──────────────────────────────────┐
│ Library folder on disk                                          │
│ {id}.json · {id}.layout.json · optional manifest.json           │
│ .orthodox-prayer-toolkit/ styles.json · templates.json          │
└─────────────────────────────────────────────────────────────────┘
```

- **Core** is the only place that defines prayer validity and export shapes.
- **Print** in the native app is its own typesetting: Core resolves a Prayer and its layout file into rows, `native/crates/prayer-typeset` sets them, `native/crates/prayer-pdf` makes pages of them, and the same pages are typed into on screen and written as PDF. Electron prints with Typst (`packages/typeset`). See [print view](print-view.md).
- **Editor** (`packages/editor`) holds what both apps do. It reaches files and dialogs only through its **host** interface.
- **App** opens a **library root**, builds a **Library catalog** (metadata, not full trees), keeps **session drafts** only for the selected Prayer and unsaved paths, and writes files back.
- **Examples** under `examples/` are for development only — not a production corpus.

## Tech stack

| Layer | Choice |
|-------|--------|
| Language | TypeScript; Rust for the text surface, typesetting and files |
| Monorepo | pnpm workspaces |
| Core build | tsup |
| App | nsh 0.11 (TSX without a browser) |
| Legacy app | Vite + React 19 + Mantine 7 + Electron 35 |
| Schema | JSON Schema (Ajv) |
| Tests | Vitest, `nsh test`, `cargo test` |

Not in this repo’s stack: WordPress, Convex, or a shipped production prayer corpus.

## Runtime modes

| Mode | Command | Notes |
|------|---------|--------|
| Native app | `sh scripts/locked.sh nsh run` in `native/app` | macOS first; `PRAYER_TOOLKIT_LIBRARY` opens a Library in dev |
| Packaged native app | `sh scripts/package-macos.sh` (Windows, Linux: `node scripts/package-desktop.mjs`) | Releases through `pnpm release`; updates itself from GitHub Releases |
| Electron (legacy) | `pnpm dev:electron` | Last releases; moves installs to the native app |
| Browser preview (legacy) | `pnpm dev` | Vite FS bridge for the examples library |

## Related projects

**Ortho Wiki** (separate) is the intended long-term *consumer* of a prayer library — day views linking via metadata, site renderers, etc. This toolkit stays extractable and free of wiki/CMS coupling.

## Next docs

- [Prayer format](prayer-format.md) — JSON shape
- [Library](library.md) — folder conventions
- [Print view](print-view.md) — layouts, inserts, cover, PDF
- [Core API](core-api.md) — programmatic use
- [Product decisions](prayer-framework.md) — locked choices and history
