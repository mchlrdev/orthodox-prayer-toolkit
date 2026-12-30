#!/bin/sh
# Recovery copies: the app's cases headless, a folder that cannot be written to,
# then real crashes: the macOS host's app process is killed (SIGKILL) while it
# types, and a new one restores. All in target/recovery-test, with a data folder
# of its own. `sh tests/recovery.sh app` runs the headless cases only, `… crash`
# the crashes only, `… crash narrow` the one between two writes.
set -e
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="$PWD/target" CARGO_BUILD_JOBS=4
T="$PWD/target/recovery-test"
rm -rf "$T"
mkdir -p "$T"

if [ "$1" != crash ]; then
  # A Library reached under two paths.
  mkdir -p "$T/linked"
  cp -R ../../examples "$T/linked/examples"
  ln -s "$T/linked" "$T/alias"
  # One after the other: an app of one file would take over what another one leaves.
  # All of them run even when one fails, so `all.sh failed` can repeat single tests.
  failed=0
  for f in recovery recovery-cases; do
    PRAYER_TOOLKIT_DATA="$T/data" PRAYER_TOOLKIT_REAL_INPUT=recovery sh scripts/locked.sh nsh test "tests/$f.test.tsx" || failed=1
  done
  PRAYER_TOOLKIT_DATA="$T/data" PRAYER_TOOLKIT_REAL_INPUT=recovery-matrix sh scripts/locked.sh nsh test tests/recovery-matrix.test.tsx || failed=1
  # The question among the other dialogs.
  PRAYER_TOOLKIT_DATA="$T/data" PRAYER_TOOLKIT_REAL_INPUT=recovery sh scripts/locked.sh nsh test tests/dialogs.test.tsx --filter "restore:" || failed=1
  printf x > "$T/blocked"
  PRAYER_TOOLKIT_DATA="$T/blocked" PRAYER_TOOLKIT_REAL_INPUT=recovery-blocked sh scripts/locked.sh nsh test tests/recovery.test.tsx || failed=1
  [ $failed -eq 0 ] || exit 1
fi
[ "$1" = app ] && exit 0

# Whether process $1 is one that this script started.
ours() {
  p=$1
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    [ "$p" -eq $$ ] && return 0
    p=$(ps -o ppid= -p "$p" | tr -d ' ')
  done
  return 1
}

# Waits for the app of test run $2 to say in log $1 that it is where it is killed.
await_ready() {
  waited=0
  until grep -q 'READY' "$1" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
    if [ $waited -gt 600 ] || ! kill -0 $2 2>/dev/null; then
      echo "the app did not get there ($1)"; tail -30 "$1"; exit 1
    fi
  done
}

# Kills the app of work folder $1. It says who it is: its lock in its own data folder.
crash() {
  set -- "$2" "$1"/data/recovery/*.lock
  [ $# -eq 2 ] && [ -f "$2" ] || { echo "no single owner for: $1"; exit 1; }
  pid=$(basename "$2" | cut -d- -f1)
  ours "$pid" || { echo "process $pid is not ours"; exit 1; }
  kill -9 "$pid"
  echo "killed $pid while $1"
}

for what in prayer import; do
  [ "$2" = narrow ] && break
  W="$T/crash-$what"
  mkdir -p "$W"
  PRAYER_TOOLKIT_DATA="$W/data" PRAYER_TOOLKIT_REAL_INPUT=crash-type-$what \
    sh scripts/locked.sh nsh test tests/crash.test.tsx --target macos --headless -v > "$W/type.log" 2>&1 &
  typing=$!
  await_ready "$W/type.log" $typing
  # A copy may lag 10 s while typing does not pause: the kill comes once typing
  # has gone on for longer, so that something is owed.
  first=
  until [ -n "$first" ] && [ $(($(date +%s) * 1000 - first)) -ge 11500 ]; do
    sleep 0.5
    first=$(grep -m1 -o 'TYPED [0-9]*' "$W/type.log" | cut -d' ' -f2)
    kill -0 $typing 2>/dev/null || { echo "the app stopped typing"; tail -30 "$W/type.log"; exit 1; }
  done
  python3 -I -c 'import time; print(int(time.time()*1000), end="")' > "$W/kill.txt"
  crash "$W" "typing ($what)"
  wait $typing 2>/dev/null || true

  # And once more in the middle of putting it back.
  PRAYER_TOOLKIT_DATA="$W/data" PRAYER_TOOLKIT_REAL_INPUT=crash-again-$what \
    sh scripts/locked.sh nsh test tests/crash.test.tsx --target macos --headless -v > "$W/again.log" 2>&1 &
  again=$!
  await_ready "$W/again.log" $again
  crash "$W" "restoring ($what)"
  wait $again 2>/dev/null || true

  PRAYER_TOOLKIT_DATA="$W/data" PRAYER_TOOLKIT_REAL_INPUT=crash-restore-$what \
    sh scripts/locked.sh nsh test tests/crash.test.tsx --target macos --headless -v > "$W/restore.log" 2>&1 ||
    { grep -v '^\s*$' "$W/restore.log" | tail -30; exit 1; }
  grep -E 'COPIES|KEPT|passed' "$W/restore.log"
done

# Killed between the write of a layout that could not be restored and the write of
# the restored draft: the writer is told to stop after one write.
W="$T/crash-narrow"
mkdir -p "$W"
PRAYER_TOOLKIT_DATA="$W/data" PRAYER_TOOLKIT_REAL_INPUT=crash-type-narrow \
  sh scripts/locked.sh nsh test tests/crash.test.tsx --target macos --headless -v > "$W/type.log" 2>&1 &
typing=$!
await_ready "$W/type.log" $typing
crash "$W" "typing (narrow)"
wait $typing 2>/dev/null || true
# A file from a newer app: a damaged one would take the restored layout.
printf '{"formatVersion":99,"editions":[]}' > "$(cat "$W/library.txt")/ostergebete.layout.json"

PRAYER_TOOLKIT_DATA="$W/data" PRAYER_TOOLKIT_REAL_INPUT=crash-again-narrow PRAYER_TOOLKIT_WRITES=1 \
  sh scripts/locked.sh nsh test tests/crash.test.tsx --target macos --headless -v > "$W/again.log" 2>&1 &
again=$!
await_ready "$W/again.log" $again
# The first write: the layout alone. The next one never happens.
waited=0
until grep -l '"edited":false' "$W"/data/recovery/*.json >/dev/null 2>&1; do
  sleep 1
  waited=$((waited + 1))
  [ $waited -le 60 ] || { echo "the layout's own copy was not written"; exit 1; }
done
sleep 2
crash "$W" "between the two writes (narrow)"
wait $again 2>/dev/null || true

PRAYER_TOOLKIT_DATA="$W/data" PRAYER_TOOLKIT_REAL_INPUT=crash-restore-narrow \
  sh scripts/locked.sh nsh test tests/crash.test.tsx --target macos --headless -v > "$W/restore.log" 2>&1 ||
  { grep -v '^\s*$' "$W/restore.log" | tail -30; exit 1; }
grep -E 'passed' "$W/restore.log"

