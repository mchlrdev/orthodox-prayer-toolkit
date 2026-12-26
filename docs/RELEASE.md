# Releasing Orthodox Prayer Toolkit

Desktop builds (macOS DMG/ZIP, Windows NSIS, Linux AppImage) are produced by
GitHub Actions and published to **GitHub Releases**. Installed apps update
themselves via `electron-updater` against those releases. The native app has its
own steps: [Native app](#native-app-nativeapp-nsh).

## From your Mac (happy path)

1. Commit all work you want in the release. You must be on `main` with a
   **clean** working tree (`pnpm release` refuses otherwise).
2. Ideally wait until CI on `origin/main` is green for the previous push.
3. Ship:

```bash
pnpm release
```

That runs [bumpp](https://github.com/antfu-collective/bumpp): you pick **patch** /
**minor** / **major** (or type a version). It then:

- bumps `version` in the root and all workspace `package.json` files
- syncs `RELEASE_NOTES`: if the newest row is already the new version, leave
  its items; if it is still the previous version, prepend
  `{ version: newTag, items: [] }` so history is not overwritten (`--execute`)
- creates commit `chore: release vX.Y.Z` (`--all`, so the notes file is
  included, not just the bumped `package.json` files) and tag `vX.Y.Z`
- pushes `main` **and** the tag (`--push`)

Non-interactive (`--yes` is passed for you):

```bash
pnpm release -- patch
pnpm release -- minor
pnpm release -- major
```

4. The [Release workflow](../.github/workflows/release.yml) starts from the tag
   push, builds macOS / Windows / Linux, and uploads installers plus `latest*.yml`
   (needed for auto-update).

5. Confirm the release page lists:
   - macOS: `.dmg`, `.zip`, `latest-mac.yml`
   - Windows: `.exe` (NSIS), `latest.yml`
   - Linux: `.AppImage`, `latest-linux.yml`

`packages/app/package.json` `version` is what electron-builder embeds in the
installers; keep releasing via `pnpm release` so root / app / core stay in sync.

## What’s new notes

The app shows a **What’s new** history dialog after an update (Install and
Restart, then the new build launches). Same renderer in `pnpm dev` /
`pnpm dev:electron`, so you can try it there — those commands still do not
talk to the update feed.

Source of truth is one file shipped with the app:
[`packages/editor/src/releaseNotes.ts`](../packages/editor/src/releaseNotes.ts).

```ts
export type ReleaseNotesEntry = { version: string; items: string[] };
export const RELEASE_NOTES: ReleaseNotesEntry[] = [ /* newest first */ ];
```

Auto-open when `runningVersion` is nonempty **and** there is at least one
unseen entry: `lastSeen` is null, or the entry’s version is greater than
`lastSeen` by semver, **and** that version is ≤ `runningVersion`. Empty
`items` rows are skipped. Dismiss (Got it / overlay / Escape) stores
`lastSeenWhatsNew = runningVersion` in localStorage
(`orthodox-prayer-toolkit.whats-new`).

When open, the dialog lists **all** entries with version ≤ `runningVersion`
(newest first), not only the unseen slice. Title is “What’s new”; each
section is headed `vX.Y.Z`.

`runningVersion` comes from `getAppInfo()` (Electron `app.getVersion()`,
browser-dev Vite define). If that IPC fails the renderer falls back to the
newest seeded notes version. Do not read `__APP_VERSION__` at renderer
startup — the packaged renderer is built by
`packages/app/scripts/build-electron.mjs` (`configFile: false`), which is a
separate Vite config from `vite.config.ts`.

The newest `RELEASE_NOTES` row may equal the **current** package version or
be **ahead by one patch** (notes for the next tag, e.g. 0.3.5 while the
package is 0.3.4). `pnpm release` fails before bumping if the newest row is
behind the package, two rows share a version, or the file is unparseable.
After bumpp, if the newest row already matches the new package version its
items stay; if it still matches the previous package version, an empty
`{ version: newTag, items: [] }` row is prepended — older rows are never
overwritten.

### Before every push

This pass is a **push gate** (AGENTS.md non‑negotiable 7). A push of
user-visible UI or export work is not done until `releaseNotes.ts` matches
the push.

Review `releaseNotes.ts`:

- Prepend a new `{ version, items }` block for the **next** tag if that
  row is not there yet (one patch ahead of root `package.json`). Never
  delete older rows.
- Add or update short bullets on the newest row for **user-visible** UI /
  export changes in this push. Internal-only / test-only pushes may skip
  new bullets; still confirm the newest row is the next tag, not a
  shipped version.
- Keep each version’s list tiny. Short English fragments or imperatives;
  glossary terms (Block, Kind, Speaker, Word table); no marketing.
- GitHub Release body is not a substitute. In-app What’s new reads only
  this file.

Do not invent bullets for uncommitted WIP. No separate CHANGELOG.md — this
file is enough. A placeholder like “UI fixes and improvements” is not a
bullet: name the user-visible change, or leave `items` empty until there
is one.

### Local smoke test (macOS only)

```bash
pnpm install
pnpm dist:dir   # unpacked app under packages/app/release/
# or
pnpm dist       # DMG + ZIP locally (does not publish)
```

Unsigned local builds are fine for you; Gatekeeper will warn other users until
you enable signing (below).

## Auto-update behaviour

- Packaged apps check GitHub Releases a few seconds after launch and download
  updates in the background.
- When an update is ready, a dialog offers **Install and Restart** or **Later**
  (the native app calls the first **Restart now**, also in App settings).
  Later dismisses the prompt for this session only: the update is **not**
  installed on quit, and the next launch asks again.
  On **macOS** (unsigned / ad-hoc), Install and Restart does **not** use
  Squirrel.Mac — it unpacks the ZIP and replaces the `.app` after quit. That
  helper ships in the **running** app, so the first build that contains it must
  be installed from the DMG once; later updates can use the button.
- Menu: **Check for Updates…** (app menu on macOS) always shows a result
  (install prompt if a download is ready, up to date, or an error). An explicit
  menu check re-shows the install dialog even after Later in the same session.
  Startup checks stay silent on failure (offline, 404) so a launch is not blocked
  by a dialog — use the menu item or **App settings** to see the error.
- **App settings** always shows the installed version, whether an update is
  available, and a **Check for updates** button (plus **Install and Restart**
  when a download is ready). On Windows/Linux the in-window menu is hidden by
  default (Alt to show); **Help → Check for Updates…** is also there.
- Dev / `pnpm dev:electron` never talks to the update feed. Settings still
  shows the version and explains that checks run only in the installed app.

Update checks require a **public** GitHub repository (or a token for private
repos — not the default OSS setup).

## Open-source downloads (unsigned)

You can ship without certificates. Users download from:

`https://github.com/<owner>/<repo>/releases`

Expect OS warnings:

| Platform | What users see | Workaround |
|----------|----------------|------------|
| macOS | **“OrthodoxPrayerToolkit.app is damaged and can’t be opened”** (or similar) | Quarantine on unsigned GitHub downloads — see below |
| macOS | “App can’t be opened because… unidentified developer” | Right-click app → **Open** (once), or System Settings → Privacy & Security |
| Windows | SmartScreen “Windows protected your PC” | **More info** → **Run anyway** |
| Linux | Usually none for AppImage | `chmod +x` the AppImage |

### macOS Gatekeeper without paying Apple

On **Apple Silicon**, a completely **unsigned** Electron app often shows
**“is damaged”** with no Privacy & Security bypass. That is stricter than many
other DMGs you’ve used — those are usually Developer-ID–signed/notarized (or at
least ad-hoc signed).

This project’s Release workflow applies a **free ad-hoc signature** when no
`CSC_LINK` is set (`scripts/afterSign.cjs`). After the next release you should
see the normal warning and can use:

- Right-click → **Open**, or
- **System Settings → Privacy & Security → Open Anyway**

No Terminal / `xattr` required for that path. (Notarized “just works” still needs
the paid Apple Developer Program — optional, not required for OSS.)

If you still have an **old** unsigned install:

```bash
xattr -cr "/Applications/OrthodoxPrayerToolkit.app"
```

### macOS “damaged” on old builds only

Gatekeeper quarantine + missing signature on Apple Silicon. Fixed going forward
via ad-hoc signing in CI (above).

---

## Code signing & notarization (recommended)

Do this after the unsigned pipeline works. Order: **Apple first**, then Windows.
Linux AppImage is typically left unsigned (optional GPG later).

### 1. Apple Developer ID + notarize (~99 USD/year)

1. Enroll at [developer.apple.com](https://developer.apple.com/programs/).
2. In Certificates, Identifiers & Profiles create a
   **Developer ID Application** certificate (not Mac App Store).
3. Export it from Keychain Access as a `.p12` (set a strong password).
4. Create an **App Store Connect API key** (Users and Access → Keys → App Manager
   or Admin): download the `.p8`, note **Key ID** and **Issuer ID**.
5. Add GitHub Actions secrets (repo → Settings → Secrets and variables → Actions):

| Secret | Value |
|--------|--------|
| `MAC_CSC_LINK` | Base64 of the `.p12`, **or** raw file contents as electron-builder accepts for `CSC_LINK` (file path in CI is usually base64 — see below) |
| `MAC_CSC_KEY_PASSWORD` | Password for the `.p12` |
| `APPLE_API_KEY` | Full contents of `AuthKey_XXXX.p8` |
| `APPLE_API_KEY_ID` | Key ID |
| `APPLE_API_ISSUER` | Issuer UUID |
| `APPLE_TEAM_ID` | Optional Team ID |

Encode the certificate for GitHub:

```bash
base64 -i DeveloperID.p12 | pbcopy   # paste into MAC_CSC_LINK
```

`afterSign` hook [`packages/app/scripts/notarize.cjs`](../packages/app/scripts/notarize.cjs)
runs notarization when the Apple API secrets are present and skips otherwise.

Hardened Runtime entitlements live in
[`packages/app/build/entitlements.mac.plist`](../packages/app/build/entitlements.mac.plist).

### 2. Windows Authenticode

1. Buy an **OV** (or **EV**) code signing certificate from a CA (SSL.com, Sectigo,
   DigiCert, …). EV builds SmartScreen trust faster; OV works and reputation
   grows with downloads.
2. Alternative: [Azure Trusted Signing](https://learn.microsoft.com/en-us/azure/trusted-signing/)
   if you already use Azure (good for CI).
3. Export a `.pfx` / `.p12` and set:

| Secret | Value |
|--------|--------|
| `WIN_CSC_LINK` | Base64 of the `.pfx` |
| `WIN_CSC_KEY_PASSWORD` | PFX password |

```bash
# Git Bash / WSL / macOS with the pfx available:
base64 -i WindowsCodeSign.pfx | pbcopy
```

### Shared secret names

If you only ever sign one platform at a time, you may use `CSC_LINK` /
`CSC_KEY_PASSWORD` instead. The release workflow prefers
`MAC_*` / `WIN_*` and falls back to `CSC_*`.

### Verifying signed builds

- **macOS:** `spctl --assess --verbose --type execute "Orthodox Prayer Toolkit.app"`
  and check that notarization stapled (`xcrun stapler validate …`).
- **Windows:** Properties → Digital Signatures on the installer.

---

## Native app (`native/app`, nsh)

Everything above this section is the legacy Electron app. The native app is built and
published by hand from a Mac; no workflow builds it yet.

Installed native apps update themselves with nsh's updater: they read
`latest.json` and `latest.json.sig` from the GitHub release marked **latest**,
check the signature against the public key in `native/app/nsh.json`, and
download `Orthodox-Prayer-Toolkit-<version>-macos-<cpu>.tar.gz`. They look 5 s
after the start and every 4 hours. **Restart now** asks about unsaved changes
first; **Later** installs when the app quits. Code: `native/app/src/updates/`.

### Once

- `nsh` 0.11 and Rust. For Intel builds also
  `rustup target add x86_64-apple-darwin`.
- The update key, `~/.config/orthodox-prayer-toolkit/update-keys/release.secret`.
  **Back it up outside this Mac.** Without it no installed app can be updated;
  users would have to download a new app by hand. Never commit it.
- Optional, for no Gatekeeper warning: a Developer ID Application certificate in
  the keychain and a notary profile
  (`xcrun notarytool store-credentials <profile>`).

### Each release

1. Version and What's new as above. The script takes the version from the root
   `package.json`, and the manifest's notes from `releaseNotes.ts`.
2. In `native/app`:

```bash
sh scripts/package-macos.sh         # this Mac's processor
sh scripts/package-macos.sh x64     # Intel, into the same folder
```

   Signed ad hoc by default. With Developer ID and notarisation:

```bash
SIGN="Developer ID Application: …" NOTARY_PROFILE=<profile> sh scripts/package-macos.sh
```

3. Upload from `native/app/target/package/` to the GitHub release `v<version>`:
   the `.dmg`, `.zip` and `.tar.gz` of each processor, `latest.json` and
   `latest.json.sig`. `latest.json` lists every archive of that version that was
   in the folder.
4. From the previous version: **Check for Updates…** must offer the new one.

Rules:

- Every release marked latest must carry `latest.json` and its `.sig`.
  Otherwise native apps find nothing (silent at the start, an error from the
  menu).
- The `.dmg` and `.zip` names are the same as Electron's, so one release cannot
  hold both apps as built. `pnpm release` still pushes a tag that makes the
  Release workflow publish the Electron installers.
- `UPDATE_KEY` and `UPDATE_BASE_URL` override the key file and the download
  address (`scripts/update-manifest.mjs`).

Ad hoc signed, a first download needs **Open Anyway** once (see above). The
native app needs **macOS 14** or later (Electron: 11).

### Windows and Linux (never built)

Run `nsh package --target windows` / `--target linux` with
`--app-version <version>` on each system, copy the update archives into the
folder with the macOS ones, then run
`node scripts/update-manifest.mjs <version> <folder>` once for all.

### Moving Electron installs over (not set up)

A macOS Electron app from v0.1.9 on can replace itself with the native app: its
own install script takes the one `.app` in the downloaded zip. Tried by hand on a
copy of an old bundle: the native app ran under the old path, and its next own
update renamed the bundle to `Orthodox Prayer Toolkit.app`. What the release
would need:

- `latest-mac.yml` naming the native zip (`sha512`, `size`), in the same release
  as `latest.json`, and the Electron build of the Release workflow off for that
  tag.
- `minimumSystemVersion: "23.0.0"` in that file (the Darwin version of macOS 14).
  The script deletes the old app before anything tries the new one.
- One zip per processor: Intel Macs only take a name without `arm64`.
- Windows cannot move this way (Electron expects an installer `.exe`); Linux
  AppImage is unexplored.

Settings do not move by themselves (other app id, other storage). Proposal: one
last Electron release writes its `orthodox-prayer-toolkit.*` `localStorage`
keys to `settings-export.json` in its data folder; on a first start without
settings the native app reads that file and `trusted-libraries.json`. Agent
access has to be set up again (fixed port and key instead of the discovery
file). The native app has import, OCR and the print view; what still differs is
listed in the port's parity notes and needs checking before such an update.

---

## Repository URL

[`package.json` `repository.url`](../package.json) should match your real GitHub
owner/repo so electron-builder’s GitHub publisher and in-app “GitHub Releases”
links stay correct. In Actions, `GITHUB_REPOSITORY` is also used.

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| No `latest-mac.yml` on release | macOS job failed or didn’t publish |
| App never sees updates | Tag not semver `vX.Y.Z`, or version in app `package.json` ≥ release |
| `Cannot download …-mac.zip, status 404` | Installer filenames had spaces. GitHub stores them with dots (`Orthodox.Prayer.Toolkit-…`) while `latest-mac.yml` + electron-updater request hyphens (`Orthodox-Prayer-Toolkit-…`). `artifactName` in `electron-builder.yml` must stay space-free; the Release **build** job hyphenates names before upload (the publish job has no repo checkout). |
| **Install and Restart** does nothing (macOS) | Squirrel.Mac needs a Developer ID. Unsigned/ad-hoc builds install via a helper script in the running app — install that build from the DMG once. Check `/tmp/orthodox-prayer-toolkit-update.log` if a later button-click still fails. |
| macOS app much slower than `pnpm dev` | Intel (`-x64`) build on Apple Silicon runs under Rosetta. Check `file …/Contents/MacOS/OrthodoxPrayerToolkit`; install the `-arm64.dmg`. Auto-update already prefers the arm64 ZIP, so the next update also fixes it. |
| What’s new missing after update | Auto-open needs an unseen entry (`version > lastSeen` and ≤ running) with items. If still missing, check `RELEASE_NOTES` in the tagged file (`git show vX.Y.Z:packages/editor/src/releaseNotes.ts`). |
| macOS: `packages/app not a file` / empty CSC password | Empty `CSC_LINK` was exported — release workflow must `unset` empty signing env vars |
| Linux: `executableName` contains `@` | Missing `executableName` in electron-builder.yml (package name is scoped) |
| macOS/Windows: `422 already_exists` on release | Parallel jobs raced creating the same GitHub Release — builds use `--publish never`, one job uploads assets |
| Windows job hangs for hours | Old `ELECTRON=1 vite build` nested electron builds; packaging uses `scripts/build-electron.mjs` instead. Job `timeout-minutes` is 60. |
| macOS CI fails on signing | Missing `CSC_IDENTITY_AUTO_DISCOVERY=false` without cert — workflow sets this when secrets are empty |
| Notarize skipped | Missing `APPLE_API_*` secrets (expected for unsigned) |
| pnpm / electron-builder module not found | Repo uses `.npmrc` `shamefully-hoist=true` for packaging |
