#!/bin/sh
# Import and Assistant with the REAL model. Not part of all.sh: it needs the
# downloaded weights and several GB of memory. Run it alone, nothing beside it.
# The weights are linked into a data folder of the run's own and only read.
# Needs the helpers: `cargo build --release` in native/import.
#   sh tests/real-model.sh <path to Qwen3.5-4B-Q4_K_M.gguf> [cases, e.g. 13]
set -e
cd "$(dirname "$0")/.."
weights="$1"
[ -f "$weights" ] || { echo "usage: sh tests/real-model.sh <model.gguf>" >&2; exit 1; }
before="$(stat -f '%m %z' "$weights")"
T="$PWD/target/real-model"
rm -rf "$T"
mkdir -p "$T/helpers" "$T/data/models/qwen3.5-4b/1"
cp tests/fixtures/real-model/relay "$T/helpers/prayer-model"
cp ../target-import/release/prayer-model "$T/helpers/prayer-model.real"
cp ../target-import/release/prayer-reader "$T/helpers/prayer-reader"
ln -s "$weights" "$T/data/models/qwen3.5-4b/1/Qwen3.5-4B-Q4_K_M.gguf"
echo '{}' > "$T/data/models/qwen3.5-4b/1/installed.json"

# The guard: one model at a time; it is ended, by PID, when swap grows by more
# than 3 GB (SWAP_LIMIT, in MB) or it has not loaded 5 minutes after its first job.
swap() { sysctl -n vm.swapusage | sed -E 's/.*used = ([0-9]+).*/\1/'; }
base="$(swap)"
(
  loading=0
  while sleep 2; do
    pids="$(pgrep -f "$T/helpers/prayer-model.real" || true)"
    [ -n "$pids" ] || { loading=0; continue; }
    used="$(swap)"
    for p in $pids; do
      echo "$(date +%s) $p rss_kb=$(ps -o rss= -p "$p" | tr -d ' ') swap_mb=$used" >> "$T/memory.log"
    done
    newest="$(echo "$pids" | tail -n 1)"
    if grep -q "\"pid\": $newest, .*\"modelPath\"" "$T/relay.log" && ! grep -q "\"pid\": $newest, .*\"loaded\": true" "$T/relay.log"; then
      loading=$((loading + 2))
    else
      loading=0
    fi
    if [ $((used - base)) -gt "${SWAP_LIMIT:-3000}" ] || [ "$loading" -gt 300 ] || [ "$(echo "$pids" | wc -l)" -gt 1 ]; then
      echo "guard: ended $pids (swap $base -> $used MB, loading ${loading}s)" | tee -a "$T/memory.log" >&2
      kill $pids
    fi
  done
) &
guard=$!
trap 'kill "$guard" 2>/dev/null || true' EXIT
echo "swap before: $base MB"
set +e
PRAYER_TOOLKIT_DATA="$T/data" PRAYER_TOOLKIT_HELPERS="$T/helpers" PRAYER_TOOLKIT_REAL_INPUT="real-model${2:+:$2}" \
  sh scripts/locked.sh nsh test tests/real-model.test.tsx --target macos --headless
status=$?
[ "$(stat -f '%m %z' "$weights")" = "$before" ] || { echo "THE WEIGHTS FILE CHANGED" >&2; status=1; }
left="$(pgrep -f "$T/helpers/prayer-model" || true)"
[ -z "$left" ] || { echo "still running after the tests: $left" >&2; status=1; }
echo "swap after: $(swap) MB; results: $T/result.jsonl"
exit $status
