"""Medians from the log of tests/perf-editor.test.tsx or perf-print.test.tsx:
input to the finished draw list, in ms.

Painting is not included. "open", "to-text" and the "print-…" steps start at the
test driver's call, so they include its own time for the click or paste (some
110 ms for a paste); the other steps do not.
"""
import re
import statistics
import sys

marks, events = [], []
for line in open(sys.argv[1], errors="replace"):
    if m := re.search(r"MARK (\S+) (\d{13})\s*$", line):
        marks.append((m[1], float(m[2])))
    elif m := re.search(r"TIMING input \S+ t ([\d.]+)", line):
        events.append((float(m[1]), "input", 0.0))
    elif m := re.search(r"TIMING update ([\d.]+) t ([\d.]+)", line):
        events.append((float(m[2]), "update", float(m[1])))
    elif m := re.search(r"TIMING frame ([\d.]+) rows (\d+) .* t ([\d.]+)", line):
        if int(m[2]):
            events.append((float(m[3]), "frame", float(m[1])))
    elif m := re.search(r"TIMING pages-update ([\d.]+) parse [\d.]+ t ([\d.]+)", line):
        events.append((float(m[2]), "pages-update", float(m[1])))
    elif m := re.search(r"TIMING pages-frame ([\d.]+) drawn (\d+) t ([\d.]+)", line):
        if int(m[2]):
            events.append((float(m[3]), "pages-frame", float(m[1])))
events.sort()

results, scroll, layout = {}, [], {}
for (step, start), end in zip(marks, [t for _, t in marks[1:]] + [float("inf")]):
    span = [e for e in events if start <= e[0] < end]
    if step == "scroll":
        scroll = [e[2] for e in span if e[1] == "frame"]
        continue
    if step.startswith("print-"):
        update = next((e for e in span if e[1] == "pages-update"), None)
        # The pages are painted inside the update, so the frame's line comes first.
        frame = next((e[0] for e in span if update and e[1] == "pages-frame" and e[0] >= update[0] - update[2]), None)
        if frame is not None:
            results.setdefault(step, []).append(frame - start)
            layout.setdefault(step, []).append(update[2])
        continue
    if step == "page-key":
        since = next((e[0] for e in span if e[1] == "input"), None)
        frame = next((e[0] for e in span if e[1] == "pages-frame" and since and e[0] >= since), None)
        if frame is not None:
            results.setdefault(step, []).append(frame - since)
        continue
    since = start
    if step not in ("open", "to-text"):
        since = next((e[0] for e in span if e[1] == "input"), None)
        if since is None:
            continue
    after = since
    if step == "key-copy":
        # From the driver's call to the input: a blocked UI thread shows here.
        results.setdefault("key-arrival", []).append(since - start)
    if step not in ("open", "to-text", "key", "key-copy"):
        after = next((e[0] for e in span if e[1] == "update" and e[0] >= since), None)
        if after is None:
            continue
    frame = next((e[0] for e in span if e[1] == "frame" and e[0] >= after), None)
    if frame is not None:
        results.setdefault(step, []).append(frame - since)

# Each turn of the UI thread a recovery copy took.
recovery = [float(m) for m in re.findall(r"TIMING recovery ([\d.]+)", open(sys.argv[1], errors="replace").read())]
if recovery:
    print(f"recovery    UI thread per turn median {statistics.median(recovery):.2f}  max {max(recovery):.2f}  n={len(recovery)}")
for step, times in results.items():
    print(f"{step:11} median {statistics.median(times):6.1f}  range {min(times):.1f}-{max(times):.1f}  n={len(times)}")
for step, times in layout.items():
    print(f"{step:11} of it layout in Rust, median {statistics.median(times):6.1f}")
if scroll:
    print(f"scroll      frame build max {max(scroll):.2f}  n={len(scroll)}")
