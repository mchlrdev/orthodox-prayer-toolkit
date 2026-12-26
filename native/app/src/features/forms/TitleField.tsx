/**
 * The title of a translation being added. It comes filled with the first
 * language's and selected, so typing replaces it; it cannot be left empty.
 */
import { signal } from "nsh";
import { TextField } from "../../ui/Field";

export function TitleField(props: { value: string; size?: "xs"; onChange: (title: string) => void; onSubmit: () => void }) {
  const left = signal(false);
  return (
    <TextField
      size={props.size}
      label="Title"
      testID="new-translation-title"
      selectTextOnFocus
      value={props.value}
      error={left() && !props.value.trim() ? "Required" : null}
      onChange={(v) => props.onChange(v)}
      onBlur={() => left.set(true)}
      onSubmit={() => props.onSubmit()}
    />
  );
}
