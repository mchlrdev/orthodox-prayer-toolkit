#!/bin/sh
# Builds the macOS release into target/package: the .app, a dmg, the update
# archive, and latest.json with its signature (scripts/update-manifest.mjs).
# The files are named apart from the Electron ones: one release holds both.
# SKIP_MANIFEST=1 leaves the manifest to the release workflow, which signs one
# for all platforms.
#   sh scripts/package-macos.sh [arm64|x64]   (default: this Mac's processor)
# Signed ad hoc by default. SIGN="Developer ID Application: …" signs for other
# Macs, and with NOTARY_PROFILE (a notarytool keychain profile) notarizes too.
# The bundle identifier is "id" in nsh.json; the version is the repository's.
set -eu

cd "$(dirname "$0")/.."
NAME="Orthodox Prayer Toolkit"
SLUG="Orthodox-Prayer-Toolkit-Native"
MIN_FREE_GB=6

free_gb=$(df -Pk . | awk 'NR == 2 { print int($4 / 1048576) }')
if [ "$free_gb" -lt "$MIN_FREE_GB" ]; then
  echo "Only $free_gb GB free; packaging needs $MIN_FREE_GB GB." >&2
  exit 1
fi

case "${1:-$(uname -m)}" in
  arm64) arch=arm64 target=arm64 ;;
  x64 | x86_64) arch=x64 target=x86_64 ;; # needs: rustup target add x86_64-apple-darwin
  *) echo "Unknown processor: $1" >&2 && exit 1 ;;
esac

version=$(node -p "require('../../package.json').version")
export CARGO_TARGET_DIR="$PWD/target"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
# What ships names no folder of the machine that built it (source paths in Rust
# panics and C's __FILE__): the home, the checkout and Cargo's are renamed.
repo=$(cd ../.. && pwd)
rust_flags=""
c_flags=""
for map in "$HOME=/home" "${CARGO_HOME:-$HOME/.cargo}=/cargo" "$repo=/src"; do
  rust_flags="${rust_flags:+$rust_flags$(printf '\037')}--remap-path-prefix=$map"
  c_flags="$c_flags -ffile-prefix-map=$map"
done
export CARGO_ENCODED_RUSTFLAGS="$rust_flags"
export CFLAGS="${CFLAGS:-}$c_flags" CXXFLAGS="${CXXFLAGS:-}$c_flags"
out="$PWD/target/package"
app="$out/$NAME.app"
dmg="$out/$SLUG-$version-$arch.dmg"
# updates: what `nsh package` calls its archive for installed apps.
cpu=$([ "$arch" = arm64 ] && echo aarch64 || echo x86_64)
archive="$out/$SLUG-$version-macos-$cpu.tar.gz"

mkdir -p "$out"
rm -rf "$app" "$dmg" "$archive"

# Import's helper programs (native/import): built for the app's oldest macOS
# (nsh.json), in a target of their own, which the flags above do not make the
# tests' builds rebuild.
helpers="$PWD/../target-import/package"
cross=""
if [ "$target" != "$(uname -m)" ]; then
  cross="$([ "$arch" = arm64 ] && echo aarch64 || echo x86_64)-apple-darwin"
fi
# From their own workspace: native/app's .cargo patches a crate that prepare-nsh.mjs
# only makes later.
(cd ../import && MACOSX_DEPLOYMENT_TARGET=14.0 CARGO_TARGET_DIR="$helpers" CARGO_INCREMENTAL=0 \
  cargo build --release -p prayer-reader -p prayer-model ${cross:+--target "$cross"})
built="$helpers/${cross:+$cross/}release"
pack() {
  sh scripts/locked.sh nsh package --target macos --arch "$target" --app-version "$version" --sign "${SIGN:--}" -o "$out"
  # nsh's own update archive has no helpers and must not be released; ours is $archive.
  rm -f "$out/Orthodox-Prayer-Toolkit-$version-macos-$cpu.tar.gz"
}
pack
# The licences come from what was just built; a changed file goes into a second build.
if ! node scripts/gen-notices.mjs --check; then
  node scripts/gen-notices.mjs
  pack
fi
# The helpers go beside the app's program, so an update replaces them with it.
# Each is signed, then the app again around them, and the update archive is made
# anew: nsh packed it without them.
for helper in prayer-reader prayer-model; do
  cp "$built/$helper" "$app/Contents/MacOS/$helper"
  if [ -n "${SIGN:-}" ] && [ "$SIGN" != "-" ]; then
    codesign --force --options runtime --timestamp --sign "$SIGN" "$app/Contents/MacOS/$helper"
  else
    codesign --force --sign - "$app/Contents/MacOS/$helper"
  fi
done
codesign --force --preserve-metadata=identifier,entitlements,flags ${SIGN:+--timestamp} --sign "${SIGN:--}" "$app"
codesign --verify --deep --strict "$app"
# A package without helpers that start must not leave this machine.
for helper in prayer-reader prayer-model; do
  codesign --verify --strict "$app/Contents/MacOS/$helper"
done
if grep -raqF -e "$HOME/" -e "$repo/" "$app"; then
  echo "The package names folders of this machine:" >&2
  grep -ralF -e "$HOME/" -e "$repo/" "$app" >&2
  exit 1
fi
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$out" "$NAME.app"

if [ -n "${NOTARY_PROFILE:-}" ]; then
  zip="$out/notarize.zip"
  ditto -c -k --keepParent "$app" "$zip"
  xcrun notarytool submit "$zip" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$app"
  rm "$zip"
  # The update archive must hold the stapled app.
  COPYFILE_DISABLE=1 tar -czf "$archive" -C "$out" "$NAME.app"
fi

stage=$(mktemp -d "$out/dmg.XXXXXX")
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/$NAME.app"
ln -s /Applications "$stage/Applications"
hdiutil create -quiet -volname "$NAME" -srcfolder "$stage" -format UDZO "$dmg"

# updates: the signed manifest, with every archive of this version in the folder.
[ -n "${SKIP_MANIFEST:-}" ] || node scripts/update-manifest.mjs "$version" "$out"

echo
echo "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist") $version ($arch)"
du -sh "$app" "$dmg" "$archive" $(ls "$out"/latest.json* 2>/dev/null) | awk -F '\t' '{ n = split($2, p, "/"); printf "%6s  %s\n", $1, p[n] }'
