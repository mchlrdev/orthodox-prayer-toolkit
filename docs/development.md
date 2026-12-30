# Development

How to work on this repository as a contributor or agent.

## Prerequisites

- **Node.js** ≥ 20 (CI uses 22)
- **pnpm** 11.15.x (`packageManager` field in root `package.json`)
- **Rust** ([rustup](https://rustup.rs)) for the native app, the print engine and the [typesetting kernel](typeset-kernel.md)
- **nsh** 0.11.0 for the native app (the version `scripts/prepare-nsh.mjs` patches)

```bash
git clone https://github.com/mchlrdev/orthodox-prayer-toolkit.git
cd orthodox-prayer-toolkit
pnpm install
```

If pnpm asks to approve native builds (Electron / esbuild), allow them for local Electron work.

## Native app

In `native/app`. Every `nsh` command goes through `scripts/locked.sh`: they all rewrite `.nsh/`, so only one may run at a time. The exception is `tests/all.sh`, which holds the lock for its whole run and runs two lanes under it (below).

| Command | What it does |
|---------|----------------|
| `PRAYER_TOOLKIT_LIBRARY=<folder> sh scripts/locked.sh nsh run` | Run the app on a Library (use a copy) |
| `sh scripts/locked.sh nsh check .` | Type check |
| `sh scripts/locked.sh nsh test <files>` | Headless tests; `--target macos --headless` where the text surface needs real input |
| `PRAYER_TOOLKIT_REAL_INPUT=1 sh scripts/locked.sh nsh test tests/print-typing.test.tsx --target macos --headless` | Typing on the print pages |
| `sh scripts/locked.sh nsh test tests/motion.test.tsx --target macos --headless` | Motion, on a held clock |
| `sh tests/all.sh [parts]` | Every check without the pictures, or the parts named, with one summary. Which part for which change: [AGENTS.md](../AGENTS.md#verify-before-finishing) |
| `sh tests/all.sh full` | Before a release, and when screens changed: the pictures too, and the scan test downloads its language pack anew |
| `sh tests/errors.sh`, `sh tests/shots.sh` | Unwritable Libraries; screenshots |
| `sh tests/recovery.sh` | Recovery copies, with real crashes (macOS host, headless); `… app` without the crashes, `… crash` only them |
| `sh scripts/package-macos.sh` | `.app`, dmg and the update files in `target/package` ([RELEASE.md](RELEASE.md)) |

### How the whole run goes

`sh tests/all.sh` runs `check` and `repo` alone, then two lanes side by side, then `crash`, `motion` and `shots` alone, as those time what happens.

| Lane | Parts, one after another |
|---|---|
| Headless runner | `rust`, `headless`, `errors`, `recovery`, `model`, `scan` |
| macOS host | `e2e`, `mac`, `input` |

What keeps them apart: each test has a Library and settings of its own; only the macOS-host lane has windows, the platform's input and the system clipboard; only `e2e` uses the agent's port. Before the lanes start, both hosts are built, so they never compile at once. A new part goes into the lane of the host it needs; one that shares a folder, port or the clipboard with the other lane goes into that lane or runs alone.

`nsh test` itself runs headless test files side by side, but takes one file at a time with `--target macos`, and the tests of a file always run one after another.

After a red run, `sh tests/all.sh failed` repeats the parts that failed, and in the parts that are one `nsh test` only the failed tests. It is not a full check: run everything once more before a release.

In `all.sh`, a failed test is tried once more. One that passes then is listed at the end of the run as flaky; fix it if it comes back.
| `node scripts/gen-notices.mjs` | The third-party licences the app ships with, and `runner.Cargo.lock` (commit both). CI checks them: run it after changing a dependency |
| `cargo test` | In `native/` and in each `native/app/ext/*` (each is its own workspace) |

Builds are large: `export CARGO_TARGET_DIR=$PWD/target CARGO_BUILD_JOBS=4`.

### Import

The rules are TypeScript in `packages/import`, shared with Electron. Reading foreign files and running the Built-in model happen in two helper programs (`native/import`: `prayer-reader`, `prayer-model`), so a hostile file or a crashing model cannot take the app down. `ext/toolkit-import` starts them and holds the downloads; the screens are in `src/import`.

Every job is answered exactly once, and every wait ends when it is cancelled: the model helper answers a job also when it was cancelled before it began, the app's wait does not depend on it (`decisionRuntime.ts`), a reader job's process is killed, and a download is taken on before its thread starts (`Store::begin`). The stand-in helper of the tests goes silent or dies on the words SILENT and CRASH.

The boxes on a PDF page use the `page-*` colours of `theme.json`, the same in both themes: the page is white.

See [Import and Assistant](import-and-assistant.md) for source files, review, sorting and saving.

Build the helpers before import works or its tests pass (a workspace and target of their own; needs `cmake`):

```bash
cargo build --release --manifest-path native/import/Cargo.toml -p prayer-reader -p prayer-model
# target: CARGO_TARGET_DIR=native/target-import
```

The app looks for them beside its own program (a package); debug builds also in `native/target-import/release`, a release build (`--release`) needs `PRAYER_TOOLKIT_HELPERS`.

| Command (in `native/app`) | What it does |
|---------|----------------|
| `sh scripts/locked.sh nsh test tests/import.test.tsx` | Every source kind, saving, the open draft's safety. No model, no network |
| `sh tests/model.sh` | Sorting, chat and confirm card with a stand-in helper instead of the model |
| `sh tests/real-model.sh <model.gguf>` | The same with the real weights: times and answers, nothing beside it (run by hand; [measured](built-in-model.md#native-app-on-a-real-model)) |
| `sh tests/scan.sh` | A scanned page; the German language pack (1.3 MB) is downloaded once and kept in `target/scan-data` |
| `sh scripts/locked.sh nsh test tests/import-editor.test.tsx --target macos --headless` | The preview's menus, bar and keys (macOS input; run by hand) |
| `PRAYER_TOOLKIT_REAL_INPUT=1 sh scripts/locked.sh nsh test tests/import-offer.test.tsx --target macos --headless` | "N more like this", "All N like it" for speakers, find in a draft (macOS input) |

`PRAYER_TOOLKIT_DATA` moves the folder for downloads, `PRAYER_TOOLKIT_HELPERS` the helpers, `PRAYER_TOOLKIT_SEED` the folder of another app's downloads (macOS clones a matching model from the Electron app's folder instead of downloading it again; it is only read).

These and `PRAYER_TOOLKIT_TRASH` are read through `native/crates/prayer-env`, which ignores them in a macOS package (a program inside `.app/Contents/`). A package also names no folder of the machine that built it: `package-macos.sh` renames them for rustc and clang and fails if one is left.

**Open:** the helpers are sandboxed on macOS only (`native/import/confine`). On Windows and Linux they run with the user's rights: close this before those packages ship.

### Motion

All speeds are in `native/app/src/ui/motion.ts`: opacity, colour and transform only; nothing on typing, scrolling, page layout or shortcuts. nsh drops them when macOS asks for Reduce Motion. Menus, popovers and select lists have no entrance or exit. Tooltips stay plain views: nsh's `Tooltip` per button cost the print view 12 ms. In tests, `open`'s `reducedMotion: true` reaches popup states, `createMotion` and shared elements, but not style transitions or layout animations (those read the system setting).

**The hover highlight glides** (`src/ui/GlideHover.tsx`): one per list, drawn inside the row it is on, moved by nsh as a shared element, so it needs no measuring and scrolls with its row. Rows have no `hover:` or `focus:` fill of their own, a chosen row takes no part, and in menus the highlight is the focus (arrow keys move it at once). A new list gets `createGlide()`, `{...glide.row(id)}` (or `item(id)` in a menu) and `<GlideFill>` as the row's first child. Select lists keep a plain highlight: nsh draws their rows and does not move a shared element between them. The text surface has its own plate (`ext/prayer-editor/src/plate.rs`): one view clipped to the hovered row, which travels by a style transition. The native print pages mark no Block.

A menu now and then does not open in macOS UI tests (nothing to 9 of 100 presses, run by run, with the disk full and memory swapping at the worst; `onOpenChange` arrives, the entries do not show; cause not found).

### Drafts, recovery and Undo

See [Drafts and Undo](drafts-and-undo.md) for field commits, recovery copies, history, file conflicts and tests.

### nsh traps

Found in nsh 0.11.0 on macOS; check them again after an upgrade.

- `path.sep` is typed as a string and is `undefined` at run time.
- Without `capabilities` in `nsh.json`, `fs` cannot write; list what the app does, including `picker` and `openUrl`. A dialog filter of `*` refuses the whole dialog.
- A second `<Window>` takes neither title nor size from `nsh.json`.
- A `Dialog`'s `animation` changed while it closes has no effect: it goes as it came.
- A `Toast` keeps its own `translate` for the swipe: a translate class on it does nothing. Slide a view inside it (`src/ui/Feedback.tsx`).
- A right click reaches only the innermost listener: menus at a point are the app's own (`src/ui/Menu.tsx`).
- A single-line field loses focus on Enter unless `submitBehavior="submit"`.
- `backdrop-blur` turns flat grey on macOS; the app blurs the content itself.
- `"singleInstance": true` in `nsh.json` keeps two running apps from overwriting each other's settings. Only packaged Windows and Linux apps act on it (a second launch brings the first forward); macOS does that itself, and `nsh run` and tests are not affected.
- The first menu item with `role: "close"`, `minimize` or `zoom` makes its menu the Window menu.
- Writing a signal inside an effect warns. A value that follows another and can also be set is a `linkedSignal` (`ui/draftField.ts`); else write in `queueMicrotask`.
- `fetch("asset:/…")` of a file only listed under `assets` never settles in `nsh run`: import it instead (`import url from "./file.txt?url"`).
- Tests: `app.type` appends; the test's own `fetch` is bound by `capabilities.network`; `modules` fakes run headless only; native modules work in `--target` runs only through the app.
- macOS dead keys without a letter (German ´ ^ `, Greek polytonic) do not reach custom views; `ext/prayer-editor/src/dead_keys.rs` handles them.

## Monorepo scripts

| Command | What it does |
|---------|----------------|
| `pnpm dev` | Vite app (browser) — http://localhost:5173 |
| `pnpm dev:electron` | Same UI in Electron |
| `pnpm test` | Vitest in all packages |
| `pnpm typecheck` | `tsc --noEmit` across packages |
| `pnpm build` | Build all packages |
| `pnpm --filter @orthodox-prayer-toolkit/core build` | Core dist (needed before app typecheck in clean clones) |
| `pnpm dist:dir` | Unpacked macOS app under `packages/app/release/` |
| `pnpm --filter @orthodox-prayer-toolkit/typeset build:addon` | Print engine (Typst addon); needs Rust — see [print-view.md](print-view.md) |
| `pnpm release` | Today's version + tag + push (see [RELEASE.md](RELEASE.md)) |

## Package responsibilities

| Package | Owns |
|---------|------|
| `packages/core` | Schema, validation, exports, kind/style/library helpers — **all business rules** |
| `packages/editor` | The editor without a UI: session, Prayer edits, catalog, find and replace, prefs, release notes, and the **host** interface each app implements |
| `native/app` | The app: screens (TSX), text surface and files (Rust), updates, Agent access |
| `packages/app` | Legacy Electron app: main/preload, React UI, browser FS bridge |
| `packages/agent` | [Agent access](agent-access.md): MCP protocol and tools (pure TypeScript; runs in the app and in Vitest) |
| `packages/typeset` | Print engine: Typst as a native Node addon (Rust), print fonts, PDF/X finishing |
| `native/crates` | Rust workspace of the [typesetting kernel](typeset-kernel.md) and its PDF writer |

Rule of thumb: if a behaviour should be true without a UI, implement and test it in Core.

## Workflow tips

1. Build Core after pulling if `packages/core/dist` is missing — Electron resolves the workspace package via dist (the native app reads its source). `packages/editor` is read as source by both.
2. Dev loads `examples/` automatically.
3. Prefer Core unit tests with JSON fixtures for format/export changes.
4. Keep the app thin: session/draft UI over Core APIs.
5. Performance: see [performance.md](performance.md) for the 300-Block test prayer (`node scripts/perf-fixture.mjs`), the measurement setup, and the editor rules that keep rows memoized.

### Electron `ENOENT` / incomplete `.app` (macOS)

On some Node versions (notably **26**), electron’s `extract-zip` can leave a truncated `Electron.app` (stub binary only, no `Frameworks` / `Info.plist`). `pnpm dev:electron` then fails with `spawn …/Electron ENOENT` or a broken Dock app.

`packages/app` postinstall / `dev:electron` run `ensure-electron.mjs`, which re-extracts the cached zip with `ditto` when the bundle looks incomplete. Manual recovery:

```bash
rm -rf ~/Library/Caches/electron
pnpm install
# or, with a cached zip already present:
# ditto -x -k ~/Library/Caches/electron/*/electron-v*-darwin-*.zip \
#   node_modules/.pnpm/electron@*/node_modules/electron/dist
```

Prefer Node **20** or **22** (see Prerequisites) for day-to-day Electron work.

## The patched nsh crate (`native/app`)

nsh is built from crates.io sources, so one of its crates carries a patch of ours: [`native/patches/nsh-platform-macos-0.11.0.patch`](../native/patches/nsh-platform-macos-0.11.0.patch). It makes two changes, both for scrolling the text surface:

1. **Frame rate.** Without it, a 120 Hz Mac often shows only 60 frames a second while scrolling: nsh's display link runs at 120 Hz, but the window server is never told that rate. The patch keeps a 1×1 layer animating at the link's rate for as long as the link runs.
2. **Drawing ahead.** nsh draws a view when it first comes into sight, so a row's text is drawn in the frame it appears in. A view whose `testID` starts with `ahead:` is drawn out of sight too. The text surface marks its row canvases so and, once a frame is up, mounts rows up to one screen beyond the viewport (`ext/prayer-editor/src/view.rs`, `AHEAD_STEP`). Frames that stand while scrolling lorem-300 went from about 20 to 16 % in the gesture and 8 to 4 % in the glide, for 12–18 MB more memory.
3. **Scrolling follows the pointer.** nsh keeps a scroll on the view it began in until the wheel pauses for 200 ms, so a mouse moved from a sidebar to the text went on scrolling the sidebar. With the patch it moves to another scroll view as soon as the pointer is over it; over something that floats and does not scroll (the bar above a Block) it stays.

- [`native/app/.cargo/config.toml`](../native/app/.cargo/config.toml) points cargo at the patched copy in `native/app/target/patched/`.
- `native/app/scripts/prepare-nsh.mjs` makes that copy from the registry source. `scripts/locked.sh` runs it before each command (`package-macos.sh` goes through it). On a fresh checkout, run it once before calling `nsh` or `cargo` directly.
- It stops with an error when the installed nsh is another version or the patch no longer applies. Cargo alone would only warn and build without the patch.
- The same script seeds `.nsh/rust/Cargo.lock` from `native/app/runner.Cargo.lock` when there is none: nsh would otherwise resolve the app's crates anew on every fresh checkout, and the licence notices would not match.
- After an nsh upgrade, measure scrolling with the new version before porting the patch: drop each change nsh makes itself; without any, drop patch, script and config.

## CI

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) on `main` / PRs, job `check`:

1. `pnpm install --frozen-lockfile`
2. Rust toolchain + print engine addon (`build:addon`)
3. Build Core
4. Typecheck
5. Test
6. Build packages + Electron bundles (no publish)

Jobs `native-rust` and `native-app` check the native app: clippy and tests of every Rust workspace (`native`, `native/import`, the extensions), type check and the headless tests.

Release builds: [RELEASE.md](RELEASE.md) and `.github/workflows/release.yml`.

## Project conventions

- **Domain vocabulary:** [glossary.md](glossary.md) — use those terms in UI copy and code comments.
- **Product decisions:** [prayer-framework.md](prayer-framework.md)
- **Format truth:** schema + [prayer-format.md](prayer-format.md)
- **Agents:** [../AGENTS.md](../AGENTS.md)

## Bundled font

The editor ships **Source Serif 4**, the prayer font it already used (variable `wght` + `opsz`, upright + italic WOFF2, converted from google/fonts without other changes), in `packages/app/src/assets/fonts/`, declared via `@font-face` in `styles.css`. Prayer text then looks the same whether or not the font is installed. Characters it lacks (some Church Slavonic letters and marks) fall back to system fonts as before. The packaged renderer builds with `base: "./"`, so the font resolves from `file://`.

## What not to commit

- Secrets / `.env*`
- `node_modules`, build outputs (`dist`, `release`, installers)
- Local `.scratch/` (gitignored) — personal specs/tickets stay local unless explicitly published into `docs/`

## License

Contributions are under the same [MIT](../LICENSE) license as the project.

Third-party: the bundled Source Serif 4 font is under SIL OFL 1.1 (see the root README).
