/**
 * Export (ExportModal.tsx): PDF (the pages' export), Word, Word with two
 * columns, a web page or the data. HTML tags, root element and style prefix
 * sit under "Advanced".
 */
import { computed, effect, signal, Text, untracked, View } from "nsh";
import {
  DEFAULT_PARALLEL_SPEAKER_EXPORT,
  HTML_TAG_ALLOWLIST,
  HTML_WRAPPER_TAG_ALLOWLIST,
  isValidStylePrefixStem,
  kindDisplayLabel,
  parseHtmlAttributes,
  resolveLibraryStylePrefixStem,
  resolveSpeakerLabel,
  tagMapFromStyles,
  type ParallelSpeakerExportOptions,
  type Prayer,
  type SpeakerExportOptions,
} from "@orthodox-prayer-toolkit/core";
import { pickExportParallelColumns, pickExportVariant } from "@orthodox-prayer-toolkit/editor/session/exportPick";
import { resolveExportPrefixStem } from "@orthodox-prayer-toolkit/editor/session/layoutPrefix";
import {
  presetFromSeparator,
  prayerHasSpeakers,
  separatorFromPreset,
  type ExportFormat,
  type HtmlExportRequest,
  type LayoutExportRequest,
  type ParallelExportRequest,
  type SeparatorPreset,
} from "@orthodox-prayer-toolkit/editor/session/exportPrayerVariant";
import {
  exportPrefsPatchFromForm,
  isExportFormat,
  loadExportPrefs,
  saveExportPrefs,
  type LayoutFormat,
  type ParallelSpeakerPlacement,
  type SpeakerForm,
  type SpeakerPlacement,
} from "@orthodox-prayer-toolkit/editor/exportPrefs";
import { parseVariantKey, sameVariant, variantKey, variantLabel } from "@orthodox-prayer-toolkit/editor/variant";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Segmented } from "../../ui/Choice";
import { Label, TextField } from "../../ui/Field";
import { Modal } from "../../ui/Modal";
import { Disclosure } from "../../ui/Disclosure";
import { Select } from "../../ui/Select";
import { HelpTip } from "../../ui/HelpTip";
import { Icon } from "../../ui/Icon";
import { painted } from "../../platform/readers";
import { exportPages } from "../../print/state";
import { notDone, pick, session, stillHere } from "../../app/store";
import { exportOpen } from "../../app/ui";

type Form = {
  variant: string;
  left: string;
  right: string;
  /** "pdf" goes to the pages, which make it. */
  format: ExportFormat | "pdf";
  include: boolean;
  tagMap: Record<string, string>;
  wrapperEnabled: boolean;
  wrapperTag: string;
  wrapperAttributes: string;
  layoutFormat: LayoutFormat;
  prefixStem: string;
  gutter: boolean;
  speakerGutter: boolean;
  placement: SpeakerPlacement;
  parallelPlacement: ParallelSpeakerPlacement;
  speakerForm: SpeakerForm;
  separator: SeparatorPreset;
  customSeparator: string;
};

const EMPTY: Form = {
  variant: "",
  left: "",
  right: "",
  format: "layout",
  include: false,
  tagMap: {},
  wrapperEnabled: false,
  wrapperTag: "article",
  wrapperAttributes: "",
  layoutFormat: "docx",
  prefixStem: "opt",
  gutter: true,
  speakerGutter: true,
  placement: "inline",
  parallelPlacement: DEFAULT_PARALLEL_SPEAKER_EXPORT.placement,
  speakerForm: "name",
  separator: "colon",
  customSeparator: "",
};

/** What the dialog starts with: the choices of the last export of this Prayer. */
function prefill(): Form {
  const s = session();
  const prayer = s.draft!;
  const manifest = s.library!.manifest;
  const saved = loadExportPrefs(s.library!.root, s.selectedPath!);
  const libraryDefault = manifest?.defaultVariant;
  const one = pickExportVariant(prayer, libraryDefault, saved?.variant);
  const pair = pickExportParallelColumns(prayer, {
    libraryDefault,
    visible: s.visibleVariants,
    saved:
      saved?.parallelLeft && saved?.parallelRight ? { left: saved.parallelLeft, right: saved.parallelRight } : null,
  });
  const separator = saved?.speakerSeparator ?? ": ";
  const preset = presetFromSeparator(separator);
  return {
    variant: one ? variantKey(one) : "",
    format: saved && isExportFormat(saved.format) ? saved.format : "layout",
    left: pair ? variantKey(pair[0]) : "",
    right: pair ? variantKey(pair[1]) : "",
    gutter: saved?.parallelGutterColumn !== false,
    speakerGutter: saved?.parallelSpeakerGutterColumn !== false,
    include: saved?.includeBlocksWithoutTranslation ?? false,
    tagMap: { ...(saved?.tagMap ?? tagMapFromStyles(s.resolvedStyles)) },
    wrapperEnabled: saved?.wrapperEnabled ?? false,
    wrapperTag: saved?.wrapperTag ?? "article",
    wrapperAttributes: saved?.wrapperAttributes ?? "",
    placement: saved?.speakerPlacement ?? "inline",
    parallelPlacement: saved?.speakerParallelPlacement ?? DEFAULT_PARALLEL_SPEAKER_EXPORT.placement,
    speakerForm: saved?.speakerForm ?? "name",
    separator: preset,
    customSeparator: preset === "custom" ? separator : "",
    layoutFormat: saved?.layoutFormat ?? "docx",
    prefixStem: resolveExportPrefixStem({
      prefsStem: saved?.layoutPrefixStem,
      hasPrefsStem: saved !== null && saved.layoutPrefixStem !== undefined,
      libraryManifest: manifest,
    }),
  };
}

export function ExportDialog() {
  const prayer = pick((s) => (s.selectedPath && s.library ? s.draft : null));
  const styles = pick((s) => s.resolvedStyles);
  const manifest = pick((s) => s.library?.manifest ?? null);
  const busy = pick((s) => s.busy);
  const form = signal<Form>(EMPTY);
  const exporting = signal(false);
  const advanced = signal(false);
  const set = (patch: Partial<Form>) => form.update((f) => ({ ...f, ...patch }));

  // Prefill only when opening; live draft edits must not reset the selection.
  let wasOpen = false;
  effect(() => {
    const open = exportOpen() && prayer() !== null;
    untracked(() => {
      if (open && !wasOpen) {
        form.set(prefill());
        advanced.set(false);
      }
      wasOpen = open;
    });
  });

  const options = computed(() =>
    (prayer()?.variants ?? [])
      .map((v) => ({ value: variantKey(v), label: variantLabel(v) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
  const kinds = computed(() => {
    const p = prayer();
    if (!p) return [];
    return [...new Set([...p.structure.map((b) => b.kind), ...Object.keys(styles())])].sort((a, b) => a.localeCompare(b));
  });
  const speakersIn = computed(() => (prayer() ? prayerHasSpeakers(prayer() as Prayer) : false));

  const attributes = () => parseHtmlAttributes(form().wrapperAttributes);
  const selected = () => parseVariantKey(form().variant);
  const left = () => parseVariantKey(form().left);
  const right = () => parseVariantKey(form().right);
  const stemValid = () => isValidStylePrefixStem(form().prefixStem);
  const parallel = () => form().format === "docx-parallel";
  const htmlReady = () =>
    form().format !== "html" ||
    !form().wrapperEnabled ||
    (attributes().ok && (HTML_WRAPPER_TAG_ALLOWLIST as readonly string[]).includes(form().wrapperTag));
  const layoutReady = () => !(form().format === "layout" || parallel()) || stemValid();
  const parallelReady = () =>
    !parallel() || (!!left() && !!right() && !sameVariant(left()!, right()!) && options().length >= 2);
  const pdf = () => form().format === "pdf";
  const canExport = () =>
    pdf() ||
    (parallel()
      ? parallelReady() && layoutReady()
      : Boolean(selected()) && options().length > 0 && htmlReady() && layoutReady());

  const column = (side: "left" | "right", key: string) => {
    const next = parseVariantKey(key);
    const other = side === "left" ? right() : left();
    const swap = next && other && sameVariant(next, other);
    if (side === "left") set({ left: key, ...(swap ? { right: form().left } : {}) });
    else set({ right: key, ...(swap ? { left: form().right } : {}) });
  };

  const showSpeakers = () => speakersIn() && form().format !== "flat-json" && !pdf();
  const allowColumn = () => form().format === "layout" && form().layoutFormat === "docx";
  const separator = () =>
    form().separator === "custom"
      ? form().customSeparator
      : separatorFromPreset(form().separator as Exclude<SeparatorPreset, "custom">);
  /** A speaker the Prayer really uses, for the example line. */
  const exampleSpeaker = () => prayer()?.structure.find((b) => typeof b.speaker === "string" && b.speaker.length > 0)?.speaker;
  const example = () => {
    const p = prayer();
    if (!p) return "";
    const key = parallel() ? form().left : form().variant;
    const ref =
      parseVariantKey(key) ??
      (p.variants[0] ? { lang: p.variants[0].lang, variant: p.variants[0].variant } : { lang: "en", variant: "" });
    const label = resolveSpeakerLabel(p, ref, exampleSpeaker() ?? "priest", form().speakerForm);
    return `${label}${separator().trimEnd()} Let us pray…`;
  };

  const persist = () => {
    const s = session();
    if (!s.library || !s.selectedPath) return;
    const f = form();
    saveExportPrefs(
      s.library.root,
      s.selectedPath,
      exportPrefsPatchFromForm({
        // PDF is made by the pages: the last file format stays.
        format: f.format === "pdf" ? (loadExportPrefs(s.library.root, s.selectedPath)?.format ?? "layout") : f.format,
        variant: selected(),
        includeBlocksWithoutTranslation: f.include,
        html: {
          tagMap: f.tagMap,
          wrapperEnabled: f.wrapperEnabled,
          wrapperTag: f.wrapperTag,
          wrapperAttributes: f.wrapperAttributes,
        },
        layout: { layoutFormat: f.layoutFormat, layoutPrefixStem: f.prefixStem },
        parallelLeft: left(),
        parallelRight: right(),
        gutterColumn: f.gutter,
        speakerGutterColumn: f.speakerGutter,
        speakers: {
          placement: f.placement,
          parallelPlacement: f.parallelPlacement,
          form: f.speakerForm,
          separator: separator(),
        },
      }),
    );
  };

  const close = () => {
    persist();
    exportOpen.set(false);
  };

  const run = async () => {
    if (!canExport() || exporting()) return;
    const f = form();
    if (f.format === "pdf") {
      close();
      exportPages();
      return;
    }
    const format = f.format;
    exporting.set(true);
    const still = stillHere();
    try {
      await painted();
      // The choices in this dialog were made for that Prayer.
      const why = still();
      if (why) {
        close();
        return notDone("Not exported", why);
      }
      const html: HtmlExportRequest | undefined =
        f.format === "html"
          ? {
              tagMap: f.tagMap,
              wrapperEnabled: f.wrapperEnabled,
              wrapperTag: f.wrapperTag,
              wrapperAttributes: f.wrapperAttributes,
            }
          : undefined;
      const layout: LayoutExportRequest | undefined =
        f.format === "layout" ? { layoutFormat: f.layoutFormat, prefixStem: f.prefixStem } : undefined;
      const two: ParallelExportRequest | undefined =
        f.format === "docx-parallel" && left() && right()
          ? {
              columns: [left()!, right()!],
              prefixStem: f.prefixStem,
              gutterColumn: f.gutter,
              speakerGutterColumn: f.speakerGutter,
            }
          : undefined;
      // HTML's speaker options. The original collects them and then drops them.
      let htmlSpeakers: Partial<SpeakerExportOptions> | undefined;
      if (showSpeakers()) {
        if (two) {
          const speakers: Partial<ParallelSpeakerExportOptions> = {
            placement: f.parallelPlacement,
            form: f.speakerForm,
            separator: separator(),
          };
          two.speakers = speakers;
        } else {
          // "column" only applies to layout DOCX; clamp elsewhere.
          const placement: SpeakerPlacement = f.placement === "column" && !allowColumn() ? "inline" : f.placement;
          const speakers: Partial<SpeakerExportOptions> = { placement, form: f.speakerForm, separator: separator() };
          if (layout) layout.speakers = speakers;
          else htmlSpeakers = speakers;
        }
      }

      const s = session();
      const saved = await s.exportEntry(
        { path: s.selectedPath! },
        two ? left()! : selected()!,
        format,
        {
          includeBlocksWithoutTranslation: two ? false : f.include,
          styles: s.resolvedStyles,
          html,
          speakers: htmlSpeakers,
          layout,
          parallel: two,
        },
      );
      if (saved !== false) close();
    } finally {
      exporting.set(false);
    }
  };

  const PrefixField = () => (
    <View class="flex-row items-end gap-1.5">
      <TextField
        class="min-w-0 flex-1"
        label="Style prefix"
        testID="export-prefix"
        value={form().prefixStem}
        onChange={(prefixStem) => set({ prefixStem })}
        right={<Text class="text-sm text-muted-foreground">_</Text>}
        error={stemValid() ? null : "Use letters/digits only, starting with a letter — or leave empty"}
      />
      <View class={stemValid() ? "h-9 justify-end" : "h-9 justify-end mb-[22px]"}>
        <Button size="compact-sm" variant="subtle" onPress={() => set({ prefixStem: resolveLibraryStylePrefixStem(manifest()?.stylePrefixStem) })}>
          Reset
        </Button>
      </View>
    </View>
  );

  return (
    <Modal
      open={exportOpen() && prayer() !== null}
      title="Export"
      size="md"
      footerFlush
      onClose={close}
      footer={
        <>
          <Button disabled={exporting() || busy()} onPress={close}>
            Cancel
          </Button>
          <Button variant="filled" testID="run-export" loading={exporting() || busy()} disabled={!canExport()} onPress={() => void run()}>
            {pdf() ? "Export PDF" : "Export"}
          </Button>
        </>
      }
    >
      <View class="gap-2.5">
        <If when={!parallel() && !pdf()}>
          <Select
            label="Language"
            testID="export-language"
            placeholder={options().length === 0 ? "No languages on this prayer" : "Select language"}
            options={options()}
            value={form().variant || null}
            onChange={(v) => set({ variant: v ?? "" })}
            searchable
            disabled={options().length === 0}
          />
        </If>
        <Select
          label="Format"
          testID="export-format"
          options={[
            { value: "pdf", label: "PDF" },
            { value: "layout", label: "Word" },
            { value: "docx-parallel", label: "Word with two columns" },
            { value: "html", label: "Web page (HTML)" },
            { value: "flat-json", label: "Data (JSON)" },
          ]}
          value={form().format}
          onChange={(v) => {
            if (v === "pdf" || isExportFormat(v)) set({ format: v });
          }}
        />

        <If when={form().format === "layout"}>
          <View class="gap-1.5">
            <Label>File type</Label>
            <Segmented
              name="File type"
              value={form().layoutFormat}
              onChange={(layoutFormat) => set({ layoutFormat })}
              options={[
                { label: "DOCX", value: "docx" },
                { label: "RTF", value: "rtf" },
              ]}
            />
          </View>
        </If>

        <If when={parallel()}>
          <View class="gap-2.5">
            <View class="flex-row items-end gap-1.5">
              <Select
                class="min-w-0 flex-1"
                label="Left"
                placeholder={options().length < 2 ? "Need two languages" : "Select language"}
                options={options()}
                value={form().left || null}
                onChange={(v) => column("left", v ?? "")}
                searchable
                disabled={options().length < 2}
              />
              <View class="h-9 justify-center">
                <IconButton
                  icon="arrows-left-right"
                  size={34}
                  label="Swap columns"
                  tip
                  class="border border-border"
                  disabled={options().length < 2 || !form().left || !form().right}
                  onPress={() => set({ left: form().right, right: form().left })}
                />
              </View>
              <Select
                class="min-w-0 flex-1"
                label="Right"
                placeholder={options().length < 2 ? "Need two languages" : "Select language"}
                options={options()}
                value={form().right || null}
                onChange={(v) => column("right", v ?? "")}
                searchable
                disabled={options().length < 2}
              />
            </View>
            <View class="mt-2.5">
              <Checkbox label="Add empty middle column" checked={form().gutter} onChange={(gutter) => set({ gutter })} />
            </View>
          </View>
        </If>

        <If when={!parallel() && !pdf()}>
          <View class="mb-2.5 mt-1">
            <Checkbox label="Include blocks without translation" checked={form().include} onChange={(include) => set({ include })} />
          </View>
        </If>

        <If when={showSpeakers()}>
          <View class="gap-3">
            <View class="gap-px">
              <Label>Speakers</Label>
              <If
                when={parallel()}
                else={
                  <If
                    when={allowColumn()}
                    else={
                      <Segmented
                        name="Placement"
                        size="xs"
                        value={form().placement === "column" ? "inline" : form().placement}
                        onChange={(placement) => set({ placement })}
                        options={[
                          { label: "Inline", value: "inline" },
                          { label: "Off", value: "off" },
                        ]}
                      />
                    }
                  >
                    <Segmented
                      name="Placement"
                      size="xs"
                      value={form().placement}
                      onChange={(placement) => set({ placement })}
                      options={[
                        { label: "Inline", value: "inline" },
                        { label: "Own column", value: "column" },
                        { label: "Off", value: "off" },
                      ]}
                    />
                  </If>
                }
              >
                <Segmented
                  name="Placement"
                  size="xs"
                  value={form().parallelPlacement}
                  onChange={(parallelPlacement) => set({ parallelPlacement })}
                  options={[
                    { label: "Inline left", value: "inline-left" },
                    { label: "Inline both", value: "inline-both" },
                    { label: "Own column", value: "column" },
                    { label: "Off", value: "off" },
                  ]}
                />
              </If>
            </View>
            <If when={parallel() && form().parallelPlacement === "column"}>
              <Checkbox
                label="Add empty column after Speaker"
                checked={form().speakerGutter}
                onChange={(speakerGutter) => set({ speakerGutter })}
              />
            </If>
            {/* Off: there is no speaker to label or set apart. */}
            <If when={(parallel() ? form().parallelPlacement : form().placement) !== "off"}>
              <View class="gap-1">
                <View class="flex-row items-center gap-1.5">
                  <Label>Speaker written as</Label>
                  <HelpTip
                    testID="export-speaker-form-help"
                    text="Whether the speaker is shown by full name or a short form."
                  />
                </View>
                <Segmented
                  name="Speaker written as"
                  size="xs"
                  value={form().speakerForm}
                  onChange={(speakerForm) => set({ speakerForm })}
                  options={[
                    { label: "Name", value: "name" },
                    { label: "Short", value: "short" },
                  ]}
                />
              </View>
              <View class="gap-1">
                <View class="flex-row items-center gap-1.5">
                  <Label>Between speaker and text</Label>
                  <HelpTip
                    testID="export-separator-help"
                    text="The punctuation between the speaker and the text that follows."
                  />
                </View>
                <Segmented
                  name="Between speaker and text"
                  size="xs"
                  value={form().separator}
                  onChange={(value) => set({ separator: value })}
                  options={[
                    { label: ":", value: "colon" },
                    { label: ".", value: "dot" },
                    { label: "none", value: "none" },
                    { label: "Custom", value: "custom" },
                  ]}
                />
                <If when={form().separator === "custom"}>
                  <TextField
                    size="xs"
                    name="Custom separator"
                    placeholder="e.g. —"
                    value={form().customSeparator}
                    onChange={(customSeparator) => set({ customSeparator })}
                  />
                </If>
              </View>
              <Text testID="export-speaker-example" class="text-xs text-muted-foreground">
                {example()}
              </Text>
            </If>
          </View>
        </If>

        <If when={form().format === "html" || form().format === "layout" || parallel()}>
          <Disclosure label="Advanced" testID="export-advanced" open={advanced()} onToggle={() => advanced.set(!advanced())} />
        </If>
        <If when={advanced() || !stemValid() || !htmlReady()}>
          <If when={form().format === "html"}>
            <View class="gap-2.5">
            <View class="flex-row items-end justify-between">
              <Text class="text-sm font-medium text-foreground">HTML tag per kind</Text>
              <Button size="compact" variant="subtle" onPress={() => set({ tagMap: tagMapFromStyles(styles()) })}>
                Reset tags
              </Button>
            </View>
            <View class="gap-1.5">
              <Each of={kinds()}>
                {(kind) => (
                  <Select
                    size="xs"
                    label={kindDisplayLabel(kind())}
                    options={HTML_TAG_ALLOWLIST.map((tag) => ({ value: tag, label: tag }))}
                    value={form().tagMap[kind()] ?? "div"}
                    onChange={(v) => {
                      if (v) set({ tagMap: { ...form().tagMap, [kind()]: v } });
                    }}
                  />
                )}
              </Each>
            </View>
            <Checkbox label="Wrap in root element" checked={form().wrapperEnabled} onChange={(wrapperEnabled) => set({ wrapperEnabled })} />
            <If when={form().wrapperEnabled}>
              <View class="gap-2.5">
                <Select
                  label="Wrapper tag"
                  options={HTML_WRAPPER_TAG_ALLOWLIST.map((tag) => ({ value: tag, label: tag }))}
                  value={form().wrapperTag}
                  onChange={(v) => {
                    if (v) set({ wrapperTag: v });
                  }}
                />
                <TextField
                  label="Wrapper attributes"
                  placeholder={'class="prayer"'}
                  multiline
                  rows={2}
                  value={form().wrapperAttributes}
                  onChange={(wrapperAttributes) => set({ wrapperAttributes })}
                  error={(() => {
                    const parsed = attributes();
                    return parsed.ok ? null : parsed.errors.map((message) => plainProblem({ path: "/", message })).join(" ");
                  })()}
                />
              </View>
            </If>
          </View>
        </If>
          <If when={form().format === "layout" || parallel()}>
            <PrefixField />
          </If>
        </If>

        <If when={options().length === 0}>
          <Text class="text-xs text-muted-foreground">Add a language in Prayer settings first.</Text>
        </If>
        <If when={parallel() && options().length === 1}>
          <Text class="text-xs text-muted-foreground">Add a second language in Prayer settings first.</Text>
        </If>
      </View>
    </Modal>
  );
}
