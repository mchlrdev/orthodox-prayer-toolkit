# Performance

How the app is timed with a large prayer.

## Native timing tests

In `native/app`, run each of `tests/perf-editor.test.tsx`, `tests/perf-print.test.tsx` and `tests/perf-library.test.tsx` separately. For example,

```sh
PRAYER_EDITOR_TIMING=1 sh scripts/locked.sh nsh test tests/perf-library.test.tsx --release --target macos --headless -v > /tmp/perf-library.log 2>&1
python3 tests/perf-summary.py /tmp/perf-library.log
```

For the long text test, first run `node ../../scripts/perf-fixture.mjs target/perf-data 1170` and set `PERF_PRAYER="$PWD/target/perf-data/lorem-1170.json"` on the timing command.

The Library test makes and removes 500- and 2,000-Prayer Libraries under `target/`. It opens the recent test Library after two animation frames and records the first title, the completed scan and the longest gap between 5 ms timer callbacks. It opens 1,170 Blocks, undoes an edit, changes a search, replaces all hits, saves and exports a PDF without a dialog. Surface timings end at the first finished draw list. Enter and join start at native input. Switching views and exporting start at the app's press handler. The PDF test saves to the throwaway Library and reports the write and the notice separately. The driver's wait for the notice can add over a second. Row preparation, JSON encoding and the Rust update can overlap the first draw. The Rust update includes the model step.

Text drawings are relative to the Block's top. Splitting or joining invalidates changed and removed Blocks, so moving other rows only changes where their drawings go.

Release on an M3 with 8 GB, mains power, 29 December 2026. Two runs, in ms. The text test uses 1,170 Blocks. Pages uses 1,170 Blocks in two columns, 218 pages before margin and size changes. Switch and edit figures are the medians of each run.

| Action | Before | After |
|---|---:|---:|
| Export PDF to disk, no dialog | 125 / 174 | 107 / 126 |
| First Pages draw | 140 / 186 | 160 / 157 |
| Later Pages draw after editing text | 112 / 124 | 96 / 94 |
| Back to text | 57 / 58 | 55 / 53 |
| Key on Pages | 1.6 / 1.7 | 1.6 / 1.8 |
| Enter / join, run one | 20 / 22 | 18 / 17 |
| Enter / join, run two | 16 / 15 | 16 / 17 |

PDF production runs on a snapshot off the UI thread. The export notice followed the press by 134 / 147 ms. Reusing the last edition's rows cut Core preparation on return from about 18 to 1.5 ms. Only one editing surface lives at a time. First use also loads print fonts, which varied from 19 to 181 ms across the print and Library tests. Margin changes already send only differences. Rust still rebuilds the book input and reflows the text.

On macOS, the release test host's creation time (`proc_pidinfo`, PID in `TIMING host`) to Welcome was 289–459 ms. With automatic recent Library selection, the first usable title took 348 / 510 ms for 500 Prayers and 500 / 520 ms for 2,000. These are headless two-frame estimates.

For Import, a single plain span can be read without allocating a piece per character. Sorting looks up Source formatting in the same segment index as the text. A synthetic 221-page PDF (6,630 visible Blocks) reached the first draft draw in 1.70–1.74 s, down from 6.39–6.43 s. A committed edit still took 380–381 ms. For 1,000 Word paragraphs the corresponding times were 635–648 ms and 229–236 ms. The stand-in model was installed, with sorting stopped before typing.

## Test prayer

`native/app/tests/fixtures/perf/lorem-300.json`: bilingual (de / en), 300 Blocks, all four preset kinds plus a custom `refrain` kind with speakers, inline notes, initial caps, and a few untranslated en cells. Two visible columns = 600 editable cells. Regenerate (deterministic) with:

```bash
node scripts/perf-fixture.mjs [outDir] [blockCount]
```
