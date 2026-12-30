/**
 * What makes a new Prayer, the same for "New prayer" and saving an import:
 * Title (and what the dialog adds), then everything else under "More details".
 * The file name follows the title until it is typed.
 */
import { storedMeta } from "@orthodox-prayer-toolkit/editor/prayerEdit/variants";
import { signal, Text, View, type JSX } from "nsh";
import { freePrayerId, prayerIdFromTitle, prayerIdKey, prayerIdProblem } from "@orthodox-prayer-toolkit/core";
import { Button } from "../../ui/Button";
import { TextField } from "../../ui/Field";
import { Disclosure } from "../../ui/Disclosure";
import { pick } from "../../app/store";
import type { VariantMeta } from "@orthodox-prayer-toolkit/core";

/** What a language of the new Prayer says. */
export type LanguageValues = Pick<VariantMeta, "title" | "source" | "license">;
export type PrayerValues = { id: string | null; type: string; tone: string; book: string; occasion: string };

/** A tone is one of the eight, or none; what else is typed stays and is named. */
export const toneError = (tone: string): string | null => (/^[1-8]?$/.test(tone.trim()) ? null : "1 to 8");

export const EMPTY_PRAYER: PrayerValues = { id: null, type: "prayer", tone: "", book: "", occasion: "" };

/** Why `id` cannot name the file among `taken` (the other Prayers'), or null. */
export function fileNameProblem(id: string, taken: Iterable<string>): string | null {
  const key = prayerIdKey(id);
  return prayerIdProblem(id) ?? ([...taken].some((t) => prayerIdKey(t) === key) ? `“${id}” is already in the Library.` : null);
}

/** A file name for this title that is a name at all, also for a title in another script. */
function idFromTitle(title: string, taken: Iterable<string>): string {
  if (!title.trim()) return "";
  return prayerIdFromTitle(title) || freePrayerId("prayer", taken);
}

/** The state of one form; `reset` starts it over. */
export function createPrayerForm() {
  const values = signal<PrayerValues>(EMPTY_PRAYER);
  const languages = signal<Record<string, LanguageValues>>({});
  /** The first language: its title names the file. */
  const main = signal("");
  const details = signal(false);
  /** Submit was pressed: what is missing is marked. */
  const attempted = signal(false);
  /** Why the last save failed; gone with the next change. */
  const problem = signal<string | null>(null);
  const takenIds = pick((s) => new Set(s.sidebarEntries.flatMap((e) => (e.id ? [e.id] : []))));

  const language = (key: string): LanguageValues => languages()[key] ?? { title: "", source: "", license: "" };
  const id = () => values().id ?? idFromTitle(language(main()).title, takenIds());
  const isTaken = () => id() !== "" && [...takenIds()].some((t) => prayerIdKey(t) === prayerIdKey(id()));
  const titled = () => Object.values(languages()).every((l) => l.title.trim() !== "");
  // An empty one is said where the titles are there and it is still refused.
  const idError = () => {
    if (id() === "") return titled() && (values().id !== undefined || attempted()) ? "Enter a file name." : null;
    return fileNameProblem(id(), takenIds());
  };

  return {
    values,
    languages,
    main,
    details,
    attempted,
    problem,
    language,
    id,
    idError,
    isTaken,
    taken: takenIds,
    set(patch: Partial<PrayerValues>): void {
      problem.set(null);
      values.set({ ...values(), ...patch });
    },
    setLanguage(key: string, patch: Partial<LanguageValues>): void {
      problem.set(null);
      languages.set({ ...languages(), [key]: { ...language(key), ...patch } });
    },
    reset(next: { values?: Partial<PrayerValues>; languages: Record<string, LanguageValues> }): void {
      values.set({ ...EMPTY_PRAYER, ...next.values });
      languages.set(next.languages);
      main.set(Object.keys(next.languages)[0] ?? "");
      details.set(false);
      attempted.set(false);
      problem.set(null);
    },
    /** Whether it can be written; if not, shows what is wrong. */
    check(): boolean {
      attempted.set(true);
      const typed = values().type.trim() !== "";
      const toned = toneError(values().tone) === null;
      const ok = titled() && typed && toned && id() !== "" && idError() === null;
      if (!typed || !toned || (idError() !== null && !isTaken())) details.set(true);
      return ok;
    },
    /** The Prayer's own fields as they are stored. */
    meta() {
      const v = values();
      const tone = Number(v.tone.trim());
      return {
        id: id(),
        type: v.type.trim(),
        tone: tone >= 1 && tone <= 8 ? tone : undefined,
        book: v.book.trim(),
        occasion: v.occasion.trim(),
      };
    },
    /** A language's fields as they are stored: license and source may stay unsaid. */
    stored(key: string): LanguageValues {
      const l = language(key);
      return { title: l.title.trim(), license: storedMeta("license", l.license.trim()), source: storedMeta("source", l.source.trim()) };
    },
  };
}

export function PrayerForm(props: {
  form: ReturnType<typeof createPrayerForm>;
  /** testID prefix ("new", "save"). */
  name: string;
  /** Key and name of each language; a name shows when there are several. */
  languages: readonly { key: string; label: string }[];
  onSubmit: () => void;
  /** Between the titles and "More details" (the Language field). */
  children?: JSX.Element;
  /** At the end of "More details". */
  more?: JSX.Element;
}) {
  const form = props.form;
  const several = () => props.languages.length > 1;
  const testID = (field: string, key: string) => `${props.name}-${field}${key === form.main() ? "" : `:${key}`}`;
  const needed = (text: string) => (form.attempted() && text.trim() === "" ? "Needed" : null);
  const Name = (p: { label: string }) => (
    <If when={several()}>
      <Text class="text-xs font-semibold text-muted-foreground">{p.label}</Text>
    </If>
  );

  return (
    <View class="gap-3">
      <Each of={props.languages} key={(l) => l.key}>
        {(l, i) => (
          <View class="gap-1">
            <Name label={l().label} />
            <TextField
              label="Title"
              testID={testID("title", l().key)}
              autoFocus={i() === 0}
              value={form.language(l().key).title}
              error={needed(form.language(l().key).title)}
              onChange={(title) => form.setLanguage(l().key, { title })}
              onSubmit={props.onSubmit}
            />
          </View>
        )}
      </Each>
      {/* With the details open the field itself says it; a taken name is offered here either way. */}
      <If when={form.idError() && (form.isTaken() || !form.details())}>
        <View class="flex-row items-center justify-between gap-2">
          <Text role="alert" class="min-w-0 flex-1 text-xs text-brand">
            {form.idError() ?? ""}
          </Text>
          <If when={form.isTaken()}>
            <Button size="compact" testID="use-free-id" onPress={() => form.set({ id: freePrayerId(form.id(), form.taken()) })}>
              {`Use ${freePrayerId(form.id(), form.taken())}`}
            </Button>
          </If>
        </View>
      </If>
      {props.children}
      <Disclosure label="More details" testID={`${props.name}-details`} open={form.details()} onToggle={() => form.details.set(!form.details())} />
      <If when={form.details()}>
        <View class="gap-2">
          <Each of={props.languages} key={(l) => l.key}>
            {(l) => (
              <View class="gap-1">
                <Name label={l().label} />
                <View class="flex-row gap-4">
                  <TextField
                    class="min-w-0 flex-1"
                    label="Source"
                    testID={testID("source", l().key)}
                    placeholder="Book or website"
                    value={form.language(l().key).source}
                    onChange={(source) => form.setLanguage(l().key, { source })}
                    onSubmit={props.onSubmit}
                  />
                  <TextField
                    class="min-w-0 flex-1"
                    label="License"
                    testID={testID("license", l().key)}
                    placeholder="e.g. CC BY 4.0"
                    value={form.language(l().key).license}
                    onChange={(license) => form.setLanguage(l().key, { license })}
                    onSubmit={props.onSubmit}
                  />
                </View>
              </View>
            )}
          </Each>
          <View class="flex-row gap-4">
            <TextField class="min-w-0 flex-1" label="Type" placeholder="prayer, troparion" value={form.values().type} error={needed(form.values().type)} onChange={(type) => form.set({ type })} />
            <TextField class="min-w-0 flex-1" label="Tone" placeholder="1–8" value={form.values().tone} error={toneError(form.values().tone)} onChange={(tone) => form.set({ tone })} />
          </View>
          <View class="flex-row gap-4">
            <TextField class="min-w-0 flex-1" label="Book" placeholder="horologion, menaion" value={form.values().book} onChange={(book) => form.set({ book })} />
            <TextField class="min-w-0 flex-1" label="Occasion" value={form.values().occasion} onChange={(occasion) => form.set({ occasion })} />
          </View>
          <TextField
            label="File name"
            testID={`${props.name}-file-name`}
            value={form.id()}
            error={form.isTaken() ? null : form.idError()}
            onChange={(id) => form.set({ id })}
          />
          {props.more}
        </View>
      </If>
      <If when={form.problem()}>
        <Text role="alert" testID={`${props.name}-problem`} class="text-sm text-brand">
          {form.problem() ?? ""}
        </Text>
      </If>
    </View>
  );
}
