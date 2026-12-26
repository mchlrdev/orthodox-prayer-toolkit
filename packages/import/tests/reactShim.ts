/** React's hooks for the parts under test, without a renderer. */
export const react = (() => {
  type Slot = { value?: unknown; current?: unknown; deps?: readonly unknown[] };
  let slots: Slot[] = [];
  let at = 0;
  let effects: Array<() => void> = [];
  let again = () => {};
  const changed = (slot: Slot, deps?: readonly unknown[]) =>
    !deps || !slot.deps || deps.length !== slot.deps.length || deps.some((d, i) => !Object.is(d, slot.deps![i]));
  const useMemo = <T>(make: () => T, deps: readonly unknown[]): T => {
    const slot = (slots[at++] ??= {});
    if (changed(slot, deps)) Object.assign(slot, { value: make(), deps });
    return slot.value as T;
  };
  return {
    useState<T>(initial: T | (() => T)) {
      const slot = (slots[at] ??= { value: typeof initial === "function" ? (initial as () => T)() : initial });
      at++;
      const set = (next: T | ((previous: T) => T)) => {
        const value = typeof next === "function" ? (next as (p: T) => T)(slot.value as T) : next;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        again();
      };
      return [slot.value as T, set] as const;
    },
    useRef<T>(initial: T) {
      const slot = (slots[at++] ??= { current: initial });
      return slot as { current: T };
    },
    useMemo,
    useCallback: <F>(fn: F, deps: readonly unknown[]) => useMemo(() => fn, deps),
    useEffect(effect: () => void, deps?: readonly unknown[]) {
      const slot = (slots[at++] ??= {});
      if (!changed(slot, deps)) return;
      slot.deps = deps;
      effects.push(effect);
    },
    /** Renders now and after every change of state; returns a render on demand. */
    mount(hook: () => void) {
      slots = [];
      let queued = false;
      const render = () => {
        queued = false;
        at = 0;
        effects = [];
        hook();
        for (const effect of effects) effect();
      };
      again = () => {
        if (queued) return;
        queued = true;
        queueMicrotask(render);
      };
      render();
    },
  };
})();

/** The same numbers for the same seed. */
export function random(seed: number): (n: number) => number {
  let a = seed + 1;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
