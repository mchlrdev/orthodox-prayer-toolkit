/**
 * A small typed schema builder: one definition gives the argument type, the
 * runtime check (with messages an agent can act on) and the JSON Schema.
 */

export type JsonSchema = { [key: string]: unknown };

export type Schema<T> = {
  json: JsonSchema;
  /** Why `value` does not fit, or null. `path` names the value in messages. */
  check: (value: unknown, path: string) => string | null;
  optional?: true;
  /** Type carrier only. */
  _type?: T;
};

export type OptionalSchema<T> = Schema<T> & { optional: true };
export type Infer<S> = S extends Schema<infer T> ? T : never;

type Meta = { description?: string };

const at = (path: string) => path || "arguments";
const described = (json: JsonSchema, meta?: Meta): JsonSchema =>
  meta?.description ? { ...json, description: meta.description } : json;
const make = <T>(json: JsonSchema, check: Schema<T>["check"]): Schema<T> => ({ json, check });

export function string(meta?: Meta & { minLength?: number; maxLength?: number; pattern?: RegExp }): Schema<string> {
  const json: JsonSchema = { type: "string" };
  if (meta?.minLength !== undefined) json.minLength = meta.minLength;
  if (meta?.maxLength !== undefined) json.maxLength = meta.maxLength;
  if (meta?.pattern) json.pattern = meta.pattern.source;
  return make(described(json, meta), (v, path) => {
    if (typeof v !== "string") return `${at(path)} must be a string`;
    if (meta?.minLength !== undefined && v.length < meta.minLength) return `${at(path)} must not be empty`;
    if (meta?.maxLength !== undefined && v.length > meta.maxLength) {
      return `${at(path)} is longer than ${meta.maxLength} characters`;
    }
    if (meta?.pattern && !meta.pattern.test(v)) return `${at(path)} has an invalid format`;
    return null;
  });
}

export function number(meta?: Meta & { min?: number; max?: number; integer?: boolean }): Schema<number> {
  const json: JsonSchema = { type: meta?.integer ? "integer" : "number" };
  if (meta?.min !== undefined) json.minimum = meta.min;
  if (meta?.max !== undefined) json.maximum = meta.max;
  return make(described(json, meta), (v, path) => {
    if (typeof v !== "number" || !Number.isFinite(v) || (meta?.integer && !Number.isInteger(v))) {
      return `${at(path)} must be ${meta?.integer ? "an integer" : "a number"}`;
    }
    if (meta?.min !== undefined && v < meta.min) return `${at(path)} must be at least ${meta.min}`;
    if (meta?.max !== undefined && v > meta.max) return `${at(path)} must be at most ${meta.max}`;
    return null;
  });
}

export const integer = (meta?: Meta & { min?: number; max?: number }) => number({ ...meta, integer: true });

export function boolean(meta?: Meta): Schema<boolean> {
  return make(described({ type: "boolean" }, meta), (v, path) =>
    typeof v === "boolean" ? null : `${at(path)} must be true or false`,
  );
}

export function literal<const T extends string>(value: T, meta?: Meta): Schema<T> {
  return make(described({ type: "string", const: value }, meta), (v, path) =>
    v === value ? null : `${at(path)} must be "${value}"`,
  );
}

export function oneOfStrings<const T extends string>(values: readonly T[], meta?: Meta): Schema<T> {
  return make(described({ type: "string", enum: [...values] }, meta), (v, path) =>
    values.includes(v as T) ? null : `${at(path)} must be one of ${values.join(", ")}`,
  );
}

export function nullable<T>(inner: Schema<T>, meta?: Meta): Schema<T | null> {
  return make(described({ anyOf: [inner.json, { type: "null" }] }, meta), (v, path) =>
    v === null ? null : inner.check(v, path),
  );
}

export function optional<T>(inner: Schema<T>): OptionalSchema<T | undefined> {
  return {
    json: inner.json,
    optional: true,
    check: (v, path) => (v === undefined ? null : inner.check(v, path)),
  };
}

export function array<T>(item: Schema<T>, meta?: Meta & { min?: number; max?: number }): Schema<T[]> {
  const json: JsonSchema = { type: "array", items: item.json };
  if (meta?.min !== undefined) json.minItems = meta.min;
  if (meta?.max !== undefined) json.maxItems = meta.max;
  return make(described(json, meta), (v, path) => {
    if (!Array.isArray(v)) return `${at(path)} must be an array`;
    if (meta?.min !== undefined && v.length < meta.min) return `${at(path)} needs at least ${meta.min} entry`;
    if (meta?.max !== undefined && v.length > meta.max) return `${at(path)} takes at most ${meta.max} entries`;
    for (let i = 0; i < v.length; i++) {
      const problem = item.check(v[i], `${path}[${i}]`);
      if (problem) return problem;
    }
    return null;
  });
}

export type Shape = Record<string, Schema<unknown>>;
type OptionalKeys<S extends Shape> = { [K in keyof S]: S[K] extends { optional: true } ? K : never }[keyof S];
type Flatten<T> = { [K in keyof T]: T[K] } & {};
export type ObjectType<S extends Shape> = Flatten<
  { [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]> } & { [K in OptionalKeys<S>]?: Infer<S[K]> }
>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An object with exactly these properties (`open` allows more). */
export function object<S extends Shape>(shape: S, meta?: Meta & { open?: boolean }): Schema<ObjectType<S>> {
  const keys = Object.keys(shape);
  const required = keys.filter((k) => !shape[k]!.optional);
  const json: JsonSchema = {
    type: "object",
    properties: Object.fromEntries(keys.map((k) => [k, shape[k]!.json])),
    ...(required.length > 0 ? { required } : {}),
    ...(meta?.open ? {} : { additionalProperties: false }),
  };
  return make(described(json, meta), (v, path) => {
    if (!isRecord(v)) return `${at(path)} must be an object`;
    const child = (key: string) => (path ? `${path}.${key}` : key);
    for (const key of required) {
      if (v[key] === undefined) return `${child(key)} is required`;
    }
    if (!meta?.open) {
      for (const key of Object.keys(v)) {
        if (!Object.prototype.hasOwnProperty.call(shape, key)) {
          return `${child(key)} is unknown; ${at(path)} takes ${keys.join(", ") || "nothing"}`;
        }
      }
    }
    for (const key of keys) {
      const problem = shape[key]!.check(v[key], child(key));
      if (problem) return problem;
    }
    return null;
  });
}

export function record<T>(value: Schema<T>, meta?: Meta): Schema<Record<string, T>> {
  return make(described({ type: "object", additionalProperties: value.json }, meta), (v, path) => {
    if (!isRecord(v)) return `${at(path)} must be an object`;
    for (const [key, entry] of Object.entries(v)) {
      const problem = value.check(entry, path ? `${path}.${key}` : key);
      if (problem) return problem;
    }
    return null;
  });
}

/** Any JSON object; checked by the tool itself. */
export function anyObject(meta?: Meta): Schema<Record<string, unknown>> {
  return make(described({ type: "object" }, meta), (v, path) =>
    isRecord(v) ? null : `${at(path)} must be an object`,
  );
}

export function unknown(meta?: Meta): Schema<unknown> {
  return make(described({}, meta), () => null);
}

/** First alternative that fits wins; the message is the closest one's. */
export function union<T extends Schema<unknown>[]>(options: T, meta?: Meta): Schema<Infer<T[number]>> {
  return make(described({ anyOf: options.map((o) => o.json) }, meta), (v, path) => {
    const problems: string[] = [];
    for (const option of options) {
      const problem = option.check(v, path);
      if (!problem) return null;
      problems.push(problem);
    }
    return problems[problems.length - 1] ?? `${at(path)} is invalid`;
  });
}

/** Objects told apart by the string property `key`. */
export function tagged<const Key extends string, M extends Record<string, Shape>>(
  key: Key,
  variants: M,
  meta?: Meta,
): Schema<{ [K in keyof M & string]: Flatten<Record<Key, K> & ObjectType<M[K]>> }[keyof M & string]> {
  const names = Object.keys(variants);
  const built = new Map(names.map((name) => [name, object({ [key]: literal(name), ...variants[name]! })]));
  const json = described({ type: "object", anyOf: names.map((name) => built.get(name)!.json) }, meta);
  return make(json, (v, path) => {
    if (!isRecord(v)) return `${at(path)} must be an object`;
    const schema = built.get(v[key] as string);
    if (!schema) return `${path ? `${path}.` : ""}${key} must be one of ${names.join(", ")}`;
    return schema.check(v, path);
  }) as never;
}
