/** Test entry only. Keep the real PDF producer and replace the system Save dialog. */
import "../App";
import { effect, Storage } from "nsh";
import { writeFile } from "fs/promises";
import { liveFind, liveSession, session, storesStarted } from "../src/app/store";
import { api } from "../src/platform/api";
import { painted } from "../src/platform/readers";

api.saveExport = async (_, bytes) => {
  const root = session().library?.root;
  if (!root || !/\/target\/test-libraries\/(?:perf-\d+-[a-f0-9-]+|lib-[a-f0-9-]+\/examples)$/.test(root)) {
    throw new Error("Missing test Library");
  }
  const path = `${root}/book.pdf`;
  await writeFile(path, bytes);
  return path;
};

const picture = async (name: string) => {
  await painted();
  console.log(`TIMING picture ${name} t ${Date.now()}`);
  await Storage.setItem(`perf-${name}`, "done");
};

const start = setInterval(() => {
  if (!storesStarted()) return;
  clearInterval(start);
  // No driver click between the Welcome frame and opening a generated Library.
  const path = session().recentLibraries[0]?.path;
  const count = path?.match(/\/target\/test-libraries\/perf-(500|2000)-[a-f0-9-]+$/)?.[1];
  if (path && count) void painted().then(() => {
    console.log(`TIMING picture welcome t ${Date.now()}`);
    console.log(`MARK library-${count}-scan ${Date.now()}`);
    void session().openRecentLibrary(path);
  });
  let first = false;
  let complete = false;
  let dirty = false;
  let found = false;
  let previous = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - previous);
    previous = now;
  }, 5);
  effect(() => {
    const s = liveSession();
    const library = s.library;
    if (!library) {
      longest = 0;
      previous = performance.now();
      return;
    }
    if (!first && library.entries[0]?.title) {
      first = true;
      void picture("first-title");
    }
    if (!complete && library.scanComplete) {
      complete = true;
      clearInterval(timer);
      console.log(`TIMING scan-gap ${Math.max(longest, performance.now() - previous).toFixed(2)} t ${Date.now()}`);
      void picture("all-read");
    }
    if (found && dirty && !s.dirty && s.draft) void picture("save");
    dirty = s.dirty;
  });
  effect(() => {
    const f = liveFind();
    if (!found && f.state.open && f.state.query === "lorem" && f.matches.length) {
      found = true;
      void picture("find");
    }
  });
}, 10);
