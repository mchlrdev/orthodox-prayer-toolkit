/** The theme's colors: text can be read in both schemes, and a primary button stands out. */
import { describe, expect, test } from "nsh/test";
import theme from "../theme.json";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast of two opaque colors. */
function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

describe("primary buttons", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(scheme, () => {
      const c = theme.cssVars[scheme];
      expect(contrast(c["primary-foreground"], c.primary)).toBeGreaterThan(4.5);
      for (const under of [c.background, c.popover]) {
        expect(contrast(c.primary, under)).toBeGreaterThan(4.5);
        expect(contrast(c.primary, under)).toBeGreaterThan(2 * contrast(c.disabled, under));
      }
    });
  }
});

/** A color with alpha as it shows over an opaque one. */
function over(color: string, under: string): string {
  const m = /rgba\(([^)]+)\)/.exec(color);
  if (!m) return color;
  const [r, g, b, a] = m[1]!.split(",").map(Number) as [number, number, number, number];
  const base = [1, 3, 5].map((i) => parseInt(under.slice(i, i + 2), 16));
  const mix = [r, g, b].map((c, i) => Math.round(c * a + base[i]! * (1 - a)));
  return `#${mix.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

describe("text contrast", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(scheme, () => {
      const c = theme.cssVars[scheme];
      const low: string[] = [];
      const check = (text: string, under: string, on: string, least = 4.5) => {
        const ratio = contrast(text, under);
        if (ratio < least) low.push(`${on}: ${ratio.toFixed(2)}`);
      };
      const surfaces = { background: c.background, popover: c.popover, sidebar: c.sidebar, card: c.card };
      for (const [name, surface] of Object.entries(surfaces)) {
        for (const key of ["foreground", "muted-foreground", "faint-foreground", "brand", "warning", "destructive"] as const) {
          check(c[key], surface, `${key} on ${name}`);
        }
        // Hovered and chosen rows, badges and washes.
        for (const wash of ["hover", "hover-strong", "row-hover"] as const) {
          check(c["muted-foreground"], over(c[wash], surface), `muted on ${wash} on ${name}`);
          check(c.foreground, over(c[wash], surface), `foreground on ${wash} on ${name}`);
        }
        check(c.brand, over(c["brand-soft"], surface), `brand on brand-soft on ${name}`);
        check(c.warning, over(c["warning-soft"], surface), `warning on warning-soft on ${name}`);
      }
      check(c["on-brand"], c["brand-strong"], "on-brand on brand-strong");
      // The current find match in the text.
      check(c["primary-foreground"], c.brand, "primary-foreground on brand");
      // A disabled button's label can still be read.
      check(c["disabled-foreground"], c.disabled, "disabled button", 3);
      check(c["disabled-foreground"], c.popover, "disabled row", 3);
      expect(low).toEqual([]);
    });
  }
});
