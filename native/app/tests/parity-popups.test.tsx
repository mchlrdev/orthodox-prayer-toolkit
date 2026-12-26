/** Popups stay inside the window, also near its right edge and in a narrow one. */
import { describe, expect, open, test, type App } from "nsh/test";
import { cells, openExamples, openPrayer } from "./helpers";

const ID = "ostergebete";

function inside(app: App, width: number, selector: string) {
  const box = app.layout(selector)!;
  console.log(width, selector, Math.round(box.x), Math.round(box.x + box.width));
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
}

describe("popups stay inside the window", () => {
  for (const width of [1280, 900, 400]) {
    test(`${width} wide`, async () => {
      const { app } = await openExamples(open, { width });
      if (app.shows("role:button[Expand library sidebar]")) await app.press("role:button[Expand library sidebar]");
      await openPrayer(app, ID);
      await app.press("id:add-column");
      inside(app, width, "text:English");
      await app.press("text:English");

      const right = cells(app).reduce((a, b) => (b.x > a.x ? b : a));
      await app.hover(`id:${right.id}`);
      await app.waitFor("id:kind-trigger");
      await app.press("id:kind-trigger");
      inside(app, width, "role:button[Edit kind Verse]");
      inside(app, width, "role:button[Heading]");
      await app.keyboard.press("escape");

      await app.hover(`id:${right.id}`);
      if (app.shows("id:speaker-trigger")) {
        await app.press("id:speaker-trigger");
        inside(app, width, "text:No speaker");
        await app.keyboard.press("escape");
      }

      // The hover bar of the first Block goes before the header above it is pressed.
      await app.hover("id:title");
      await app.wait(500);
      await app.press("id:chip:en::standard");
      inside(app, width, "text:Show instead");
      await app.keyboard.press("escape");

      await app.rightClick(`id:${right.id}`);
      await app.wait(100);
      if (app.shows("text:Delete block")) {
        inside(app, width, "text:Delete block");
        await app.press("text:Kind");
        await app.wait(200);
        inside(app, width, "text:Subheading");
      }
    });
  }

  test("a right-click menu at the bottom edge opens upwards, with room for its submenus", async () => {
    const { app } = await openExamples(open, { height: 420 });
    await openPrayer(app, ID);
    const bottom = (selector: string) => {
      const box = app.layout(selector)!;
      console.log(selector, Math.round(box.y), Math.round(box.y + box.height));
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(420);
    };
    await app.rightClick("id:prayer:tropar-prokopios");
    await app.wait(200);
    bottom("text:Delete…");
    await app.keyboard.press("escape");
    const low = cells(app).filter((c) => c.y > 100 && c.y < 400).at(-1)!;
    await app.rightClick(`id:${low.id}`);
    await app.wait(200);
    bottom("text:Delete block");
    await app.press("text:Kind");
    await app.wait(300);
    bottom("text:Verse >> nth=0");
    bottom("text:Subheading >> nth=0");
  });
});
