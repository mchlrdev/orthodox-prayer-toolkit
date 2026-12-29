/** A language as in the old app: its code and its edition, typed freely. */
import { effect, signal, untracked, View } from "nsh";
import { variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { TextField } from "../../ui/Field";

export function LanguageFields(props: {
  /** What it starts with; follows when it is changed from outside. */
  value?: ActiveVariant | null;
  /** The edition an empty one starts with. */
  edition?: string;
  /** The language typed; null while a field is empty or it is taken. `empty`: both are. */
  onChange: (value: ActiveVariant | null, empty: boolean) => void;
  /** A field was left. */
  onDone?: () => void;
  /** Languages that cannot be typed again. */
  taken?: readonly ActiveVariant[];
  /** The fields' testIDs: `<testID>-code` and `<testID>-edition`. */
  testID?: string;
  autoFocus?: boolean;
  size?: "xs";
}) {
  const start = untracked(() => props.value);
  const code = signal(start?.lang ?? "");
  const edition = signal(start?.variant ?? props.edition ?? "");
  const typed = (): ActiveVariant | null => {
    const lang = code().trim();
    const variant = edition().trim();
    return lang && variant ? { lang, variant } : null;
  };
  const isTaken = (v: ActiveVariant) => (props.taken ?? []).some((t) => variantKey(t) === variantKey(v));
  // A value set from outside (another field was saved, a step was undone).
  effect(() => {
    const value = props.value;
    if (!value) return;
    untracked(() => {
      const now = typed();
      if (now && variantKey(now) === variantKey(value)) return;
      code.set(value.lang);
      edition.set(value.variant);
    });
  });
  const report = () => {
    const value = untracked(typed);
    props.onChange(value && !isTaken(value) ? value : null, !untracked(code).trim() && !untracked(edition).trim());
  };

  const field = (label: string, id: string, text: typeof code, extra: { autoFocus?: boolean; placeholder?: string }) => (
    <TextField
      class="min-w-0 flex-1"
      size={props.size}
      label={label}
      testID={`${props.testID ?? "language"}-${id}`}
      {...extra}
      error={id === "code" && typed() && isTaken(typed()!) ? "Already there" : null}
      value={text()}
      onChange={(v) => {
        text.set(v);
        report();
      }}
      onBlur={() => props.onDone?.()}
      onSubmit={() => props.onDone?.()}
    />
  );

  return (
    <View class="flex-row gap-2">
      {field("Language Code", "code", code, { autoFocus: props.autoFocus, placeholder: "e.g. cu" })}
      {field("Edition", "edition", edition, {})}
    </View>
  );
}
