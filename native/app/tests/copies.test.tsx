/** What the recovery copies send to the writer: only what changed, and never a piece it dropped. */
import { expect, test } from "nsh/test";
import { createCopies, type CopyStore, type Work } from "../src/recovery/copies";

/** The writer's side: like `toolkit-native`, it keeps only the pieces of the last write. */
function disk() {
  const files = new Map<string, string>();
  const cache = new Map<string, Map<number, string>>();
  const sent = { pieces: 0 };
  let failed = false;
  const claimed: string[] = [];
  const store: CopyStore = {
    owner: () => "me",
    write(name, texts, runs, ids, fresh) {
      const held = new Map(cache.get(name));
      ids.forEach((id, i) => held.set(id, fresh[i]!));
      sent.pieces = ids.length;
      const piece = (id: number) => {
        const text = held.get(id);
        if (text === undefined) failed = true;
        return text;
      };
      files.set(name, texts.map((text, i) => text + (runs[i] ?? []).map(piece).join(",")).join(""));
      cache.set(name, new Map(runs.flat().map((id) => [id, held.get(id)!])));
    },
    remove: (name) => void files.delete(name),
    settle: () => {},
    // As the writer: said once.
    failed: () => {
      const said = failed;
      failed = false;
      return said;
    },
    leftovers: () => [],
    claim: (name) => void claimed.push(name),
    read: (name) => files.get(name) ?? null,
    setAside: () => "",
  };
  return { store, files, sent, claimed, fail: () => (failed = true) };
}

test("a long list: each change sends what the writer does not have", async () => {
  const { store, files, sent } = disk();
  const first = Array.from({ length: 300 }, (_, n) => ({ n, text: `Block ${n}` }));
  let blocks = first;
  const work: Work = {
    key: "k",
    read: () => ({ kind: "prayer", root: "/l", path: "p.json", id: "p", title: "P", data: { blocks }, lists: [blocks], same: [blocks] }),
  };
  const copies = createCopies({ store, work: () => [work], onProblem: () => {} });
  const written = async (): Promise<unknown> => {
    await copies.now();
    expect(files.size).toBe(1);
    return (JSON.parse([...files.values()][0]!) as { data: { blocks: unknown } }).data.blocks;
  };

  expect(await written()).toEqual(first);
  expect(sent.pieces).toBe(300);

  blocks = first.map((b) => (b.n === 5 ? { n: 5, text: "changed" } : b));
  expect(await written()).toEqual(blocks);
  expect(sent.pieces).toBe(1);

  // Undo: the writer dropped the old Block, so it is sent again.
  blocks = first;
  expect(await written()).toEqual(first);
  expect(sent.pieces).toBe(1);

  blocks = first.slice(100);
  expect(await written()).toEqual(blocks);
  expect(sent.pieces).toBe(0);

  blocks = [...first, first[0]!];
  expect(await written()).toEqual(blocks);
  expect(sent.pieces).toBe(100);
});

test("what a restored draft takes the place of goes only once its copy is on the disk", async () => {
  const { store, files, fail } = disk();
  files.set("old~1.json", "{}");
  const blocks = [{ text: "Amen." }];
  let unsaved = true;
  const work: Work = {
    key: "k",
    read: () => ({ kind: "prayer", root: "/l", path: "p.json", id: "p", title: "P", data: { blocks }, lists: [blocks], same: [blocks] }),
  };
  // A disk that takes nothing: the writer says so after each write.
  let full = true;
  const write = store.write;
  store.write = (...args) => (full ? void fail() : write(...args));
  let told = 0;
  const copies = createCopies({ store, work: () => (unsaved ? [work] : []), onProblem: () => told++ });
  const older = { kind: "prayer" as const, root: "/l", path: "p.json", id: "p", title: "P", name: "old~1.json", time: 0, data: {} };

  copies.supersede("k", [older]);
  await copies.now();
  expect([...files.keys()]).toEqual(["old~1.json"]);
  expect(told).toBe(1);

  full = false;
  await copies.now();
  expect(files.size).toBe(1);
  expect(files.has("old~1.json")).toBe(false);

  // Undone or saved before a new copy could be written: the old one goes too.
  files.set("old~1.json", "{}");
  unsaved = false;
  copies.supersede("k", [older]);
  copies.sweep();
  expect([...files.keys()]).toEqual([]);
});

test("a leftover beside the others: claimed and given back only when it was written", () => {
  const { store, files, claimed, fail } = disk();
  const copies = createCopies({ store, work: () => [], onProblem: () => {} });
  const old = { name: "gone~a.json", kind: "prayer" as const, root: "/l", path: "p.json", id: "p", title: "P", time: 7, data: { layout: 1 } };

  const rest = copies.add(old)!;
  expect(rest.name).not.toBe(old.name);
  expect(claimed).toEqual([rest.name]);
  expect((JSON.parse(files.get(rest.name)!) as { time: number }).time).toBe(7);

  fail();
  expect(copies.add(old)).toBeNull();
  expect(claimed).toEqual([rest.name]);
});
