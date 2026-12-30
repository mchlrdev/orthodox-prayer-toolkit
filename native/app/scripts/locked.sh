#!/bin/sh
# Runs a command holding native/app's nsh lock: `nsh test`, `run` and `package`
# all rewrite .nsh/, so only one of them may run at a time.
#   sh scripts/locked.sh nsh test tests/import.test.tsx
lock="$(cd "$(dirname "$0")/.." && pwd)/target/.nsh-lock"
# NSH_LOCKED: an outer run holds the lock and arranges itself what runs side by side (tests/all.sh).
if [ -z "$NSH_LOCKED" ]; then
  mkdir -p "$(dirname "$lock")"
  until mkdir "$lock" 2>/dev/null; do
    # The holder's pid is in the lock: a holder that is gone left it behind.
    holder="$(cat "$lock/pid" 2>/dev/null)"
    if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then rm -f "$lock/pid"; rmdir "$lock" 2>/dev/null; fi
    sleep 3
  done
  echo $$ >"$lock/pid"
  trap 'rm -f "$lock/pid"; rmdir "$lock"' EXIT
  trap 'exit 130' INT TERM
  # The patched copy of an nsh crate that .cargo/config.toml builds with.
  node "$(dirname "$0")/prepare-nsh.mjs" || exit 1
  export NSH_LOCKED=1
fi
# A test moves what it deletes into a folder of the build, never into the Trash.
case "$*" in "nsh test"*) export PRAYER_TOOLKIT_TRASH="$(dirname "$lock")/test-trash" ;; esac
# tests/all.sh: one more try for a failed test (nsh marks it "flaky").
if [ -n "$NSH_RETRY" ]; then
  case "$1 $2" in
    "nsh test") set -- "$@" --retry "$NSH_RETRY" ;;
  esac
fi
# `tests/all.sh failed`: only the tests named in this file.
if [ -n "$NSH_FILTERS" ]; then
  case "$1 $2" in
    "nsh test") while IFS= read -r name; do set -- "$@" --filter "$name"; done <"$NSH_FILTERS" ;;
  esac
fi
"$@"
