/** Prayer settings → Speakers (SpeakersPanel.tsx), also over the Import preview. */
import { computed, effect, signal, Text, untracked, View } from "nsh";
import {
  removeSpeaker,
  presetSpeakerName,
  resolveSpeakerLabel,
  setSpeakerLabel,
  speakerChipLabel,
  type Prayer,
  type VariantMeta,
} from "@orthodox-prayer-toolkit/core";
import {
  addNamedSpeaker,
  speakerNameTaken,
  speakerPaneRows,
} from "@orthodox-prayer-toolkit/editor/prayerEdit/speakers";
import type { SpeakerChange } from "@orthodox-prayer-toolkit/import/importDraft/settingsOps";
import { chipSlot } from "../blockEntries";
import { AccordionItem } from "../../ui/Accordion";
import { Button } from "../../ui/Button";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { TextField } from "../../ui/Field";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { session } from "../../app/store";

const blockCountLabel = (count: number) => (count === 0 ? "" : count === 1 ? "1 block" : `${count} blocks`);

/** Keeps what is typed (spaces included) while Core trims the stored value. */
function LabelInput(props: {
  value: string;
  name: string;
  placeholder: string;
  class?: string;
  missing?: string | null;
  onCommit: (raw: string) => void;
}) {
  /** What the field holds while it has the focus; else it shows the value. */
  const typed = signal<string | null>(null);
  return (
    <TextField
      size="xs"
      class={props.class}
      name={props.name}
      placeholder={props.placeholder}
      error={props.missing}
      value={typed() ?? props.value}
      onFocus={() => typed.set(props.value)}
      onBlur={() => typed.set(null)}
      onChange={(raw) => {
        typed.set(raw);
        props.onCommit(raw);
      }}
    />
  );
}

/** What the pane edits. */
export type SpeakerTarget = {
  /** The Prayer as it is now. */
  current: () => Prayer;
  change: (next: Prayer, options?: SpeakerChange & { coalesceKey?: string }) => void;
};

const openPrayer: SpeakerTarget = {
  current: () => session().draft!,
  change: (prayer, options) => {
    session().updateDraft(prayer, options?.coalesceKey ? { coalesceKey: options.coalesceKey } : undefined);
  },
};

export function Speakers(props: { prayer: Prayer; target?: SpeakerTarget }) {
  const target = untracked(() => props.target ?? openPrayer);
  // Custom speakers seen while the pane is open stay listed, so clearing the
  // only label of an unused one does not pull its fields away mid-typing.
  const kept = signal<string[]>([]);
  const rows = computed(() => speakerPaneRows(props.prayer, kept()));
  const ids = computed(() => rows().map((s) => s.id));
  const slot = computed(() => {
    const first = props.prayer.variants[0] ?? { lang: "", variant: "" };
    return chipSlot(ids().map((id) => speakerChipLabel(props.prayer, first, id)));
  });
  effect(() => {
    const custom = rows()
      .filter((s) => !s.preset)
      .map((s) => s.id);
    untracked(() => {
      const extra = custom.filter((id) => !kept().includes(id));
      if (extra.length > 0) kept.set([...kept(), ...extra]);
    });
  });

  const open = signal<string | null>(null);
  const adding = signal(false);
  const newName = signal("");

  const change = target.change;
  const draft = target.current;

  const openItem = (id: string | null) => open.set(id);

  const cancelAdd = () => {
    adding.set(false);
    newName.set("");
  };
  const addIssue = () => (speakerNameTaken(props.prayer, newName(), ids()) ? "Already in the list" : null);
  const commitAdd = () => {
    const next = addNamedSpeaker(draft(), newName(), ids());
    if (!next) return;
    change(next.prayer, { added: next.id });
    if (!kept().includes(next.id)) kept.set([...kept(), next.id]);
    cancelAdd();
    openItem(next.id);
  };

  const remove = (id: string) => {
    change(removeSpeaker(draft(), id), { moved: { from: id, to: null } });
    kept.set(kept().filter((x) => x !== id));
    if (open() === id) openItem(null);
  };

  const usedIn = (id: string, v: VariantMeta) =>
    props.prayer.structure.some(
      (b) => b.speaker === id && b.translations.some((tr) => tr.lang === v.lang && tr.variant === v.variant),
    );

  return (
    <View class="gap-2.5">
      <View class="gap-4">
        <Each of={ids()}>
          {(id) => {
            const row = () => rows().find((s) => s.id === id()) ?? { id: id(), blockCount: 0, preset: false };
            const preset = () => Boolean(row().preset);
            // As the first language names them.
            const name = () => resolveSpeakerLabel(props.prayer, props.prayer.variants[0] ?? { lang: "", variant: "" }, id(), "name");
            const chip = () => speakerChipLabel(props.prayer, props.prayer.variants[0] ?? { lang: "", variant: "" }, id());
            return (
              <AccordionItem
                testID={`speaker:${id()}`}
                name={name()}
                open={open() === id()}
                onToggle={() => openItem(open() === id() ? null : id())}
                header={
                  <View class="flex-row items-center gap-2">
                    <View style={{ width: slot() }}>
                      <View class="h-[19px] min-w-[19px] items-center justify-center self-start rounded-[5px] bg-brand-soft px-1.5">
                        <Text class="text-[11px] font-semibold leading-[11px] text-brand">{chip()}</Text>
                      </View>
                    </View>
                    <Text class="line-clamp-1 shrink text-sm font-semibold text-popover-foreground">{name()}</Text>
                    <Text class="text-xs text-muted-foreground">{blockCountLabel(row().blockCount)}</Text>
                  </View>
                }
                actions={
                  preset() ? undefined : (
                    <ConfirmButton
                      testID={`remove-speaker:${id()}`}
                      label={`Remove ${name()}`}
                      size="compact"
                      icon="trash"
                      asks={row().blockCount > 0}
                      confirm={`Remove from ${blockCountLabel(row().blockCount)}`}
                      onConfirm={() => remove(id())}
                    >
                      Remove
                    </ConfirmButton>
                  )
                }
              >
                <View class="gap-2.5">
                  <Each of={props.prayer.variants} key="index">
                    {(v) => {
                      const label = () => v().speakers?.[id()];
                      const title = () => variantName(v(), props.prayer.variants);
                      const missing = () =>
                        !label()?.name && !presetSpeakerName(id(), v().lang) && usedIn(id(), v())
                          ? `No name in ${title()}; exports print “${resolveSpeakerLabel(props.prayer, v(), id(), "name")}”.`
                          : null;
                      const key = () => `${id()}::${v().lang}::${v().variant}`;
                      return (
                        <View class="flex-row items-start gap-2">
                          <View class="h-[30px] w-[112px] justify-center">
                            <Text class="line-clamp-1 text-xs text-muted-foreground">{title()}</Text>
                          </View>
                          <LabelInput
                            class="min-w-0 flex-1"
                            name={`Name (${title()})`}
                            placeholder={name()}
                            missing={missing()}
                            value={label()?.name ?? ""}
                            onCommit={(raw) => change(setSpeakerLabel(draft(), v(), id(), { name: raw }), { coalesceKey: `speaker-name:${key()}` })}
                          />
                          <LabelInput
                            class="w-16"
                            name={`Short (${title()})`}
                            placeholder={resolveSpeakerLabel(props.prayer, v(), id(), "short")}
                            value={label()?.short ?? ""}
                            onCommit={(raw) => change(setSpeakerLabel(draft(), v(), id(), { short: raw }), { coalesceKey: `speaker-short:${key()}` })}
                          />
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </AccordionItem>
            );
          }}
        </Each>
      </View>

      <If
        when={adding()}
        else={
          <View class="flex-row">
            <Button size="xs" variant="tonal" icon="plus" disabled={!props.prayer.variants[0]} onPress={() => adding.set(true)}>
              Add speaker
            </Button>
          </View>
        }
      >
        <View class="gap-2">
          <TextField
            size="xs"
            name="New speaker"
            placeholder="Name"
            autoFocus
            value={newName()}
            error={addIssue()}
            onChange={(raw) => newName.set(raw)}
            onSubmit={commitAdd}
            onKey={(key) => {
              if (key === "Escape") cancelAdd();
            }}
          />
          <View class="flex-row gap-2">
            <Button size="xs" variant="filled" disabled={!newName().trim() || Boolean(addIssue())} onPress={commitAdd}>
              Add speaker
            </Button>
            <Button size="xs" onPress={cancelAdd}>
              Cancel
            </Button>
          </View>
        </View>
      </If>

    </View>
  );
}
