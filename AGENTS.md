# AGENTS.md

Guidance for coding agents (and humans pairing with them) working in **orthodox-prayer-toolkit**.

## What this repo is

Standalone toolkit: multilingual liturgical **prayer JSON** + **Core** library + **local-first desktop editor**. Not a CMS, not Ortho Wiki itself, not a production corpus.

- **The product is the native app**, `native/app` (TSX and Rust on [nsh](https://github.com/longbridge/nsh) 0.11). New features and fixes go there.
- The old Electron app is gone. UI-free editor logic stays in `packages/editor`.
- Build leftovers of the old app are archived, untracked, in `.scratch/archive/old-app/`. Leave them there; no need to ask about them.

## Read first

| Priority | Doc |
|----------|-----|
| 1 | [docs/overview.md](docs/overview.md) |
| 2 | [docs/glossary.md](docs/glossary.md) — use these terms |
| 3 | [docs/prayer-format.md](docs/prayer-format.md) + `packages/core/schema/prayer.schema.json` |
| 4 | [docs/core-api.md](docs/core-api.md) |
| 5 | [docs/development.md](docs/development.md) |
| 6 | [docs/import-and-assistant.md](docs/import-and-assistant.md) |
| 7 | [docs/drafts-and-undo.md](docs/drafts-and-undo.md) |
| Product decisions | [docs/prayer-framework.md](docs/prayer-framework.md) |

Root [README.md](README.md) is the human landing page. Do not treat `.scratch/` as published truth (it is gitignored / local).

## Non‑negotiables

1. **Business logic in Core** — validate, export, kind index, style resolve, library id helpers. App = I/O + UI over Core.
2. **Schema is law** — if docs and schema disagree, fix docs or update schema + tests together.
3. **Content ≠ design** — no fonts/colors in prayer JSON; use kind styles.
4. **No empty translation keys** — missing variant = omit entry.
5. **Id ↔ filename** — `{id}.json`; never silently overwrite on id collision.
6. **Vocabulary** — Library, Block, Kind, Variant, Session draft (see glossary). Avoid “vault”, “buffer”, “cwd” for those concepts.
7. **What’s new on push** — before every `git push` of user-visible UI or export work, update [`packages/editor/src/releaseNotes.ts`](packages/editor/src/releaseNotes.ts) using [docs/RELEASE.md](docs/RELEASE.md) → What’s new notes. The newest row is `next` (add it on top if the last release took it; `pnpm release` names it). Put a short English line for each user-visible change under its `new`, `better` or `fixed`; at most 5, 5 and 4 per release, the most noticeable ones. Older rows stay.

## Where to change what

| Change | The place |
|--------|-----------|
| Prayer shape / validation | `packages/core/schema`, `validate.ts`, types + Vitest (`pnpm --filter …/core gen` rebuilds the validator) |
| Flat / HTML / layout export | `packages/core/src/export*.ts`, `layoutModel.ts` |
| Kind / style helpers | `packages/core/src/indexKinds.ts`, `resolveStyles.ts`, `validateStyles.ts` |
| Draft safety, conflicts and Undo rules | [Drafts and Undo](docs/drafts-and-undo.md) |
| Assistant wording, targets, operations and sorting | [Import and Assistant](docs/import-and-assistant.md) |
| Session: open, save, delete, conflicts, undo | `packages/editor/src/session/`, `usePrayerSession.ts` |
| Creating a Prayer file | `createPrayerFile` never overwrites an existing file |
| Saving an existing Prayer's text or layout | `session/savePrayers.ts` applies the conflict rule in `session/conflict.ts` |
| Recovery copies after a crash | `native/app/src/recovery/`, `ext/toolkit-native/src/recovery.rs` |
| Edits of Blocks, find and replace, catalog, prefs | `packages/editor/src/{prayerEdit,findReplace,catalog}/`, `*Prefs.ts` |
| What an app must do for the editor (files, dialogs) | `packages/editor/src/host.ts`, then `native/app/src/platform/api.ts` |
| Screens, dialogs, menus | `native/app/src/{features,ui,app}/` |
| Motion (speeds, springs, what moves) | `native/app/src/ui/motion.ts`; no durations elsewhere |
| Editor text surface (typing, caret, drawing) | `native/app/ext/prayer-editor/` (Rust); its TSX side `native/app/src/editor/` |
| Native print view | pages `native/app/ext/prayer-editor/src/print/`; toolbar and pane `native/app/src/print/` |
| Typesetting of the surface | `native/crates/prayer-typeset/` |
| PDF of the native print | `native/crates/prayer-pdf/`; its input is Core's `printStyle.ts` |
| Files, watching, system fonts | `native/app/ext/toolkit-native/` |
| Import: rules; screens | `packages/import/`; `native/app/src/import/` |
| Import: file reading, model, downloads (helper programs) | `native/import/`, extension `native/app/ext/toolkit-import/` |
| Agent access: tools and protocol | `packages/agent/`; server `native/app/ext/agent-server/`, app side `native/app/src/agent/` |
| Updates | `native/app/src/updates/` |
| Release / signing | `docs/RELEASE.md`, `.github/workflows/release.yml`, `scripts/{release,check-release}.mjs`, `native/app/scripts/package-{macos.sh,desktop.mjs}`; print fonts `native/fonts/print/` |
| Libraries taken over from the old app | `packages/editor/src/settingsTakeover.ts`, `native/app/src/platform/takeover.ts` |
| Third-party licences | `node native/app/scripts/gen-notices.mjs` |
| What’s new notes | `packages/editor/src/releaseNotes.ts` (non‑negotiable 7) |

## Verify before finishing

In `native/app`, one command (macOS):

```bash
sh tests/all.sh                  # every check, without the pictures
sh tests/all.sh full             # before a release, and when screens changed: pictures too, the scan downloads anew
sh tests/all.sh check headless   # only the parts named
sh tests/all.sh failed           # after a red run: only what failed, not everything again
```

A full run takes about 17 minutes. Start it as a background task and wait for its notification; do not poll it with `sleep` loops. A failed part names its tests as soon as it ends, so fixing can start then.

It runs what does not disturb each other side by side, holds the display awake, prints the time and result of each part and exits non-zero if one failed (logs: `target/all-logs/`). While working, run the test file you change; before finishing, the parts for what you changed:

| Changed | Parts |
|---------|-------|
| Core, `packages/editor`, `packages/agent`, `packages/import` | `repo check headless`, and the rows below for what uses it |
| Screens, dialogs, menus (TSX) | `check headless` |
| Saving, conflicts, deleting, files | `repo check headless errors` |
| Recovery copies, restore, Undo of a restore | `repo check headless recovery crash` |
| Text surface, print pages (Rust), Import preview's editor | `check rust mac input` |
| Import: reading, model, scan | `check headless model scan` |
| Motion, hover highlight | `check motion` |
| Agent access | `repo check headless e2e` |
| Any Rust crate | `rust`, and the rows above for what it serves |
| Look of a screen | `shots` (pictures to look at), before finishing `full` |

Run the app: `PRAYER_TOOLKIT_LIBRARY="$TMPDIR/lib" sh scripts/locked.sh nsh run`. Package: `sh scripts/package-macos.sh`.

**Push gate:** if this work is going to `git push` and includes user-visible UI or export changes, `packages/editor/src/releaseNotes.ts` newest `version` is `next` and that row’s `new` / `better` / `fixed` name those changes (within the limits of rule 7). Done = that file matches the push; older rows unchanged.

## nsh: what to know before touching `native/app`

- **Lock.** `nsh check/test/run/package` rewrite `.nsh/`: always `sh scripts/locked.sh nsh …`, one at a time. It also prepares the patched nsh crate (development.md).
- **Not a browser, not Node.** No DOM; `src/platform/globals.ts` provides the few globals the shared code uses, `src/platform/react.ts` the React hooks. Shared code must run here and in the package tests (Node, jsdom).
- **`capabilities` in `nsh.json` are enforced** in tests and packages (files, dialogs, URLs, environment variables). Dialog and filter mistakes only show in a package.
- **`path.sep` is `undefined`** at run time.
- **Tests** work on throwaway Libraries under `target/`. Never point anything at a real Library.

The full list of traps is in [development.md](docs/development.md#nsh-traps).

## Out of scope unless asked

- Shipping a production prayer corpus into this repo
- WordPress / wiki coupling
- Cloud sync / multi-user backend
- CLI (not in product MVP)
- Rewriting product decisions without updating `docs/prayer-framework.md`

## Dual audience

Write code and short comments for maintainers; put lasting explanations in `docs/`. Prefer updating docs when behaviour or schema changes — agents and humans both rely on them.
