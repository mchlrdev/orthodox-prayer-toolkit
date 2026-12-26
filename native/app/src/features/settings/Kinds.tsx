/** Prayer settings → Kinds (PrayerKindsPanel.tsx), also over the Import preview. */
import { computed, signal, Text, untracked, View } from "nsh";
import {
  FALLBACK_KIND_STYLE,
  isKindPreset,
  kindDisplayLabel,
  pickerKinds,
  type KindDef,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import { kindSpeakerNote, templateMissingKinds } from "@orthodox-prayer-toolkit/editor/prayerEdit/kindLists";
import { kindRenameIssue } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { AccordionItem } from "../../ui/Accordion";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Switch } from "../../ui/Choice";
import { TextField } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Menu } from "../../ui/Menu";
import { Pressable } from "../../ui/Pressable";
import { pick, session } from "../../app/store";
import { KindStyleFields } from "./KindStyle";
import { AddKind } from "./AddKind";
import { KindRenameConfirm } from "./KindRenameConfirm";
import { onFlushEdits } from "../../app/flush";

/** What the pane edits. */
export type KindTarget = {
  add: (def: KindDef) => void;
  remove: (kind: string) => void;
  /** Resolves once renamed, or once it asks first (the session's `pendingKindRename`); false: refused. */
  rename: (from: string, to: string) => void | boolean | Promise<void | boolean>;
  setSpeaker: (kind: string, allowed: boolean) => void;
  applyTemplate: (templateId: string) => void;
  /** An Import draft: a name the Library already has is not changed from here. */
  draftOnly?: boolean;
};

export const openPrayerKinds: KindTarget = {
  add: (def) => session().addKind(def.id, { speaker: def.speaker === true }),
  remove: (kind) => session().deleteKind(kind),
  rename: (from, to) => session().requestKindRename(from, to),
  setSpeaker: (kind, allowed) => session().setKindSpeaker(kind, allowed),
  applyTemplate: (id) => session().applyTemplate(id),
};

export function Kinds(props: { prayer: Prayer; target?: KindTarget }) {
  const target = untracked(() => props.target ?? openPrayerKinds);
  const libraryKinds = pick((s) => s.libraryKinds);
  const templates = pick((s) => s.templates);
  const resolved = pick((s) => s.resolvedStyles);
  const libraryOpen = pick((s) => Boolean(s.library));
  const kinds = computed(() => pickerKinds(props.prayer));
  const open = signal<string | null>(null);
  const rename = signal("");

  // A rename must not collide with any kind anywhere in the library.
  const existing = () => new Set([...kinds(), ...libraryKinds()]);
  const unfinished = pick((s) => s.unfinishedKindRename);

  const openKind = (kind: string | null) => {
    open.set(kind);
    rename.set(kind ?? "");
  };
  const commitRename = async (kind: string) => {
    // Leaving the field for the question's buttons asks nothing twice.
    if (open() !== kind || session().pendingKindRename) return;
    const next = rename().trim();
    if (kindRenameIssue(kind, rename(), existing(), unfinished()) || !next || next === kind) {
      rename.set(kind);
      return;
    }
    // Refused: the card stays, with the name the Kind has.
    if ((await target.rename(kind, next)) === false) return void rename.set(kind);
    if (!session().pendingKindRename) openKind(next);
  };
  onFlushEdits(() => {
    const kind = untracked(open);
    if (kind !== null) void commitRename(kind);
  });
  const usedIn = (kind: string) => props.prayer.structure.filter((b) => b.kind === kind).length;

  return (
    <View class="gap-2.5">
      <If when={templates().length > 0}>
        <View class="flex-row">
          <Menu
            width={260}
            entries={templates().map((t) => {
              const missing = templateMissingKinds(props.prayer.kinds, t);
              return {
                label: t.label,
                detail: missing.length === 0 ? "All kinds already in this prayer" : `Adds ${missing.map(kindDisplayLabel).join(", ")}`,
                disabled: missing.length === 0,
                onSelect: () => target.applyTemplate(t.id),
              };
            })}
            trigger={
              <Pressable
                testID="apply-template"
                accessibilityLabel="Apply template"
                class="h-[26px] flex-row items-center gap-1.5 rounded-md border border-border bg-card px-2 hover:bg-hover"
              >
                <Icon name="template" size={14} class="tint-foreground" />
                <Text class="text-sm font-semibold text-foreground">Apply template</Text>
                <Icon name="chevron-down" size={12} />
              </Pressable>
            }
          />
        </View>
      </If>

      <View class="gap-4">
        <Each of={kinds()}>
          {(kind) => {
            const preset = () => isKindPreset(kind());
            const def = () => (props.prayer.kinds ?? []).find((k) => k.id === kind());
            return (
              <AccordionItem
                testID={`kind:${kind()}`}
                name={kindDisplayLabel(kind())}
                open={open() === kind()}
                onToggle={() => openKind(open() === kind() ? null : kind())}
                header={<Text class="text-sm font-semibold text-popover-foreground">{kindDisplayLabel(kind())}</Text>}
                actions={
                  preset() ? undefined : (
                    <ConfirmButton
                      testID={`delete-kind:${kind()}`}
                      label={`Delete ${kindDisplayLabel(kind())}`}
                      size="compact"
                      icon="trash"
                      asks={usedIn(kind()) > 0}
                      confirm={usedIn(kind()) === 1 ? "Delete from 1 block" : `Delete from ${usedIn(kind())} blocks`}
                      onConfirm={() => {
                        if (open() === kind()) openKind(null);
                        target.remove(kind());
                      }}
                    >
                      Delete
                    </ConfirmButton>
                  )
                }
              >
                <View class="gap-2.5">
                  <If when={!preset() && !(target.draftOnly && libraryKinds().includes(kind()))}>
                    <TextField
                      label="Name"
                      value={open() === kind() ? rename() : kind()}
                      error={open() === kind() ? kindRenameIssue(kind(), rename(), existing(), unfinished()) : null}
                      onChange={(v) => rename.set(v)}
                      onBlur={() => void commitRename(kind())}
                      onSubmit={() => void commitRename(kind())}
                    />
                    <If when={!target.draftOnly && open() === kind()}>
                      <KindRenameConfirm onRenamed={() => openKind(rename().trim())} onCancel={() => rename.set(kind())} />
                    </If>
                  </If>
                  <If
                    when={kindSpeakerNote(kind())}
                    else={
                      <Switch
                        label="Speakers"
                        checked={def()?.speaker === true}
                        onChange={(on) => target.setSpeaker(kind(), on)}
                      />
                    }
                  >
                    <Text class="text-xs text-muted-foreground">{kindSpeakerNote(kind())}</Text>
                  </If>
                  <If when={libraryOpen()}>
                    <Text class="mt-1 text-xs font-semibold text-foreground">Style in the whole Library</Text>
                    <KindStyleFields
                      style={resolved()[kind()] ?? FALLBACK_KIND_STYLE}
                      onChange={(partial) => void session().patchKindStyle(kind(), partial)}
                    />
                  </If>
                </View>
              </AccordionItem>
            );
          }}
        </Each>
      </View>

      <AddKind
        listed={props.prayer.kinds ?? []}
        libraryKinds={libraryKinds()}
        onAdd={(def) => {
          target.add(def);
          openKind(def.id);
        }}
      />
    </View>
  );
}
