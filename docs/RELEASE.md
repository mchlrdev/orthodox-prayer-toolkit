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

Every release marked latest must carry `latest.json` and its `.sig`.

## Coming from the old Electron app

Releases hold the native app only. The 0.x app finds no update there and stays
as it is; its users download the new app once. On a first start without settings
of its own the new app reads the old app's `trusted-libraries.json` and lists
those folders as recent Libraries
(`packages/editor/src/settingsTakeover.ts`). Appearance and export settings and
agent access are set again; on macOS a downloaded model is copied over.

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
Restart, then the new build launches).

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
not shown. The update manifest
(`latest.json`) carries the released row with the same headings.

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

## Downloads without certificates

| Platform | Warning | Way through |
|----------|---------|-------------|
| macOS | Unidentified developer (ad-hoc signed) | System Settings → Privacy & Security → **Open Anyway** |
| Windows | SmartScreen | **More info** → **Run anyway** |
| Linux | none | unpack and run |

## Code signing & notarization (optional)

The workflow signs the Mac app ad hoc. To sign it with a Developer ID, the
runner needs the certificate in a keychain and `SIGN` / `NOTARY_PROFILE` for
`package-macos.sh`; not built. The Windows installer is unsigned.

## Repository URL

[`package.json` `repository.url`](../package.json) should match your real GitHub
owner/repo so in-app “GitHub Releases” links stay correct. In Actions, `GITHUB_REPOSITORY` is also used.

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| `publish` says the manifest's signature is wrong | `NATIVE_UPDATE_KEY` is not the secret of `nsh.json`'s public key |
| `check-release: … is missing` | That job's upload lacks the file |
| Native apps find no update | The latest release has no `latest.json` for their platform |
| What's new missing after update | No unseen row with notes in `releaseNotes.ts` of the tagged commit |
