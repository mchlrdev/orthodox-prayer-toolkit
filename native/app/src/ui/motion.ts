/**
 * Every motion of the app, after Fluid Functionalism's three speeds: springs on
 * the way in (no bounce), a shorter ease on the way out. Only opacity, colour
 * and transform move, so nothing is laid out again (the accordion is the one
 * exception). nsh drops all of it when the system asks for reduced motion.
 * Menus, popovers, lists and tooltips do not move; the hover highlight in them
 * does (GlideHover): see docs/development.md.
 */
import type { LayoutAnimationAnimation, ViewStyle } from "nsh";

export type Speed = "fast" | "moderate" | "slow";

/** Critically damped: stiffness is (2π / felt length)², for 80, 160 and 240 ms. */
const SPRING = {
  fast: { stiffness: 6170, damping: 157 },
  moderate: { stiffness: 1540, damping: 79 },
  slow: { stiffness: 685, damping: 52 },
} as const;
const ENTER_MS: Record<Speed, number> = { fast: 80, moderate: 160, slow: 240 };
const EXIT_MS: Record<Speed, number> = { fast: 60, moderate: 120, slow: 160 };

/** A style change of `properties` springs to its new value. */
export function move(properties: string, speed: Speed = "fast"): ViewStyle {
  const { stiffness, damping } = SPRING[speed];
  return { transitionProperty: properties, transitionTimingFunction: `spring(${stiffness}, ${damping})` };
}

/** The same for a change on the way out. */
export function leave(properties: string, speed: Speed = "fast"): ViewStyle {
  return { transitionProperty: properties, transitionDuration: EXIT_MS[speed], transitionTimingFunction: "ease-out" };
}

/** Hover, focus and chosen colours. */
export const COLORS = move("colors");
/** A control that also gives way under the pointer (`active:scale`). */
export const PRESS = move("colors, opacity, transform");

/** A list's hover highlight on its way to the next row. */
export const TRAVEL: LayoutAnimationAnimation = { type: "spring", ...SPRING.fast };
/** A row that gives way under the pointer: less than a button, being wide. */
export const ROW_PRESS = "active:scale-[0.985]";

/** Frames that change: an accordion's card and what it pushes. */
export const GROW: LayoutAnimationAnimation = { type: "spring", ...SPRING.moderate };
export const SHRINK: LayoutAnimationAnimation = { type: "easeOut", duration: EXIT_MS.moderate };

/** The timing of an entrance played by `createMotion`, which takes a tween, and of an exit. */
export const tween = (speed: Speed) => ({ duration: ENTER_MS[speed], easing: "easeOut" as const });
export const exit = (speed: Speed) => ({ duration: EXIT_MS[speed], easing: "easeOut" as const });

/** For nsh's toast queue: how long a toast counts as entering, and stays while leaving. */
export const TOAST_TIMES = { duration: ENTER_MS.moderate, exitDuration: EXIT_MS.moderate };
