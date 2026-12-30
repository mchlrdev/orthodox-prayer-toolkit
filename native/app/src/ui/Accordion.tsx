/** Mantine's "separated" Accordion: one card per item, a header that folds it. */
import { Text, View, type JSX, type ViewRef } from "nsh";
import { Icon } from "./Icon";
import { Pressable } from "./Pressable";
import { GROW, move, SHRINK } from "./motion";

export function AccordionItem(props: {
  /** Accessible name of the header. */
  name: string;
  header: JSX.Element;
  /** Buttons at the header's end (Remove), outside the fold press. */
  actions?: JSX.Element;
  open: boolean;
  testID?: string;
  onToggle: () => void;
  children: JSX.Element;
}) {
  // The card grows and shrinks, pushing the cards below; its content is there at once.
  let card: ViewRef | null = null;
  const toggle = () => {
    card?.animateLayout(props.open ? SHRINK : GROW);
    props.onToggle();
  };
  return (
    <View
      testID="card"
      ref={(node) => (card = node)}
      class="rounded-lg border border-transparent bg-[#f8f9fa] dark:bg-hover"
    >
      {/* The hover fill reaches past the card on both sides; the text stays in line with the rows below. */}
      <View class="-mx-2 flex-row items-center rounded-lg hover:bg-hover">
        <Pressable
          testID={props.testID}
          accessibilityLabel={props.name}
          expanded={props.open}
          onPress={toggle}
          class="min-h-[40.5px] min-w-0 flex-1 flex-row items-center justify-between gap-3 rounded-lg px-4 py-2"
        >
          <View class="min-w-0 flex-1">{props.header}</View>
          <View style={{ ...move("transform", "moderate"), transform: props.open ? "rotate(180deg)" : "rotate(0deg)" }}>
            <Icon name="chevron-down" size={16} class="tint-foreground" />
          </View>
        </Pressable>
        {/* Mantine: the fold control with its chevron, then the item's own button. */}
        <If when={props.actions}>
          <View class="mr-2">{props.actions}</View>
        </If>
      </View>
      <If when={props.open}>
        <View class="px-4 pb-4 pt-1">{props.children}</View>
      </If>
    </View>
  );
}
