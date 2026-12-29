/**
 * Motion (src/ui/motion.ts) on a held clock: what should move does, what
 * should be done at once is, and it is gone when the system asks for reduced motion. It compares
 * pictures, so it needs the platform's renderer:
 *   sh scripts/locked.sh nsh test tests/motion.test.tsx --target macos --headless
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { readFile } from "fs/promises";
import { APP, cells, copyLibrary, EXAMPLES, frames, openPrayer } from "./helpers";

// The folder dialog cannot be stood in for on a real platform: a recent Library instead.
async function held(options: { reducedMotion?: boolean; width?: number; prayers?: Record<string, string> }) {
  const dir = await copyLibrary(options.prayers);
  const app = await open("../App.tsx", {
    width: options.width ?? 1280,
    height: 840,
    colorScheme: "light",
    reducedMotion: options.reducedMotion,
    clock: {},
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.appearance-prefs": JSON.stringify({ colorScheme: "light" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.wait(400);
  await app.press("text:examples");
  await app.waitFor("text:Select a prayer.", { timeout: 10000 });
  await app.wait(400);
  return { app, clock: app.clock! };
}

/**
 * Whether the picture still changes after 50 ms, i.e. something was moving: by
 * then the app has drawn the new state, and every spring is still on its way.
 */
async function moves(app: App, name: string, act: () => Promise<unknown>): Promise<boolean> {
  app.clock!.pause();
  await act();
  await app.clock!.runFor(50);
  const early = await app.screenshot(`${APP}/.nsh/motion/${name}-early.png`);
  await app.clock!.runFor(1000);
  const settled = await app.screenshot(`${APP}/.nsh/motion/${name}-settled.png`);
  app.clock!.resume();
  return early.length !== settled.length || early.some((byte, i) => byte !== settled[i]);
}

/** Where the highlight of the one list in play is. */
const glideTop = (app: App) => app.layout("id:glide")!.y;

/** `act`, then 24 ms: a travelling highlight is between the rows, a placed one there. */
async function arrives(app: App, act: () => Promise<unknown>): Promise<number> {
  app.clock!.pause();
  await act();
  await app.clock!.runFor(24);
  const early = glideTop(app);
  app.clock!.resume();
  await app.wait(600);
  return early;
}

for (const reducedMotion of [false, true]) {
  describe(reducedMotion ? "reduced motion" : "motion", () => {
    const expected = !reducedMotion;
    // What never moves is tried once: asked for less motion, nothing new can.
    // The reduced half keeps one case per kind of movement (fade, the plate's
    // travel, the highlight's travel, a slide): each is there at once.
    const still = reducedMotion ? () => {} : test;

    still("a menu is there at once", async () => {
      const { app } = await held({ reducedMotion });
      const tag = reducedMotion ? "reduced" : "full";
      // The button's own hover colour is done with before the picture counts.
      await app.hover("role:button[Library menu]");
      await app.wait(500);
      expect(await moves(app, `menu-${tag}`, () => app.press("role:button[Library menu]"))).toBe(false);
    });

    // Style transitions and layout animations are the platform's: it reads the
    // Mac's own Reduce Motion setting, which `reducedMotion` does not change.
    still("the segmented control and the accordion", async () => {
      const { app } = await held({});
      const tag = "full";
      await app.press("role:button[Library menu]");
      await app.press("text:App settings");
      await app.press("id:nav:appearance");
      expect(await moves(app, `segmented-${tag}`, () => app.press("role:radio[Dark]"))).toBe(true);
      await app.press("role:button[Close]");
      await openPrayer(app, "ostergebete");
      await app.press("role:button[Prayer settings]");
      await app.press("id:nav:kinds");
      const header = "role:button[Heading] >> nth=0";
      await app.waitFor(header);
      expect(await moves(app, `accordion-${tag}`, () => app.press(header))).toBe(true);
    });

    test("the bar above a Block fades in once and then just moves", async () => {
      const { app } = await held({ reducedMotion });
      const tag = reducedMotion ? "reduced" : "full";
      await openPrayer(app, "ostergebete");
      const [, second, third] = [0, 1, 2].map((row) => cells(app)[row]!);
      expect(await moves(app, `bar-${tag}`, () => app.hover(`id:${third!.id}`))).toBe(expected);
      // On the next Block the bar is there at once (the plate travels after it).
      const bar = () => app.layout("id:block-chrome")!.y;
      app.clock!.pause();
      await app.hover(`id:${second!.id}`);
      await app.clock!.runFor(24);
      const early = bar();
      await app.clock!.runFor(600);
      expect(bar()).toBe(early);
      app.clock!.resume();
    });

    test("the plate under the pointer travels between Blocks, and keeps to them in a scroll", async () => {
      const { app } = await held({ reducedMotion });
      const tag = reducedMotion ? "reduced" : "full";
      await openPrayer(app, "ostergebete");
      const rows = [1, 4].map((row) => `id:${cells(app)[row]!.id}`);
      await app.hover(rows[0]!);
      await app.wait(600);
      expect(await moves(app, `plate-${tag}`, () => app.hover(rows[1]!))).toBe(expected);
      // The rows go by under the resting pointer: nothing is on its way after
      // them. Both pictures come before the scrollbar starts to fade.
      app.clock!.pause();
      await app.scroll("id:prayer-text", 120);
      await app.clock!.runFor(24);
      const early = await app.screenshot(`${APP}/.nsh/motion/plate-scroll-early.png`);
      await app.clock!.runFor(200);
      const later = await app.screenshot(`${APP}/.nsh/motion/plate-scroll-later.png`);
      expect(early.length === later.length && early.every((byte, i) => byte === later[i])).toBe(true);
    });

    test("the hover highlight glides from row to row, and fades in where the pointer comes in", async () => {
      const { app } = await held({ reducedMotion });
      const rows = ["dankgebete-nach-der-heiligen-kommunion", "ostergebete", "tropar-prokopios"].map((id) => `id:prayer:${id}`);
      const top = (row: number) => app.layout(rows[row]!)!.y;

      // Out of nothing it is in place at once.
      expect(await arrives(app, () => app.hover(rows[0]!))).toBe(top(0));
      const early = await arrives(app, () => app.hover(rows[2]!));
      expect(early > top(0) && early < top(2)).toBe(expected);
      expect(glideTop(app)).toBe(top(2));

      // Away and back elsewhere: no slide in from the old row.
      await app.hover("text:Select a prayer.");
      await app.wait(500);
      expect(await arrives(app, () => app.hover(rows[1]!))).toBe(top(1));

      // A chosen row has its own fill and takes no part.
      await app.press(rows[1]!);
      await app.wait(300);
      expect(app.count("id:glide")).toBe(0);
    });

    still("in a menu the keys move the highlight at once", async () => {
      const { app } = await held({ reducedMotion });
      await app.press("role:button[Library menu]");
      await app.wait(300);
      await app.hover("text:Open library…");
      await app.wait(500);
      const from = glideTop(app);
      // The first place it is seen at after the key. Not after a fixed time: on a
      // busy Mac the row's new highlight can be laid out later than that.
      app.clock!.pause();
      await app.keyboard.press("down");
      let early: number | undefined = app.layout("id:glide")?.y;
      for (let step = 0; step < 50 && (early === undefined || early === from); step++) {
        await app.clock!.runFor(4);
        early = app.layout("id:glide")?.y;
      }
      app.clock!.resume();
      await app.wait(600);
      expect(early).toBeGreaterThan(from);
      // Already where it stays: it did not travel there.
      expect(early).toBe(glideTop(app));
      expect(app.count("id:glide")).toBe(1);
    });

    still("in a list that scrolls, the highlight is on the row under the resting pointer", async () => {
      const one = await readFile(`${EXAMPLES}/ostergebete.json`, "utf8");
      const prayers: Record<string, string> = {};
      for (let i = 10; i < 70; i++) prayers[`p${i}.json`] = one.replace('"ostergebete"', `"p${i}"`);
      const { app } = await held({ reducedMotion, prayers });
      const hovered = "id:prayer:p12";
      const at = app.layout(hovered)!;
      await app.hover(hovered);
      await app.wait(500);

      // Far enough that the list draws other rows.
      for (let turn = 0; turn < 4; turn++) {
        const early = await arrives(app, () => app.scroll("id:prayer-list", turn < 2 ? 700 : -700));
        const middle = at.y + at.height / 2;
        const under = frames(app).find((f) => f.id.startsWith("prayer:") && f.y <= middle && f.y + f.height >= middle);
        expect(app.count("id:glide")).toBe(1);
        expect(early).toBe(glideTop(app));
        if (under) expect(glideTop(app)).toBe(under.y);
      }
    });

    test("in a narrow window a sidebar slides over the text", async () => {
      const { app } = await held({ reducedMotion, width: 800 });
      const tag = reducedMotion ? "reduced" : "full";
      await openPrayer(app, "ostergebete");
      expect(
        await moves(app, `sidebar-${tag}`, () =>
          // At its outer edge: nothing of the open sidebar comes to lie under the pointer.
          app.press("role:button[Expand library sidebar]", { position: { x: 4, y: 12 } }),
        ),
      ).toBe(expected);
      await app.press("role:button[Close sidebar]", { position: { x: 700, y: 400 } });
      expect(app.shows("id:prayer:ostergebete")).toBe(false);
    });
  });
}
