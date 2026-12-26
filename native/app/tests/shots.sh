#!/bin/sh
# Complete copies of the example Library (styles and manifest too), then the pictures.
#   sh tests/shots.sh [nsh test filter]
set -e
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="$PWD/target" CARGO_BUILD_JOBS=4
libs=target/shots-libs
# A folder made unreadable for a picture: readable again, or it cannot be removed.
[ -d "$libs" ] && chmod -R u+rwX "$libs"
rm -rf "$libs"
mkdir -p "$libs/a" "$libs/d" .nsh/shots
cp -R ../../examples "$libs/a/examples"
cp ../../packages/app/tests/fixtures/perf/lorem-300.json "$libs/a/examples/"
cp -R ../../examples "$libs/d/examples"
python3 -I - "$libs/d/examples" <<'PY'
import json, sys, pathlib
lib = pathlib.Path(sys.argv[1])
prayer = json.loads((lib / "ostergebete.json").read_text())
del prayer["variants"]
prayer["id"] = "invalid-demo"
(lib / "invalid-demo.json").write_text(json.dumps(prayer))
(lib / "tropar-prokopios-copy.json").write_text((lib / "tropar-prokopios.json").read_text())
(lib / "damaged.json").write_text((lib / "ostergebete.json").read_text()[:200])
PY
# One Prayer in the old format (a kind it does not declare), and copies to be changed outside.
for t in light dark; do
  for lib in m c n; do mkdir -p "$libs/$lib-$t" && cp -R ../../examples "$libs/$lib-$t/examples"; done
  printf '%s' '{"id":"alt","type":"prayer","variants":[{"lang":"de","variant":"standard","title":"Altes Gebet","license":"unknown","source":"test"}],"structure":[{"id":"b1","kind":"refrain","translations":[{"lang":"de","variant":"standard","text":"Amen."}]}]}' > "$libs/m-$t/examples/alt.json"
  # More left out by the update than the list shows at first; one Library for
  # the dialog, one for Library settings.
  for lib in f g; do
    cp -R "$libs/m-$t" "$libs/$lib-$t"
    for i in 1 2 3 4 5 6 7 8 9; do printf '{' > "$libs/$lib-$t/examples/k$i.json"; done
  done
done
for t in light dark; do
  mkdir -p "$libs/p-$t/examples/closed" && cp -R ../../examples/. "$libs/p-$t/examples/"
  chmod 000 "$libs/p-$t/examples/closed"
done
# The display stays awake, so the window server pictures the windows.
caffeinate -u -t 5
export PRAYER_TOOLKIT_LIBRARY=shots
caffeinate -d sh scripts/locked.sh nsh test tests/shots.test.tsx --target macos --headless ${1:+--filter "$1"}
# The restore dialog, with a data folder of its own: nothing else then leaves copies behind.
PRAYER_TOOLKIT_DATA="$PWD/$libs/data" PRAYER_TOOLKIT_REAL_INPUT=shots-restore \
  exec caffeinate -d sh scripts/locked.sh nsh test tests/shots-restore.test.tsx --target macos --headless ${1:+--filter "$1"}
