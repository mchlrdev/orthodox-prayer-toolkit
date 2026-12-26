#!/bin/sh
# Import with a model, without the model (and web addresses, from a server of its
# own): a small stand-in helper, and a sparse
# file (no disk space) where the 2.7 GB would be. Needs the reader helper:
# `cargo build --release` in native/import.
set -e
cd "$(dirname "$0")/.."
T="$PWD/target/fake-model"
rm -rf "$T"
mkdir -p "$T/helpers" "$T/data/models/qwen3.5-4b/1"
cp tests/fixtures/fake-model/prayer-model "$T/helpers/"
# The real reader behind one that tests can hold, and that answers stand-in scans.
cp ../target-import/release/prayer-reader "$T/helpers/prayer-reader.real"
cp tests/fixtures/held-reader "$T/helpers/prayer-reader"
# Stand-in language packs for those scans; the pictures' run recognises for real and downloads its own.
if [ -z "$MODEL_TEST" ]; then
  for p in deu ell; do
    mkdir -p "$T/data/ocr/tesseract-$p/1.0.0"
    : > "$T/data/ocr/tesseract-$p/1.0.0/$p.traineddata.gz"
    echo "{\"files\":[\"$p.traineddata.gz\"],\"id\":\"tesseract-$p\",\"version\":\"1.0.0\"}" > "$T/data/ocr/tesseract-$p/1.0.0/installed.json"
  done
fi
dd if=/dev/zero of="$T/data/models/qwen3.5-4b/1/Qwen3.5-4B-Q4_K_M.gguf" bs=1 count=0 seek=2740937888 2>/dev/null
echo '{}' > "$T/data/models/qwen3.5-4b/1/installed.json"
# The pages of the web-address tests, served to this computer only.
python3 -I tests/fixtures/import/serve.py 48765 "$T/helpers/go" &
server=$!
trap 'kill "$server"' EXIT
PRAYER_TOOLKIT_DATA="$T/data" PRAYER_TOOLKIT_HELPERS="$T/helpers" PRAYER_TOOLKIT_REAL_INPUT=fake-model \
  sh scripts/locked.sh nsh test ${MODEL_TEST:-tests/import-model.test.tsx tests/import-input.test.tsx} "$@"
