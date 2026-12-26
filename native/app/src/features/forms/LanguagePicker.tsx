/**
 * The one field for a language: the Library's, then the known ones, by name.
 * Codes are typed only behind "Other language…".
 */
import { effect, signal, Text, untracked, View } from "nsh";
import { KNOWN_LANGUAGES, variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { parseVariantKey, variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { TextField } from "../../ui/Field";
import { Select } from "../../ui/Select";

const OTHER = "__other";
const NONE = "__none";

export function LanguagePicker(props: {
  /** What it starts with. */
  value: ActiveVariant | null;
  /** The choice; null while there is none (or it is taken). `typed`: still being written. */
  onChange: (value: ActiveVariant | null, typed: boolean) => void;
  /** A typed field was left. */
  onDone?: () => void;
  /** The Library's languages: offered first. */
  library: readonly ActiveVariant[];
  /** Languages that cannot be chosen again. */
  taken?: readonly ActiveVariant[];
  /** `value` is being changed: typing another starts from it. */
  edits?: boolean;
  /** A first entry that chooses no language ("None"). */
  none?: string;
  label?: string;
  testID?: string;
  class?: string;
}) {
  const start = untracked(() => props.value);
  const picked = signal(start ? variantKey(start) : "");
  const code = signal("");
  const variant = signal("");
  /** Typed into the search: "Other language…" stays findable for what is not listed. */
  const query = signal("");
  // A value set from outside (the list arrived, another field was saved).
  effect(() => {
    const value = props.value;
    untracked(() => {
      if (value && picked() !== OTHER) picked.set(variantKey(value));
    });
  });

  const isTaken = (v: ActiveVariant) => (props.taken ?? []).some((t) => variantKey(t) === variantKey(v));
  const options = () => {
    const own = new Map<string, ActiveVariant>();
    for (const v of [...(start ? [start] : []), ...props.library]) own.set(variantKey(v), v);
    const known = KNOWN_LANGUAGES.map((lang) => ({ lang, variant: "standard" })).filter((v) => !own.has(variantKey(v)));
    // Named among all of them: two of one language are told apart.
    const all = [...own.values(), ...known, ...(props.taken ?? [])];
    const named = (list: ActiveVariant[]) =>
      list
        .filter((v) => !isTaken(v))
        .map((v) => ({ value: variantKey(v), label: variantName(v, all) }))
        .sort((a, b) => a.label.localeCompare(b.label));
    return [
      ...(props.none ? [{ value: NONE, label: props.none }] : []),
      ...named([...own.values()]),
      ...named(known),
      { value: OTHER, label: "Other language…", keywords: query() ? [query()] : undefined },
    ];
  };

  const other = (): ActiveVariant | null => {
    const lang = code().trim();
    return lang ? { lang, variant: variant().trim() || "standard" } : null;
  };
  const report = () => {
    const key = untracked(picked);
    if (key === NONE) return props.onChange(null, false);
    const value = key === OTHER ? untracked(other) : parseVariantKey(key);
    props.onChange(value && !isTaken(value) ? value : null, key === OTHER);
  };

  return (
    <View class={`gap-2 ${props.class ?? ""}`}>
      <Select
        label={props.label ?? "Language"}
        testID={props.testID}
        placeholder={props.none ?? "Choose a language"}
        options={options()}
        value={picked() || null}
        searchable
        onQuery={(q) => query.set(q)}
        onChange={(key) => {
          if (!key) return;
          // A new variant of the same language keeps its code.
          if (key === OTHER && props.edits && start && !untracked(code)) {
            code.set(start.lang);
            variant.set(start.variant === "standard" ? "" : start.variant);
          }
          picked.set(key);
          report();
        }}
      />
      <If when={picked() === OTHER}>
        <View class="flex-row gap-2">
          <TextField
            class="min-w-0 flex-1"
            label="Language code"
            testID="language-code"
            placeholder="e.g. cu"
            autoFocus
            value={code()}
            error={other() && isTaken(other()!) ? "Already there" : null}
            onChange={(v) => {
              code.set(v);
              report();
            }}
            onBlur={() => props.onDone?.()}
            onSubmit={() => props.onDone?.()}
          />
          <TextField
            class="min-w-0 flex-1"
            label="Variant"
            testID="language-variant"
            value={variant()}
            onChange={(v) => {
              variant.set(v);
              report();
            }}
            onBlur={() => props.onDone?.()}
            onSubmit={() => props.onDone?.()}
          />
        </View>
      </If>
    </View>
  );
}
