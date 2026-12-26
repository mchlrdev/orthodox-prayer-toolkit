/** New library (NewLibraryModal.tsx). */
import { effect, signal, untracked, View } from "nsh";
import { normalizeLibraryManifest, type LibraryManifest } from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { Button } from "../../ui/Button";
import { TextField } from "../../ui/Field";
import { Modal } from "../../ui/Modal";
import { pick, session } from "../../app/store";
import { newLibrary } from "../../app/ui";
import { LanguagePicker } from "../forms/LanguagePicker";

const EMPTY = { name: "", description: "", language: { lang: "de", variant: "standard" } as ActiveVariant | null };

function toManifest(draft: typeof EMPTY): LibraryManifest {
  const raw: LibraryManifest = {};
  const description = draft.description.trim();
  if (description) raw.description = description;
  if (draft.language) raw.defaultVariant = draft.language;
  return normalizeLibraryManifest(raw);
}

export function NewLibraryDialog() {
  const draft = signal(EMPTY);
  const creating = signal(false);
  const busy = pick((s) => s.busy);
  const root = pick((s) => s.library?.root ?? null);
  effect(() => {
    if (newLibrary())
      untracked(() => {
        draft.set(EMPTY);
        unfinished.set(false);
      });
  });

  // It goes once a Library opens: at once, or after the unsaved changes' answer.
  let openedIn: string | null = null;
  effect(() => {
    if (newLibrary()) openedIn = untracked(root);
  });
  effect(() => {
    const now = root();
    untracked(() => {
      if (newLibrary() && now !== null && now !== openedIn) newLibrary.set(false);
    });
  });
  const set = (patch: Partial<typeof EMPTY>) => draft.update((d) => ({ ...d, ...patch }));
  const nameError = () => {
    const name = draft().name.trim();
    if (name === "." || name === "..") return `“${name}” cannot be used as a name`;
    return /[/\\]/.test(name) ? "A name cannot contain / or \\" : null;
  };
  const nameOk = () => draft().name.trim() !== "" && nameError() === null;
  /** "Other language…" without a code yet. */
  const unfinished = signal(false);
  const canCreate = () => nameOk() && !unfinished() && !busy() && !creating();

  const create = async () => {
    if (!canCreate()) return;
    creating.set(true);
    try {
      await session().createLibrary({ name: draft().name.trim(), manifest: toManifest(draft()) });
    } finally {
      creating.set(false);
    }
  };

  return (
    <Modal
      open={newLibrary()}
      title="New library"
      size="md"
      footerFlush
      onClose={() => newLibrary.set(false)}
      footer={
        <>
          <Button disabled={creating()} onPress={() => newLibrary.set(false)}>
            Cancel
          </Button>
          <Button variant="filled" testID="choose-location" loading={creating() || busy()} disabled={!canCreate()} onPress={() => void create()}>
            Choose location…
          </Button>
        </>
      }
    >
      <View class="gap-2.5">
        <TextField
          label="Library name"
          testID="library-name"
          autoFocus
          value={draft().name}
          onChange={(name) => set({ name })}
          onSubmit={() => void create()}
          error={nameError()}
        />
        <TextField
          label="Description"
          multiline
          rows={2}
          value={draft().description}
          onChange={(description) => set({ description })}
        />
        <If when={newLibrary()}>
          <LanguagePicker
            label="Default language"
            testID="library-language"
            library={[]}
            value={EMPTY.language}
            none="None"
            onChange={(language, typed) => {
              unfinished.set(typed && language === null);
              set({ language });
            }}
          />
        </If>
      </View>
    </Modal>
  );
}
