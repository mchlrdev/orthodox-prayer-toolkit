/** A language for an import: one the Library has, or another, typed. */
import { effect, signal, untracked, View } from "nsh";
import { parseVariantKey, variantKey, variantLabel, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { Select } from "../../ui/Select";
import { LanguageFields } from "./LanguageFields";

const OTHER = "__other";

export function LanguagePicker(props: {
  /** What it starts with. */
  value: ActiveVariant | null;
  /** The choice; null while there is none (or it is taken). */
  onChange: (value: ActiveVariant | null) => void;
  /** The Library's languages. */
  library: readonly ActiveVariant[];
  /** Languages that cannot be chosen again. */
  taken?: readonly ActiveVariant[];
  /** `value` is being changed: typing another starts from it. */
  edits?: boolean;
  label?: string;
  testID: string;
  class?: string;
}) {
  const start = untracked(() => props.value);
  const picked = signal(start ? variantKey(start) : "");
  /** What the typed fields say. */
  let typed: ActiveVariant | null = null;
  // A value set from outside (the list arrived).
  effect(() => {
    const value = props.value;
    untracked(() => {
      if (value && picked() !== OTHER) picked.set(variantKey(value));
    });
  });

  const isTaken = (v: ActiveVariant) => (props.taken ?? []).some((t) => variantKey(t) === variantKey(v));
  const own = () => {
    const all = new Map<string, ActiveVariant>();
    for (const v of [...(start ? [start] : []), ...props.library]) if (!isTaken(v)) all.set(variantKey(v), v);
    return [...all.values()];
  };
  /** Nothing to choose from: the fields alone. */
  const bare = () => own().length === 0;

  return (
    <View class={`gap-2 ${props.class ?? ""}`}>
      <If when={!bare()}>
        <Select
          label={props.label ?? "Language"}
          testID={props.testID}
          placeholder="Choose a language"
          options={[...own().map((v) => ({ value: variantKey(v), label: variantLabel(v) })), { value: OTHER, label: "Other language…" }]}
          value={picked() || null}
          onChange={(key) => {
            if (!key) return;
            picked.set(key);
            // A new edition of the same language keeps its code.
            if (key === OTHER) typed = props.edits && start ? start : null;
            props.onChange(key === OTHER ? null : parseVariantKey(key));
          }}
        />
      </If>
      <If when={picked() === OTHER || bare()}>
        <LanguageFields
          testID={props.testID}
          value={props.edits ? start : null}
          edition="standard"
          taken={props.taken}
          autoFocus={picked() === OTHER}
          onChange={(value) => props.onChange(value)}
        />
      </If>
    </View>
  );
}
