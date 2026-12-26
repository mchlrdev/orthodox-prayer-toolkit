/** Navigation on the left, panes on the right (the three settings dialogs). */
import { Scroll, Text, View, windowSize, type JSX } from "nsh";
import { Icon, type IconName } from "./Icon";
import { Modal } from "./Modal";
import { Pressable } from "./Pressable";
import { createGlide, GlideFill } from "./GlideHover";
import { PRESS, ROW_PRESS } from "./motion";

export function SettingsHub<T extends string>(props: {
  open: boolean;
  title: string;
  nav: { id: T; label: string; icon: IconName }[];
  pane: T;
  onPane: (pane: T) => void;
  onClose: () => void;
  /** The pane fills its place and scrolls itself (a long list). */
  full?: boolean;
  /** The content of one pane. */
  children: (pane: T) => JSX.Element;
}) {
  const body = () => Math.min(480, Math.round(windowSize().height * 0.7));
  const glide = createGlide();
  return (
    <Modal open={props.open} title={props.title} size="xl" bare divided height={body() + 60} onClose={props.onClose}>
      <View class="flex-row" style={{ height: body() }}>
        <View accessibilityLabel={props.title} class="w-[188px] gap-0.5 border-r border-border bg-background px-2 py-2.5">
          <Each of={props.nav} key={(n) => n.id}>
            {(item) => (
              <Pressable
                testID={`nav:${item().id}`}
                accessibilityLabel={item().label}
                accessibilityState={{ selected: props.pane === item().id }}
                onPress={() => props.onPane(item().id)}
                class={`flex-row items-center gap-2 h-[30px] rounded-lg border border-transparent px-2.5 ${ROW_PRESS} ${props.pane === item().id ? "bg-hover-strong dark:border-border" : ""}`}
                style={PRESS}
                hitSlop={{ bottom: 2 }}
                {...glide.row(() => item().id, () => props.pane === item().id)}
              >
                <GlideFill glide={glide} id={item().id} off={props.pane === item().id} class="rounded-lg bg-hover" />
                <Icon name={item().icon} size={16} class="tint-foreground" />
                <Text class="text-[13px] font-medium text-foreground">
                  {item().label}
                </Text>
              </Pressable>
            )}
          </Each>
        </View>
        <View class="min-w-0 flex-1 bg-popover dark:bg-background">
          <Each of={[props.pane]} key={(id) => id}>
            {(id) => (
              <If
                when={props.full}
                else={
                  <Scroll class="flex-1" contentClass="px-6 pb-6 pt-5">
                    {props.children(id())}
                  </Scroll>
                }
              >
                <View class="min-h-0 flex-1">{props.children(id())}</View>
              </If>
            )}
          </Each>
        </View>
      </View>
    </Modal>
  );
}
