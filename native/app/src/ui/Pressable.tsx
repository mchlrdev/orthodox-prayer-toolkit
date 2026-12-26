/**
 * Every pressable part of the app: the pointer's cursor, one keyboard focus
 * ring, a target of at least 24 x 24, and the focus brought into view in a
 * dialog's scrolling content.
 */
import { cleanup, type JSX, type ViewRef } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { claimMenuKey, MenuKey, releaseMenuKey } from "./menuKey";
import { Reveal } from "./reveal";

/** The keyboard's ring. Drawn inside the view where a scroll view would cut it. */
export const RING = "focus-visible:ring-2 focus-visible:ring-ring";

type Props = Parameters<typeof BaseButton>[0] & { class?: string };

/** The content sits in the middle unless the class lays it out itself. */
function centred(own: string): string {
  const across = own.includes("items-") ? "" : "items-center ";
  // In a row, what is in front stays in front.
  const along = own.includes("justify-") || own.includes("flex-row") ? "" : "justify-center ";
  return `${across}${along}`;
}

export function Pressable(props: Props): JSX.Element {
  const reveal = Reveal();
  const menu = MenuKey();
  cleanup(() => releaseMenuKey(menu));
  let node: ViewRef | null = null;
  return (
    <BaseButton
      {...props}
      ref={(next: ViewRef) => {
        node = next;
        (props.ref as ((n: ViewRef) => void) | undefined)?.(next);
      }}
      onFocusIn={() => {
        props.onFocusIn?.();
        claimMenuKey(menu);
        if (node) reveal?.(node);
      }}
      onFocusOut={() => {
        props.onFocusOut?.();
        releaseMenuKey(menu);
      }}
      class={`min-h-6 min-w-6 cursor-pointer disabled:cursor-default ${centred(props.class ?? "")}${RING} ${props.class ?? ""}`}
    />
  );
}
