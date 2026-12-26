/**
 * A button that asks on itself: the first press changes its words to what it
 * will do, the second does it. For what cannot be undone, in place of a second
 * dialog.
 */
import { signal, type ViewRef } from "nsh";
import { Button, type ButtonSize, type ButtonVariant } from "./Button";
import type { IconName } from "./Icon";

/** A double click is not a yes. */
const ARM_MS = 300;

export function ConfirmButton(props: {
  children: string;
  /** What the second press does ("Delete from 4 blocks"). */
  confirm: string;
  onConfirm: () => void;
  /** false: nothing to lose, one press does it. */
  asks?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  class?: string;
  testID?: string;
  /** For screen readers: which one the words act on. */
  label?: string;
  ref?: (node: ViewRef) => void;
}) {
  const armed = signal(false);
  let at = 0;
  return (
    <Button
      ref={props.ref}
      testID={props.testID}
      label={armed() ? undefined : props.label}
      variant={armed() ? "accent" : (props.variant ?? "danger")}
      size={props.size}
      icon={props.icon}
      class={props.class}
      disabled={props.disabled}
      loading={props.loading}
      onLeave={() => armed.set(false)}
      onPress={() => {
        if (props.asks === false) return props.onConfirm();
        if (!armed()) {
          at = Date.now();
          armed.set(true);
          return;
        }
        if (Date.now() - at < ARM_MS) return;
        armed.set(false);
        props.onConfirm();
      }}
    >
      {armed() ? props.confirm : props.children}
    </Button>
  );
}
