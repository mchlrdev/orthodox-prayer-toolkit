#!/bin/sh
# Every check of the app, with the parts that do not disturb each other side by
# side. One summary at the end; exit code 1 when a part failed.
#   sh tests/all.sh                       every check, without the pictures
#   sh tests/all.sh full                  before a release and when screens changed:
#                                         the pictures too, and the scan downloads anew
#   sh tests/all.sh headless recovery     only these parts
#   sh tests/all.sh failed                only what failed in the last run: the
#                                         failed tests where a part is one `nsh test`
# Parts, in the order they run:
#   check     nsh check (types of the app, its Rust extensions)
#   repo      pnpm test, pnpm typecheck                       alone
# then two lanes side by side, each one part after another:
#   rust      cargo test and clippy of every crate (-j 2)        headless runner
#   headless  the app's tests that need no real input or time    headless runner
#   errors    Libraries that cannot be written to                headless runner
#   recovery  restore of recovery copies, headless               headless runner
#   model     import with a stand-in model                       headless runner
#   scan      import of a scan (keeps the German language pack)  headless runner
#   e2e       an agent drives the running app                    macOS host
#   mac       the text surface and the macOS behaviour           macOS host
#   input     pages and Import preview with the platform's input macOS host
# then alone, as they time what happens:
#   crash     the app is killed while it writes
#   motion    what moves, and what does not
#   shots     pictures of every view (.nsh/shots); in `full` only, or named
# Logs: target/all-logs/<part>.log. Needs macOS.
cd "$(dirname "$0")/.." || exit 1
APP=$PWD
# One run holds the nsh lock: its two lanes use nsh side by side, nothing else does.
[ -n "$NSH_LOCKED" ] || exec sh scripts/locked.sh sh tests/all.sh "$@"
ROOT=$(cd ../.. && pwd)
export CARGO_TARGET_DIR="$APP/target" CARGO_BUILD_JOBS=4

ALL="check repo rust headless errors recovery model scan crash mac input motion shots e2e"
USUAL="check repo rust headless errors recovery model scan crash mac input motion e2e"
PARTS=${*:-$USUAL}
fresh=
if [ "$*" = full ]; then
  PARTS=$ALL
  fresh=1
fi

L="$APP/target/all-logs"
# Names of the tests to repeat, one file for each part.
F="$APP/target/all-failed"
rm -rf "$F"
mkdir -p "$F"
if [ "$*" = failed ]; then
  [ -f "$L/summary" ] || { echo "No earlier run to repeat."; exit 2; }
  PARTS=$(grep ' FAILED ' "$L/summary" | cut -d' ' -f1 | grep -v '^prepare$' | tr '\n' ' ')
  [ -n "$PARTS" ] || { echo "Nothing failed in the last run."; exit 0; }
  # Parts whose `nsh test` commands have all run even when one failed. In any
  # other part something may not have run yet, so it is repeated whole.
  for part in headless errors recovery model mac input motion; do
    case " $PARTS " in *" $part "*) ;; *) continue ;; esac
    lines=$(grep '^✗ ' "$L/$part.log")
    # A failure that names no test (a file that did not load): the whole part.
    { [ -n "$lines" ] && ! printf '%s\n' "$lines" | grep -qv ' › '; } || continue
    printf '%s\n' "$lines" |
      sed -E 's/ \(([0-9]+m )?[0-9.]+m?s\)( \([0-9]+ attempts\))?$//; s/.* › //' >"$F/$part"
  done
fi
for part in $PARTS; do
  case " $ALL " in
    *" $part "*) ;;
    *) echo "No part “${part}”. Parts: $ALL (or full alone)"; exit 2 ;;
  esac
done
want() { case " $PARTS " in *" $1 "*) return 0 ;; esac; return 1; }

rm -rf "$L"
mkdir -p "$L" .nsh/shots .nsh/motion

# Pictures are the window server's only while the display is awake; asleep, menus
# are also late. Held until this script ends.
caffeinate -u -t 5
caffeinate -d -i &
awake=$!
side=
trap 'kill "$awake" $side 2>/dev/null' EXIT
trap 'exit 130' INT TERM

# run <part> <command…>: its time and result go into the summary.
run() {
  part=$1
  shift
  want "$part" || return 0
  step "$part" "$@"
}
step() {
  name=$1
  shift
  start=$(date +%s)
  NSH_FILTERS=
  [ -s "$F/$name" ] && NSH_FILTERS="$F/$name"
  export NSH_FILTERS
  # A test that fails once is tried once more, and named at the end. Not where
  # the app is killed on purpose, nor for pictures.
  case "$name" in
    headless | errors | recovery | model | mac | input | motion) export NSH_RETRY=1 ;;
    *) export NSH_RETRY= ;;
  esac
  if "$@" >"$L/$name.log" 2>&1; then result=ok; else result=FAILED; fi
  seconds=$(($(date +%s) - start))
  echo "$name $result $seconds" >>"$L/summary"
  echo "$name: $result (${seconds}s)"
  # Named at once: the other parts may run for many minutes more.
  [ $result = ok ] || grep '^✗ ' "$L/$name.log" | head -5
}

# What every part builds on: Core's build and the import's reader helper.
prepare() {
  (cd "$ROOT" && pnpm --filter @orthodox-prayer-toolkit/core build) &&
    CARGO_TARGET_DIR="$ROOT/native/target-import" cargo build --release --manifest-path "$ROOT/native/import/Cargo.toml" &&
    node scripts/prepare-nsh.mjs &&
    warm
}
# Builds both hosts before the lanes start, which would otherwise build them at once:
# a test file run with a filter that no test matches.
warm() {
  sh scripts/locked.sh nsh test tests/theme.test.tsx --filter build-only &&
    sh scripts/locked.sh nsh test tests/theme.test.tsx --target macos --headless --filter build-only
}
# Its own shell: it runs in line, and the parts after it need this folder.
repo() (cd "$ROOT" && pnpm test && pnpm typecheck)
crate() { # <manifest> <test target dir> <clippy target dir> [cargo flags]
  manifest=$1
  tests=$2
  lints=$3
  shift 3
  CARGO_TARGET_DIR="$tests" cargo test -j 2 --manifest-path "$manifest" "$@" &&
    CARGO_TARGET_DIR="$lints" cargo clippy -j 2 --all-targets --manifest-path "$manifest" "$@" -- -D warnings
}
rust() {
  failed=0
  crate "$ROOT/native/Cargo.toml" "$ROOT/native/target" "$ROOT/native/target" || failed=1
  crate "$ROOT/native/import/Cargo.toml" "$ROOT/native/target-import" "$ROOT/native/target-import" --release || failed=1
  # Tests share the app's build folder; clippy keeps each crate's own.
  for ext in prayer-editor agent-server toolkit-native toolkit-import; do
    crate "$APP/ext/$ext/Cargo.toml" "$APP/target" "$APP/ext/$ext/target" || failed=1
  done
  return $failed
}
headless() {
  # shellcheck disable=SC2046 # one argument for each file
  sh scripts/locked.sh nsh test $(ls tests/*.test.tsx | grep -vE 'parity-mac|parity-errors|editor|shots|perf|print-typing|motion')
}
mac() {
  rm -rf target/all-library
  mkdir -p target/all-library
  cp -R ../../examples target/all-library/
  PRAYER_TOOLKIT_LIBRARY="$APP/target/all-library/examples" \
    sh scripts/locked.sh nsh test tests/editor.test.tsx tests/parity-mac.test.tsx --target macos --headless
}
input() {
  PRAYER_TOOLKIT_REAL_INPUT=1 sh scripts/locked.sh nsh test \
    tests/print-typing.test.tsx tests/import-editor.test.tsx tests/import-offer.test.tsx --target macos --headless
}

begin=$(date +%s)
step prepare prepare
run check sh scripts/locked.sh nsh check .
# Alone: vitest uses every core and its tests have time limits; not tried beside other parts.
run repo repo

# Two lanes. One app window at most has the platform's input at a time: the parts
# on the macOS host are in one lane, those of the headless runner in the other.
runner_lane() {
  run rust rust
  run headless headless
  run errors sh tests/errors.sh
  run recovery sh tests/recovery.sh app
  run model sh tests/model.sh
  run scan env SCAN_FRESH="$fresh" sh tests/scan.sh
}
# e2e first: the other lane's builds (rust) are over before the typing tests start.
host_lane() {
  run e2e node "$ROOT/packages/agent/e2e/app.mjs"
  run mac mac
  run input input
}
runner_lane &
side=$!
host_lane &
side="$side $!"
# shellcheck disable=SC2086 # two process ids
wait $side
side=

run crash sh tests/recovery.sh crash
run motion sh scripts/locked.sh nsh test tests/motion.test.tsx --target macos --headless
run shots sh tests/shots.sh

echo
printf '%-10s %-7s %s\n' part result seconds
while read -r name result seconds; do printf '%-10s %-7s %s\n' "$name" "$result" "$seconds"; done <"$L/summary"
total=$(($(date +%s) - begin))
printf 'total      %dm %02ds (two lanes ran side by side)\n' $((total / 60)) $((total % 60))
flaky=$(grep -h '(flaky' "$L"/*.log)
if [ -n "$flaky" ]; then
  printf '\nPassed only on the second try, look at these if they come back:\n%s\n' "$flaky"
fi
if grep -q ' FAILED ' "$L/summary"; then
  echo
  for name in $(grep ' FAILED ' "$L/summary" | cut -d' ' -f1); do
    echo "== $name: $L/$name.log"
    grep -E '✗|^error|panicked at|FAIL' "$L/$name.log" | head -12
  done
  exit 1
fi
