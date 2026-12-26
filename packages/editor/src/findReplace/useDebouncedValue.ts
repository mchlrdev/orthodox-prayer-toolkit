import { useEffect, useState } from "react";

/** `value` once it has stood still for `wait` milliseconds. */
export function useDebouncedValue<T>(value: T, wait: number): [T] {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(() => value), wait);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return [debounced];
}
