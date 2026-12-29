# Releasing Orthodox Prayer Toolkit

One command, one tag. The [Release workflow](../.github/workflows/release.yml)
builds and publishes everything to **GitHub Releases**.

## Release

On `main`, with a clean tree, CI green:

```bash
pnpm release
```

The version is the day of the release, `YEAR.MMDD.BUILD` without leading
zeros: `2026.1229.1`, a second release that day `2026.1229.2`, 5 January 2027
`2027.105.1`. It is higher than every `0.x` one, and the app shows it as
`29.12.2026` or `29.12.2026 (2)`.

It checks What's new and that the repository has the `NATIVE_UPDATE_KEY`
secret, takes the next version from the date and the tags, sets it in every
`package.json` and `native/app/nsh.json`, commits, tags `vYEAR.MMDD.BUILD` and
pushes. Then watch the run under Actions.

| Job | Builds | If it fails |
|-----|--------|-------------|
| `electron` (mac, win, linux) | The last Electron app and its `latest*.yml` | Nothing is published |
| `native-mac` | Native app, Apple silicon and Intel | Nothing is published |
| `native-desktop` (win, linux) | Native app for Windows and Linux | Released without it; the run is red |
| `publish` | Signs `latest.json`, checks the files (`scripts/check-release.mjs`), publishes | Nothing is published |

The release stays a draft until every file is uploaded. A failed run can be
re-run from Actions. For a rehearsal, set the repository variable
`RELEASE_DRAFT=true`: the release then stays a draft.

## What a release holds

| Who | Files |
|-----|-------|
| Native, macOS | `Orthodox-Prayer-Toolkit-Native-<v>-<arm64\|x64>.dmg`, `…-macos-<aarch64\|x86_64>.tar.gz` |
| Native, Windows | `…-Native-<v>-windows-x86_64-setup.exe`, `.zip` |
| Native, Linux | `…-Native-<v>-linux-x86_64.tar.gz` |
| Native updates | `latest.json`, `latest.json.sig` |
| Electron | `Orthodox-Prayer-Toolkit-<v>-<arch>.dmg` / `.zip`, `…-Setup-<v>.exe`, `.AppImage`, `latest-mac.yml`, `latest.yml`, `latest-linux.yml` |

**Every release keeps carrying the Electron files**, so someone who skipped
versions still reaches an Electron app that can move them over. Every release
marked latest must carry `latest.json` and its `.sig`.

## The move from the Electron app

The Electron app (`packages/app/electron/nativeMove/`) reads `latest.json` from
the latest release, checks its signature with the key in `native/app/nsh.json`
and the download's size and SHA-256, and offers "A completely new app":
**Install now** / **Later** / **Download page**. It says nothing while the
release has no build for that computer. Unsaved changes are asked about first.

| System | What Install does |
|--------|-------------------|
| macOS 14+ | Replaces the app. The old one goes to the Trash, and comes back if the new one cannot be copied, moved, opened or stays not running. Log: `native-move/install.log` in the old app's data folder. |
| Older macOS | Says once that the new app needs macOS 14; keeps updating as before |
| Windows | Runs the installer into `Programs\Orthodox Prayer Toolkit Native`, beside the old app, and starts it. The old app's shortcuts are named "(old)". |
| Linux | Unpacks to `~/.local/opt/orthodox-prayer-toolkit`, adds a menu entry, starts it; refused if `ldd` misses a library. The AppImage stays. |

**Taken over:** the Electron app writes `settings-export.json` into its data
folder; the native app reads it on a first start without settings of its own
(recent and trusted Libraries, appearance, export and view settings;
`packages/editor/src/settingsTakeover.ts`). Without the file it takes
`trusted-libraries.json`. Agent access has to be turned on again. On macOS the
downloaded model is copied over too.

## Native updates

Installed native apps use nsh's updater: `latest.json` of the latest release,
signature checked, then this computer's archive. They look 5 s after the start
and every 4 hours. **Restart now** asks about unsaved changes; **Later**
installs on quit. Code: `native/app/src/updates/`.

The signing key is the repository secret `NATIVE_UPDATE_KEY` (the content of the
`release.secret` that belongs to the public key in `nsh.json`). **Keep a copy
outside this Mac and GitHub.** Without it no installed app can be updated.

## Building by hand

In `native/app`: `sh scripts/package-macos.sh [arm64|x64]` (needs about 6 GB and
`rustup target add x86_64-apple-darwin` for Intel), on Windows or Linux
`node scripts/package-desktop.mjs`. Output in `target/package`.
`SKIP_MANIFEST=1` builds without the signing key. To sign by hand:
`UPDATE_KEY=<file> node scripts/update-manifest.mjs <version> <folder>`.

## What’s new notes

The app shows a **What’s new** history dialog after an update (Install and
Restart, then the new build launches). Same renderer in `pnpm dev` /
`pnpm dev:electron`, so you can try it there — those commands still do not
talk to the update feed.

Source of truth is one file shipped with the app:
[`packages/editor/src/releaseNotes.ts`](../packages/editor/src/releaseNotes.ts).

```ts
export type ReleaseNotesEntry = {
  version: string;
  new?: string[];
  better?: string[];
  fixed?: string[];
  items?: string[]; // releases before the native app, flat; not used for new ones
};
export const RELEASE_NOTES: ReleaseNotesEntry[] = [ /* newest first */ ];
```

Auto-open when `runningVersion` is nonempty **and** there is at least one
unseen entry: `lastSeen` is null, or the entry’s version is greater than
`lastSeen` by semver, **and** that version is ≤ `runningVersion`. Rows without
notes are skipped. Dismiss (Got it / close / Escape) stores
`lastSeenWhatsNew = runningVersion` in localStorage
(`orthodox-prayer-toolkit.whats-new`).

The dialog holds **all** entries with version ≤ `runningVersion`, newest first.
The unseen ones are open (only the newest if `lastSeen` is null); the older ones
are rows that open in place. Each release is headed with its date (`0.x` ones
with `vX.Y.Z`), its notes under “New”, “Better” and “Fixed”; an empty group is
not shown. The Electron app shows every release open. The update manifest
(`latest.json`) carries the released row with the same headings.

`runningVersion` comes from `getAppInfo()` (Electron `app.getVersion()`,
browser-dev Vite define). If that IPC fails the renderer falls back to the
newest seeded notes version. Do not read `__APP_VERSION__` at renderer
startup — the packaged renderer is built by
`packages/app/scripts/build-electron.mjs` (`configFile: false`), which is a
separate Vite config from `vite.config.ts`.

The newest row is `next`: the notes of the release to come, which has no number
yet. The app does not show it. `pnpm release` names it after the version it
releases (without one it adds an empty row) and fails before that if two rows
share a version, `next` is not on top or the file is unparseable.

### Before every push

This pass is a **push gate** (AGENTS.md non‑negotiable 7). A push of
user-visible UI or export work is not done until `releaseNotes.ts` matches
the push.

Review `releaseNotes.ts`:

- Prepend a `{ version: "next" }` block if it is not there yet.
  Never delete older rows.
- Put each **user-visible** UI / export change of this push under `new`,
  `better` or `fixed` of the newest row. Internal-only / test-only pushes may
  skip this. A fault in something that is itself unreleased needs no line.
- Write for people who use the app: short lines, the most noticeable first, at
  most 5 `new`, 5 `better` and 4 `fixed` per release. When a group is full,
  merge or drop the least noticeable line.
- Short plain English; glossary terms (Block, Kind, Speaker, Word table); no
  marketing.
- GitHub Release body is not a substitute. In-app What’s new reads only
  this file.

Do not invent lines for uncommitted WIP. No separate CHANGELOG.md — this
file is enough. A placeholder like “UI fixes and improvements” is not a
line: name the user-visible change, or leave the groups out until there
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

## Electron updates

The last Electron app still updates itself from `latest*.yml` (packaged builds
only). On macOS it swaps its own `.app` after quit, since Squirrel.Mac needs a
Developer ID. It starts the move offer before the update check.

## Downloads without certificates

| Platform | Warning | Way through |
|----------|---------|-------------|
| macOS | Unidentified developer (ad-hoc signed) | System Settings → Privacy & Security → **Open Anyway** |
| Windows | SmartScreen | **More info** → **Run anyway** |
| Linux | none | `chmod +x` the AppImage |

A move from inside the old app downloads without quarantine, so it shows none.

## Code signing & notarization (optional)

These secrets sign the **Electron** files only; the workflow signs the native
Mac app ad hoc (to sign it too, the runner needs the certificate in a keychain
and `SIGN` / `NOTARY_PROFILE` for `package-macos.sh`; not built). Order: **Apple first**, then Windows.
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

## Repository URL

[`package.json` `repository.url`](../package.json) should match your real GitHub
owner/repo so electron-builder’s GitHub publisher and in-app “GitHub Releases”
links stay correct. In Actions, `GITHUB_REPOSITORY` is also used.

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| `publish` says the manifest's signature is wrong | `NATIVE_UPDATE_KEY` is not the secret of `nsh.json`'s public key |
| `check-release: … is missing` | That job's upload lacks the file |
| Native apps find no update | The latest release has no `latest.json` for their platform |
| Electron apps never see updates | Tag not `vX.Y.Z`, or a `latest*.yml` missing |
| `Cannot download …-mac.zip, status 404` | Electron file names with spaces; `artifactName` in `electron-builder.yml` must stay space-free |
| macOS/Windows: `packaging/signing` fails on an empty `CSC_LINK` | The workflow unsets empty signing variables; keep that |
| What's new missing after update | No unseen row with notes in `releaseNotes.ts` of the tagged commit |
