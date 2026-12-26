/** File name, description and the other Prayer fields (PrayerBasicsFields.tsx). */
import { View } from "nsh";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { TextField } from "../../ui/Field";
import { draftField } from "../../ui/draftField";
import { fileNameProblem, toneError } from "./PrayerForm";
import { pick } from "../../app/store";

export function PrayerBasics(props: {
  prayer: Prayer;
  /** The file name is what is to be changed. */
  renaming?: boolean;
  onChange: (prayer: Prayer, options?: { coalesceKey?: string }) => void;
}) {
  /** A field about one key of the Prayer. `patch`: null while the text is not a value. */
  const field = (read: () => string, key: string, patch: (v: string) => Partial<Prayer> | null, required = false) =>
    draftField(
      read,
      (v) => {
        const next = patch(v);
        if (next) props.onChange({ ...props.prayer, ...next }, { coalesceKey: `prayer-basics:${key}` });
      },
      { required, waiting: (v) => ({ of: "prayer", edit: (p) => ({ ...p, ...patch(v) }) }) },
    );
  const id = field(() => props.prayer.id, "id", (v) => ({ id: v }), true);
  const others = pick((s) => s.sidebarEntries.flatMap((e) => (e.id && e.path !== s.selectedPath ? [e.id] : [])).join("\n"));
  const description = field(() => props.prayer.description ?? "", "description", (v) => ({ description: v || undefined }));
  const type = field(() => props.prayer.type, "type", (v) => ({ type: v }), true);
  const book = field(() => props.prayer.book ?? "", "book", (v) => ({ book: v || undefined }));
  const occasion = field(() => props.prayer.occasion ?? "", "occasion", (v) => ({ occasion: v || undefined }));
  const tone = field(
    () => (props.prayer.tone == null ? "" : String(props.prayer.tone)),
    "tone",
    (v) => (toneError(v) === null ? { tone: v.trim() ? Number(v.trim()) : null } : null),
  );

  return (
    // Stack gap "sm"; Mantine's inputs end a couple of points lower than their box.
    <View class="gap-2.5">
      <TextField
        label="File name"
        testID="field-id"
        autoFocus={props.renaming}
        error={id.value().trim() ? fileNameProblem(id.value(), others().split("\n")) : id.missing() ? "Required" : null}
        value={id.value()}
        onChange={id.onChange}
        onBlur={id.onBlur}
        onSubmit={id.onSubmit}
      />
      <TextField
        label="Description"
        multiline
        rows={2}
        value={description.value()}
        onChange={description.onChange}
        onBlur={description.onBlur}
      />
      <View class="flex-row gap-4">
        <TextField
          class="min-w-0 flex-1"
          label="Type"
          placeholder="prayer, troparion"
          error={type.missing() ? "Required" : null}
          value={type.value()}
          onChange={type.onChange}
          onBlur={type.onBlur}
          onSubmit={type.onSubmit}
        />
        <TextField
          class="min-w-0 flex-1"
          label="Tone"
          placeholder="1–8"
          error={toneError(tone.value())}
          value={tone.value()}
          onChange={tone.onChange}
          onBlur={tone.onBlur}
          onSubmit={tone.onSubmit}
        />
      </View>
      <View class="flex-row gap-4">
        <TextField
          class="min-w-0 flex-1"
          label="Book"
          placeholder="horologion, menaion"
          value={book.value()}
          onChange={book.onChange}
          onBlur={book.onBlur}
          onSubmit={book.onSubmit}
        />
        <TextField
          class="min-w-0 flex-1"
          label="Occasion"
          value={occasion.value()}
          onChange={occasion.onChange}
          onBlur={occasion.onBlur}
          onSubmit={occasion.onSubmit}
        />
      </View>
    </View>
  );
}
