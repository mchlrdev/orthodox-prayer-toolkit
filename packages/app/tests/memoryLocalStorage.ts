/** Replace globalThis.localStorage with an in-memory one; returns its map. */
export function memoryLocalStorage(): Map<string, string> {
  const map = new Map<string, string>();
  // defineProperty, not vi.stubGlobal: reading Node's own localStorage warns.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      get length() {
        return map.size;
      },
      key: (i: number) => [...map.keys()][i] ?? null,
    },
  });
  return map;
}
