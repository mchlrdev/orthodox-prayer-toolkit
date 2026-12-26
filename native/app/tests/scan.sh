#!/bin/sh
# Import of a scan, with a data folder of its own. The German language pack it
# downloads (network) stays in target/scan-data for the next run; SCAN_FRESH=1
# (`all.sh full`) removes it first, so the download itself is checked.
# Needs the reader helper: `cargo build --release` in native/import.
set -e
cd "$(dirname "$0")/.."
T="$PWD/target/scan-data"
if [ -n "$SCAN_FRESH" ]; then rm -rf "$T"; fi
mkdir -p "$T"
# All but the pack is new for each run.
find "$T" -mindepth 1 -maxdepth 1 ! -name ocr -exec rm -rf {} +
PRAYER_TOOLKIT_DATA="$T" PRAYER_TOOLKIT_REAL_INPUT=scan sh scripts/locked.sh nsh test tests/import-scan.test.tsx "$@"
