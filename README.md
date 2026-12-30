# Orthodox Prayer Toolkit

**Local-first editor and library for multilingual liturgical prayer texts.**

One prayer = one JSON file. Shared structure, per-language (and per-edition) translations, schema validation, and exports.

[Download](#download) · [Quick start](#quick-start) · [Documentation](docs/README.md) · [Releases](https://github.com/mchlrdev/orthodox-prayer-toolkit/releases)

---

## Why this exists

Liturgical prayers are usually trapped in Word docs, PDFs, or single-locale CMS fields. Parallel translations get out of sync; layout and content get mixed; sharing a text means copying files by hand.

This toolkit treats prayers as **structured data**:

- **Self-contained** — each prayer file loads without a database or folder hierarchy
- **Multilingual by design** — language + variant (edition/script) on the same structure
- **Content ≠ design** — the file only contains the straucture, style is handled wherever you need it
- **Local-first** — open a folder on disk; files are the source of truth, no lock-in
- **Reusable** — Core library for validate / export; desktop app for editing

Downstream sites, print tools, or Affinity workflows can consume flat JSON, HTML, or layout exports without owning the authoring format.

## Features

| Area | What you get |
|------|----------------|
| **Editor** | Open a library folder, create/edit/delete prayers, switch variants, outline navigation, live preview |
| **Validation** | JSON Schema + Core `validate()` with errors in the UI |
| **Styles** | Kind-based typography per library (`styles.json` over built-in defaults) |
| **Export** | Flat single-variant JSON, HTML, Layout RTF / DOCX (named paragraph + character styles), Word table (two variants, Word only) |
| **Core package** | Pure TypeScript API usable without the app |

## Download

Prebuilt apps for **macOS**, **Windows**, and **Linux** are on
[GitHub Releases](https://github.com/mchlrdev/orthodox-prayer-toolkit/releases):

| Platform | Artifact (`…-Native-…` is the new app) |
|----------|----------|
| macOS 14+ | `…-Native-<version>-arm64.dmg` (Apple silicon) · `-x64.dmg` (Intel) |
| Windows | `…-Native-<version>-windows-x86_64-setup.exe` |
| Linux | `…-Native-<version>-linux-x86_64.tar.gz` |

Coming from the old app (0.x)? It does not update itself to this one. Download
and install the new app once; your recent Libraries come along.

Installed builds check for updates automatically (and via **Check for Updates…**).

**macOS:** Unsigned GitHub builds use a free **ad-hoc** signature so you get
Privacy & Security → **Open Anyway** (not “damaged”). Details: [docs/RELEASE.md](docs/RELEASE.md).
Paid Apple notarization is optional and not required.

## Quick start

**Requirements:** Node.js 20+, [pnpm](https://pnpm.io) 11.

```bash
git clone https://github.com/mchlrdev/orthodox-prayer-toolkit.git
cd orthodox-prayer-toolkit
pnpm install

pnpm test
pnpm --filter @orthodox-prayer-toolkit/core build

# The app (macOS; needs Rust and nsh 0.11, see docs/development.md)
cd native/app
PRAYER_TOOLKIT_LIBRARY=<a copy of examples/> sh scripts/locked.sh nsh run
```

`examples/` is a sample library for development (not a production corpus).

| Script | Purpose |
|--------|---------|
| `pnpm test` | Run all package tests |
| `pnpm typecheck` | TypeScript across the monorepo |
| `pnpm build` | Build all packages |
| `pnpm release` | Today's version → tag → push (CI builds installers) |

## Packages

| Path | Role |
|------|------|
| [`packages/core`](packages/core) | Schema, validate, flat/HTML/layout export, kind index, styles |
| [`native/app`](native/app) | The desktop app (nsh: TSX + Rust) |
| [`examples/`](examples) | Dev-only sample library |

## Library layout

```
my-prayer-library/
  manifest.json                      # optional collection meta
  .orthodox-prayer-toolkit/
    styles.json                      # kind-style overrides
    templates.json                   # kind templates for new prayers
  tropar-prokopios.json              # one prayer per file → {id}.json
```

- **Identity** = `id` (filename must be `{id}.json`)
- **Display titles** live on each language variant — there is no separate canonical title
- **Taxonomy** (`type`, `book`, `occasion`, …) lives in JSON fields, not folder paths

Details: [Prayer format](docs/prayer-format.md) · [Library](docs/library.md)

## Core API (sketch)

```ts
import {
  validate,
  exportVariant,
  exportHtml,
  exportLayoutRtf,
  exportLayoutDocx,
  indexKinds,
  resolveStyles,
} from "@orthodox-prayer-toolkit/core";

const result = validate(json);
if (result.ok) {
  const flat = exportVariant(result.prayer, { lang: "de", variant: "standard" });
}
```

Full surface: [Core API](docs/core-api.md)

## Documentation

| Doc | Audience |
|-----|----------|
| [Documentation hub](docs/README.md) | Everyone |
| [Overview & architecture](docs/overview.md) | Humans & agents |
| [Prayer format](docs/prayer-format.md) | Authors & integrators |
| [Development](docs/development.md) | Contributors |
| [Glossary](docs/glossary.md) | Shared vocabulary |
| [Releasing](docs/RELEASE.md) | Maintainers |
| [AGENTS.md](AGENTS.md) | Coding agents |

## Status

Early open-source release (`0.1.x`). The MVP editor and Core export surface are usable; signing/notarization and a production prayer corpus are intentionally out of this repository.

## License

[MIT](LICENSE) © Orthodox Prayer Toolkit contributors

### Third-party notices

- **Source Serif 4** (bundled in the editor) is licensed under the SIL Open Font License 1.1; license text at [native/app/ext/prayer-editor/fonts/OFL-SourceSerif4.txt](native/app/ext/prayer-editor/fonts/OFL-SourceSerif4.txt).
