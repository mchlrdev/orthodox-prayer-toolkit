import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prayerStore } from "../src/prayerStore";
import { memoryLocalStorage } from "./memoryLocalStorage";

const KEY = "test.prayer-store";
const store = prayerStore<string>(KEY, (value) => (typeof value === "string" ? value : undefined));

describe("prayerStore", () => {
  // Node 26 has a localStorage of its own, Node 22 (CI) none.
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let map: Map<string, string>;
  let writes = 0;

  beforeEach(() => {
    map = memoryLocalStorage();
    const set = localStorage.setItem.bind(localStorage);
    writes = 0;
    localStorage.setItem = (k, v) => {
      writes += 1;
      set(k, v);
    };
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("keeps the same path in two Libraries apart", () => {
    store.write("/one", "a.json", "first");
    store.write("/two", "a.json", "second");
    store.move("/one", "a.json", "b.json");
    expect([store.load("/one", "a.json"), store.load("/one", "b.json"), store.load("/two", "a.json")]).toEqual([undefined, "first", "second"]);
    store.remove("/two", "a.json");
    expect(store.load("/one", "b.json")).toBe("first");
    expect(store.load("/two", "a.json")).toBeUndefined();
  });

  it.each(["{broken", "[]", '["a"]', "3", '"text"', "null"])("reads %s as empty", (raw) => {
    map.set(KEY, raw);
    expect(store.load("/lib", "a.json")).toBeUndefined();
    expect(store.load("0", "a.json")).toBeUndefined();
  });

  it.each(["x", 3, null, ["x"]])("reads a Library holding %j as empty, beside a sound one", (broken) => {
    map.set(KEY, JSON.stringify({ "/bad": broken, "/lib": { "a.json": "kept" } }));
    expect(store.load("/bad", "0")).toBeUndefined();
    expect(store.load("/lib", "a.json")).toBe("kept");
  });

  it("drops the Library with its last entry", () => {
    store.write("/lib", "a.json", "x");
    store.write("/other", "a.json", "y");
    store.remove("/lib", "a.json");
    expect(map.get(KEY)).toBe('{"/other":{"a.json":"y"}}');
  });

  it("writes nothing for a move to the same path or from a path with nothing stored", () => {
    store.write("/lib", "a.json", "x");
    writes = 0;
    store.move("/lib", "a.json", "a.json");
    store.move("/lib", "b.json", "a.json");
    store.move("/none", "a.json", "b.json");
    store.remove("/lib", "b.json");
    expect(writes).toBe(0);
    expect(store.load("/lib", "a.json")).toBe("x");
  });

  it("stores by Library, then Prayer path", () => {
    store.write("/lib", "a.json", "x");
    store.write("/lib", "sub/b.json", "y");
    expect(map.get(KEY)).toBe('{"/lib":{"a.json":"x","sub/b.json":"y"}}');
  });
});
