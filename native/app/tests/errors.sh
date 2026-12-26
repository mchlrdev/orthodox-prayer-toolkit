#!/bin/sh
# Error paths, with Libraries that cannot be written to (create, delete, kind rename, print layout).
set -e
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="$PWD/target" CARGO_BUILD_JOBS=4
root=target/readonly
restore() { [ -d "$root" ] && chmod -R u+w "$root" && rm -rf "$root"; }
trap restore EXIT
restore || true
for name in create delete rename layout memory; do
  mkdir -p "$root/$name"
  cp -R ../../examples "$root/$name/examples"
done
python3 -I - "$root/rename/examples" <<'PY'
import json, sys, pathlib
lib = pathlib.Path(sys.argv[1])
prayer = json.loads((lib / "tropar-prokopios.json").read_text())
prayer.update(id="eigene-art", formatVersion=3, kinds=[{"id": "refrain"}])
for block in prayer["structure"]:
    block["kind"] = "refrain"
(lib / "eigene-art.json").write_text(json.dumps(prayer))
PY
mkdir -p "$root/memory/examples/.orthodox-prayer-toolkit"
echo '{"formatVersion":1,"hints":[{"id":"h1","text":"Amen is a verse.","from":"user","added":"2026-01-01T00:00:00.000Z"}],"examples":[],"dismissed":[]}' \
  > "$root/memory/examples/.orthodox-prayer-toolkit/memory.json"
chmod -R a-w "$root"
sh scripts/locked.sh nsh test tests/parity-errors.test.tsx
