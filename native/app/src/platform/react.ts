/**
 * The few React hooks the shared session code uses, on nsh signals. Aliased as
 * `react` in nsh.json, so `usePrayerSession` and `useFindReplace` run here
 * unchanged. `createHookStore` is the "component": it re-runs the hook after a
 * state change and publishes the result as a signal.
 */
import { signal, untracked, type Accessor, type Signal } from "nsh";

type Cleanup = void | (() => void);
type Effect = { deps: readonly unknown[] | undefined; cleanup: Cleanup; next: (() => Cleanup) | null };

type Host = {
  hooks: unknown[];
  index: number;
  effects: Effect[];
  dirty: boolean;
  invalidate: () => void;
};

let current: Host | null = null;

function host(): Host {
  if (!current) throw new Error("A hook ran outside createHookStore");
  return current;
}

function changed(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  if (!a || !b || a.length !== b.length) return true;
  return a.some((value, i) => !Object.is(value, b[i]));
}

type SetState<T> = (next: T | ((previous: T) => T)) => void;

export function useState<T>(initial: T | (() => T)): [T, SetState<T>] {
  const h = host();
  const i = h.index++;
  if (!h.hooks[i]) {
    const cell = {
      value: typeof initial === "function" ? (initial as () => T)() : initial,
      set: (next: T | ((previous: T) => T)) => {
        const value = typeof next === "function" ? (next as (previous: T) => T)(cell.value) : next;
        if (Object.is(value, cell.value)) return;
        cell.value = value;
        h.invalidate();
      },
    };
    h.hooks[i] = cell;
  }
  const cell = h.hooks[i] as { value: T; set: SetState<T> };
  return [cell.value, cell.set];
}

export type RefObject<T> = { current: T };

export function useRef<T>(initial: T): RefObject<T>;
export function useRef<T>(initial: T | null): RefObject<T | null>;
export function useRef<T>(initial: T): RefObject<T> {
  const h = host();
  const i = h.index++;
  h.hooks[i] ??= { current: initial };
  return h.hooks[i] as RefObject<T>;
}

export function useMemo<T>(make: () => T, deps: readonly unknown[]): T {
  const h = host();
  const i = h.index++;
  const memo = h.hooks[i] as { deps: readonly unknown[]; value: T } | undefined;
  if (memo && !changed(memo.deps, deps)) return memo.value;
  const value = make();
  h.hooks[i] = { deps, value };
  return value;
}

export function useCallback<F>(fn: F, deps: readonly unknown[]): F {
  return useMemo(() => fn, deps);
}

export function useEffect(effect: () => Cleanup, deps?: readonly unknown[]): void {
  const h = host();
  const i = h.index++;
  let record = h.hooks[i] as Effect | undefined;
  if (!record) {
    record = { deps, cleanup: undefined, next: effect };
    h.hooks[i] = record;
    h.effects.push(record);
    return;
  }
  if (changed(record.deps, deps)) {
    record.deps = deps;
    record.next = effect;
  }
}

export const useLayoutEffect = useEffect;

export function useSyncExternalStore<T>(subscribe: (listener: () => void) => () => void, snapshot: () => T): T {
  const [, bump] = useState(0);
  useEffect(() => subscribe(() => bump((n) => n + 1)), [subscribe]);
  return snapshot();
}

export type HookStore<T> = {
  /** Reactive: the latest result, for bindings. */
  value: Accessor<T>;
  /** For handlers: renders first when a change is still pending. */
  now: () => T;
  /** Re-run the hook (an argument from outside changed). */
  invalidate: () => void;
  dispose: () => void;
};

export function createHookStore<T>(hook: () => T): HookStore<T> {
  let scheduled = false;
  let rendering = false;
  let disposed = false;
  const h: Host = {
    hooks: [],
    index: 0,
    effects: [],
    dirty: false,
    invalidate: () => {
      if (disposed) return;
      h.dirty = true;
      if (rendering || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (h.dirty) flush();
      });
    },
  };

  let latest!: T;
  const render = () => {
    const previous = current;
    current = h;
    h.index = 0;
    try {
      latest = hook();
    } finally {
      current = previous;
    }
  };

  const runEffects = () => {
    for (const effect of h.effects) {
      const next = effect.next;
      if (!next) continue;
      effect.next = null;
      if (typeof effect.cleanup === "function") effect.cleanup();
      effect.cleanup = next();
    }
  };

  const work = () => {
    rendering = true;
    try {
      // Effects may set state again; settle before publishing.
      for (let pass = 0; pass < 25; pass++) {
        h.dirty = false;
        render();
        runEffects();
        if (!h.dirty) return;
      }
      throw new Error("A hook kept changing its own state");
    } finally {
      rendering = false;
    }
  };

  let published: Signal<T>;
  const flush = () => {
    if (rendering || disposed) return;
    untracked(work);
    published.set(latest);
  };

  untracked(work);
  published = signal<T>(latest, { equals: false });

  return {
    value: published,
    now: () => {
      if (h.dirty) flush();
      return latest;
    },
    invalidate: h.invalidate,
    dispose: () => {
      disposed = true;
      for (const effect of h.effects) if (typeof effect.cleanup === "function") effect.cleanup();
    },
  };
}
