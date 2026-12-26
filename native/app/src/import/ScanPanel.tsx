/**
 * Import dialog → a dropped image or a PDF without a text layer: which
 * languages are in it (packs download on demand and stay offline), and the
 * progress of downloading and recognising (ScanImportPanel.tsx).
 */
import { Image, signal, Text, View } from "nsh";
import type { OcrLanguageStatus } from "@orthodox-prayer-toolkit/import/host";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Spinner } from "../ui/Spinner";
import { PRESS } from "../ui/motion";
import { Pressable } from "../ui/Pressable";

export type ScanStep = {
  label: string;
  /** 0–1. */
  progress: number;
};

const mb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;
const shortName = (name: string): string => name.replace(/\s*\(.*\)$/, "");

export function ScanPanel(props: {
  name: string;
  /** "12 pages"; nothing for a picture. */
  info: string | null;
  /** Picture of the (first) page: a file path. */
  thumb: string | null;
  languages: readonly OcrLanguageStatus[];
  picked: readonly string[];
  onToggle: (code: string) => void;
  busy: boolean;
  step: ScanStep | null;
  /** Drop the file and go back to the empty field. */
  onRemove?: () => void;
}) {
  const extra = signal<string[]>([]);
  const shown = () =>
    props.languages.filter((l) => props.picked.includes(l.code) || l.state === "installed" || extra().includes(l.code));
  const more = () => props.languages.filter((l) => !shown().some((s) => s.code === l.code));

  return (
    <View testID="scan-panel" class="min-h-[210px] flex-row gap-4 rounded-[10px] border border-border-strong bg-hover p-3.5">
      <View class="h-[172px] w-[132px] shrink-0 overflow-hidden rounded bg-card shadow-sm">
        <If when={props.thumb}>
          <Image src={props.thumb!} class="h-full w-full object-cover" />
        </If>
      </View>
      <View class="min-w-0 flex-1 gap-3">
        <View class="flex-row items-start gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="text-[13px] font-medium text-foreground">{props.name}</Text>
            <If when={props.info}>
              <Text class="text-[11px] text-muted-foreground">{props.info!}</Text>
            </If>
          </View>
          <If when={props.onRemove}>
            <IconButton icon="x" iconSize={12} size={24} label="Remove file" onPress={() => props.onRemove?.()} />
          </If>
        </View>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-foreground">Languages in the scan</Text>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={shown()} key={(l) => l.code}>
              {(language) => {
                const on = () => props.picked.includes(language().code);
                const loading = () => language().state === "downloading" || language().state === "verifying";
                return (
                  <Pressable
                    testID={`scan-language:${language().code}`}
                    accessibilityLabel={language().name}
                    accessibilityState={{ pressed: on() }}
                    disabled={props.busy}
                    onPress={() => props.onToggle(language().code)}
                    class={`h-6 flex-row items-center gap-1 rounded-xl border px-2 ${on() ? "border-primary bg-primary" : "border-border-strong hover:bg-hover"}`}
                    style={PRESS}
                  >
                    <If when={loading()} else={
                      <If when={on()}>
                        <Icon name="check" size={12} class="tint-primary-foreground" />
                      </If>
                    }>
                      <Spinner size={10} />
                    </If>
                    <Text class={`text-xs ${on() ? "text-primary-foreground" : "text-foreground"}`}>{shortName(language().name)}</Text>
                    <If when={loading()}>
                      <Text class={`text-[11px] ${on() ? "text-primary-foreground" : "text-muted-foreground"}`}>
                        {`${mb(language().received)} of ${mb(language().size)}`}
                      </Text>
                    </If>
                  </Pressable>
                );
              }}
            </Each>
            <If when={more().length > 0}>
              <Menu
                align="start"
                entries={more().map((l) => ({
                  label: l.name,
                  shortcut: mb(l.size),
                  onSelect: () => {
                    extra.set([...extra(), l.code]);
                    props.onToggle(l.code);
                  },
                }))}
                trigger={
                  <Pressable
                    testID="scan-more"
                    accessibilityLabel="More languages"
                    disabled={props.busy}
                    class="h-6 flex-row items-center rounded-xl border border-dashed border-border-strong px-2 hover:bg-hover"
                  >
                    <Text class="text-xs text-muted-foreground">More languages…</Text>
                  </Pressable>
                }
              />
            </If>
          </View>
        </View>
        <View class="mt-auto gap-3">
          <If when={props.step}>
            <View role="status" class="gap-1">
              <View class="flex-row justify-between">
                <Text class="text-xs text-foreground">{props.step!.label}</Text>
                <Text class="text-xs text-muted-foreground">{`${Math.round(props.step!.progress * 100)} %`}</Text>
              </View>
              <View class="h-1 overflow-hidden rounded-sm bg-hover-strong">
                <View class="h-1 rounded-sm bg-foreground" style={{ width: `${Math.round(props.step!.progress * 100)}%` }} />
              </View>
            </View>
          </If>
        </View>
      </View>
    </View>
  );
}
