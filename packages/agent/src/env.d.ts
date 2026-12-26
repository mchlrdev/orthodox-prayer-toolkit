// The only globals the package needs. It runs in QuickJS inside the app and in
// Node under test: no DOM, no Node APIs, no code from strings.
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;
declare const console: { error(...args: unknown[]): void };
