import { computed, signal, Text, untracked, View } from "nsh";
import {
  addTemplateKind,
  FALLBACK_KIND_STYLE,
  isValidStylePrefixStem,
  KIND_PRESETS,
  resolveLibraryStylePrefixStem,
  kindDisplayLabel,
  moveTemplateKind,
  removeTemplateKind,
  setTemplateKindSpeaker,
  type KindTemplate,
  type LibraryManifest,
} from "@orthodox-prayer-toolkit/core";
import { orderKinds } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { migrationPromptText } from "@orthodox-prayer-toolkit/editor/session";
import { parseVariantKey, variantKey, variantLabel } from "@orthodox-prayer-toolkit/editor/variant";
import { AccordionItem } from "../../ui/Accordion";
import { Button, IconButton } from "../../ui/Button";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Switch } from "../../ui/Choice";
import { Alert, Badge } from "../../ui/Feedback";
import { TextField } from "../../ui/Field";
import { SettingsHub } from "../../ui/SettingsHub";
import { draftField } from "../../ui/draftField";
import { pick, session } from "../../app/store";
import { assistantOn, libraryPane, librarySettings, type LibraryPane } from "../../app/ui";
import { KindStyleFields } from "./KindStyle";
import { AddKind } from "./AddKind";
import { MemoryPane } from "./Memory";
import { Disclosure } from "../../ui/Disclosure";
import { libraryVariants } from "../../import/ui";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import { ShowFile } from "../ShowFile";
import { Leftovers, LEFTOVERS_TITLE, runMigration, type MigrationResult } from "../dialogs/Migration";
import { Select } from "../../ui/Select";
import { recoveryHolds } from "../../recovery";

/** Each field is saved on its own, when it is left: there is no Save button. */
function LibraryPaneView() {
  const manifest = pick((s) => s.library?.manifest ?? null);
  const variants = libraryVariants();
  const migrationNeeded = pick((s) => s.migrationStatus.prayers > 0 || s.migrationStatus.legacyTokens);
  // What was typed for one Library never lands in another.
  const root = untracked(() => session().library?.root);
  const save = (patch: Partial<LibraryManifest>) => {
    if (session().library?.root === root) void session().patchLibraryManifest(patch);
  };

  const description = draftField(
    () => manifest()?.description ?? "",
    (v) => save({ description: v.trim() }),
    { idle: false },
  );
  const stem = draftField(
    () => manifest()?.stylePrefixStem ?? "",
    (v) => {
      if (isValidStylePrefixStem(v.trim())) save({ stylePrefixStem: v.trim() });
    },
    { idle: false },
  );
  const advanced = signal(false);
  const left = signal<MigrationResult | null>(null);
  /** The Library's languages, and the default when no Prayer has it any more. */
  const languages = () => {
    const own = variants().map((v) => ({ value: variantKey(v), label: variantLabel(v) }));
    const chosen = manifest()?.defaultVariant;
    if (chosen && !own.some((o) => o.value === variantKey(chosen))) {
      own.unshift({ value: variantKey(chosen), label: `${variantLabel(chosen)} (not in library)` });
    }
    return own;
  };

  return (
    <View class="gap-2.5">
      <If when={migrationNeeded()}>
        <Migrate onDone={(result) => left.set(result)} />
      </If>
      <If when={left()}>
        <View class="gap-1.5 rounded-lg bg-hover p-2.5">
          <Text class="text-sm font-semibold text-foreground">{LEFTOVERS_TITLE}</Text>
          <Leftovers result={left()!} />
        </View>
      </If>
      <TextField
        label="Description"
        testID="library-description"
        multiline
        rows={2}
        autoFocus
        value={description.value()}
        onChange={description.onChange}
        onBlur={description.onBlur}
      />
      <Select
        label="Default language"
        testID="default-language"
        placeholder="None"
        searchable
        clearable
        options={languages()}
        value={manifest()?.defaultVariant ? variantKey(manifest()!.defaultVariant!) : null}
        onChange={(key) => save({ defaultVariant: (key ? parseVariantKey(key) : null) ?? undefined })}
      />
      {/* The prefix of the style names in exported Word files. */}
      <Disclosure label="Advanced" testID="library-advanced" open={advanced()} onToggle={() => advanced.set(!advanced())} />
      <If when={advanced()}>
        <TextField
          label="Style prefix"
          testID="style-prefix"
          placeholder={resolveLibraryStylePrefixStem(undefined)}
          value={stem.value()}
          onChange={stem.onChange}
          onBlur={stem.onBlur}
          onSubmit={stem.onSubmit}
          right={<Text class="text-sm text-muted-foreground">_</Text>}
          error={isValidStylePrefixStem(stem.value().trim()) ? null : "Letters and digits, starting with a letter"}
        />
      </If>
    </View>
  );
}

/** The one-time move to the current file format, asked on its button. */
function Migrate(props: { onDone: (left: MigrationResult | null) => void }) {
  const status = pick((s) => s.migrationStatus);
  const busy = pick((s) => s.busy);
  const migrate = () => void runMigration().then((left) => props.onDone(left));
  const prompt = () => migrationPromptText(status());
  const blocked = () => status().blocked ?? (recoveryHolds() ? "Restore or discard the unsaved changes first." : null);
  return (
    <View class="gap-2 rounded-lg bg-hover p-2.5">
      <View class="flex-row items-center justify-between gap-2.5">
        <Text class="min-w-0 flex-1 text-sm font-semibold text-foreground">{prompt().title}</Text>
        <Button testID="migrate-library" size="compact" variant="default" disabled={blocked() !== null} loading={busy()} onPress={migrate}>
          {prompt().confirm}
        </Button>
      </View>
      <Each of={prompt().details}>{(d) => <Text class="text-xs text-muted-foreground">{d()}</Text>}</Each>
      <If when={blocked()}>
        <Text class="text-xs text-muted-foreground">{blocked()!}</Text>
      </If>
    </View>
  );
}

function StylesPaneView() {
  const libraryKinds = pick((s) => s.libraryKinds);
  const resolved = pick((s) => s.resolvedStyles);
  const unusedKeys = pick((s) => s.unusedStyleKeys);
  const kinds = computed(() => orderKinds([...KIND_PRESETS, ...libraryKinds()]));
  const unused = computed(() => new Set(unusedKeys()));
  const open = signal<string | null>(null);

  return (
    <View class="gap-4">
      <Each of={kinds()}>
        {(kind) => (
          <AccordionItem
            testID={`style:${kind()}`}
            name={kindDisplayLabel(kind())}
            open={open() === kind()}
            onToggle={() => open.set(open() === kind() ? null : kind())}
            header={
              <View class="flex-row items-center gap-2">
                <Text class="text-sm font-semibold text-popover-foreground">{kindDisplayLabel(kind())}</Text>
                <If when={unused().has(kind())}>
                  <Badge variant="gray">Unused</Badge>
                </If>
              </View>
            }
            actions={
              unused().has(kind()) ? (
                <ConfirmButton
                  size="compact"
                  icon="trash"
                  label={`Remove style of ${kindDisplayLabel(kind())}`}
                  confirm="Remove style"
                  onConfirm={() => {
                    if (open() === kind()) open.set(null);
                    void session().removeLibraryStyle(kind());
                  }}
                >
                  Remove
                </ConfirmButton>
              ) : undefined
            }
          >
            <KindStyleFields
              tags
              style={resolved()[kind()] ?? FALLBACK_KIND_STYLE}
              onChange={(partial) => void session().patchKindStyle(kind(), partial)}
            />
          </AccordionItem>
        )}
      </Each>
      {/* A new Kind is one with a style: every Prayer of the Library is offered it. */}
      <AddKind
        noSpeaker
        listed={libraryKinds().map((id) => ({ id }))}
        libraryKinds={[]}
        onAdd={(def) => {
          void session().patchKindStyle(def.id, {});
          open.set(def.id);
        }}
      />
    </View>
  );
}

function TemplatesPaneView() {
  const templates = pick((s) => s.templates);
  const errors = pick((s) => s.templateErrors);
  const libraryKinds = pick((s) => s.libraryKinds);
  const locked = () => errors().length > 0;
  const open = signal<string | null>(null);
  const newLabel = signal("");
  const creating = signal(false);

  const create = async () => {
    const label = newLabel().trim();
    if (!label || locked()) return;
    creating.set(true);
    try {
      const id = await session().createTemplate({ label });
      if (id) {
        newLabel.set("");
        open.set(id);
      }
    } finally {
      creating.set(false);
    }
  };
  // Edits are functions of the template as it is when the write runs.
  const edit = (id: string, change: (t: KindTemplate) => KindTemplate) => void session().updateTemplate(id, change);

  function Template(item: { id: string }) {
    const template = () => templates().find((t) => t.id === item.id)!;
    const label = draftField(
      () => template()?.label ?? "",
      (next) => {
        if (next.trim() && next.trim() !== template().label) void session().updateTemplate(item.id, { label: next });
        else label.value.set(template().label);
      },
      { idle: false },
    );
    const count = () => template()?.kinds.length ?? 0;
    return (
      <AccordionItem
        testID={`template:${item.id}`}
        name={template()?.label ?? item.id}
        open={open() === item.id}
        onToggle={() => open.set(open() === item.id ? null : item.id)}
        header={
          <View class="flex-row items-center gap-2">
            <Text class="text-sm font-semibold text-popover-foreground">{template()?.label ?? ""}</Text>
            <Text class="text-xs text-muted-foreground">{count() === 1 ? "1 kind" : `${count()} kinds`}</Text>
          </View>
        }
        actions={
          <ConfirmButton
            testID={`delete-template:${item.id}`}
            label={`Delete ${template()?.label ?? item.id}`}
            size="compact"
            icon="trash"
            disabled={locked()}
            confirm="Delete template"
            onConfirm={() => void session().deleteTemplate(item.id)}
          >
            Delete
          </ConfirmButton>
        }
      >
        <View class="gap-2.5">
          <TextField
            label="Name"
            value={label.value()}
            disabled={locked()}
            error={label.value().trim() === "" ? "Required" : null}
            onChange={label.onChange}
            onBlur={label.onBlur}
            onSubmit={label.onSubmit}
          />
          <View class="gap-1">
            <Text class="text-sm font-medium text-foreground">Kinds</Text>
            <If
              when={count() > 0}
              else={<Text class="text-xs text-muted-foreground">No kinds yet</Text>}
            >
              <Each of={template()?.kinds ?? []} key={(k) => k.id}>
                {(def, i) => (
                  <View class="flex-row items-center gap-2">
                    <Text class="line-clamp-1 min-w-0 flex-1 text-sm text-foreground">{kindDisplayLabel(def().id)}</Text>
                    <Switch
                      label="Speakers"
                      checked={def().speaker === true}
                      onChange={(allowed) => {
                        if (!locked()) edit(item.id, (t) => setTemplateKindSpeaker(t, def().id, allowed));
                      }}
                    />
                    <IconButton
                      icon="arrow-up"
                      iconSize={14}
                      size={22}
                      label={`Move ${kindDisplayLabel(def().id)} up`}
                      disabled={locked() || i() === 0}
                      onPress={() => edit(item.id, (t) => moveTemplateKind(t, def().id, -1))}
                    />
                    <IconButton
                      icon="arrow-down"
                      iconSize={14}
                      size={22}
                      label={`Move ${kindDisplayLabel(def().id)} down`}
                      disabled={locked() || i() === count() - 1}
                      onPress={() => edit(item.id, (t) => moveTemplateKind(t, def().id, 1))}
                    />
                    <IconButton
                      icon="x"
                      iconSize={14}
                      size={22}
                      tint="tint-brand"
                      label={`Remove ${kindDisplayLabel(def().id)} from template`}
                      disabled={locked()}
                      onPress={() => edit(item.id, (t) => removeTemplateKind([t], def().id)[0]!)}
                    />
                  </View>
                )}
              </Each>
            </If>
          </View>
          <AddKind
            listed={template()?.kinds ?? []}
            libraryKinds={libraryKinds()}
            disabled={locked()}
            onAdd={(def) => edit(item.id, (t) => addTemplateKind(t, def))}
          />
        </View>
      </AccordionItem>
    );
  }

  return (
    <View class="gap-2.5">
      <If when={locked()}>
        <Alert title="The templates file has problems" icon="alert-triangle">
          <Text class="text-xs text-foreground">Templates cannot be changed until it is fixed.</Text>
          <Each of={errors().slice(0, 8)}>
            {(e) => <Text class="text-xs text-foreground">{plainProblem(e(), { templates: templates() })}</Text>}
          </Each>
          <View class="flex-row">
            <ShowFile path=".orthodox-prayer-toolkit/templates.json" />
          </View>
        </Alert>
      </If>
      <If when={templates().length > 0} else={<Text class="text-sm text-muted-foreground">No kind templates yet.</Text>}>
        <View class="gap-4">
          <Each of={templates().map((t) => t.id)}>{(id) => <Template id={id()} />}</Each>
        </View>
      </If>
      <View class="flex-row items-end gap-1.5">
        <TextField
          size="xs"
          testID="new-template"
          class="min-w-0 flex-1"
          label="New template"
          placeholder="e.g. Hymns"
          value={newLabel()}
          disabled={locked()}
          onChange={(v) => newLabel.set(v)}
          onSubmit={() => void create()}
        />
        <Button size="xs" variant="filled" icon="plus" loading={creating()} disabled={locked() || !newLabel().trim()} onPress={() => void create()}>
          Create template
        </Button>
      </View>
    </View>
  );
}

export function LibrarySettings() {
  const open = pick((s) => Boolean(s.library));
  return (
    <SettingsHub<LibraryPane>
      open={librarySettings() && open()}
      title="Library settings"
      nav={[
        { id: "library", label: "Library", icon: "folder" },
        { id: "templates", label: "Kind templates", icon: "template" },
        { id: "styles", label: "Kind styles", icon: "palette" },
        // What the Built-in model was taught.
        ...(assistantOn() ? [{ id: "memory" as const, label: "Memory", icon: "bulb" as const }] : []),
      ]}
      pane={libraryPane()}
      onPane={(pane) => libraryPane.set(pane)}
      onClose={() => librarySettings.set(false)}
    >
      {(pane) => (
        <View>
          <If when={pane === "library"}>
            <LibraryPaneView />
          </If>
          <If when={pane === "templates"}>
            <TemplatesPaneView />
          </If>
          <If when={pane === "styles"}>
            <StylesPaneView />
          </If>
          <If when={pane === "memory"}>
            <MemoryPane />
          </If>
        </View>
      )}
    </SettingsHub>
  );
}
