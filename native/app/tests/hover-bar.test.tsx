/** The bar above a hovered Block can be reached with the mouse; buttons show the hand. */
import { describe, expect, open, test } from "nsh/test";
import { cells, openExamples, openPrayer } from "./helpers";

describe("the bar above a Block", () => {
  test("stays while the pointer is on it, and moves on to another Block", async () => {
    const { app } = await openExamples(open);
    await openPrayer(app, "ostergebete");
    const [first, second, third] = [0, 1, 2].map((row) => cells(app)[row]!);
    const bar = () => app.layout("id:block-chrome")!;

    await app.hover(`id:${third!.id}`);
    await app.waitFor("id:block-chrome");
    const own = bar().y;
    // It lies over the row before; there it is the bar that counts.
    expect(own).toBeLessThan(third!.y);
    await app.hover("id:bar-up");
    await app.wait(700);
    expect(bar().y).toBe(own);
    await app.hover("id:bar-remove");
    await app.wait(700);
    expect(bar().y).toBe(own);

    // Away from the bar the other Block has its own at once.
    await app.hover(`id:${second!.id}`);
    await app.wait(50);
    expect(bar().y).toBeLessThan(own);
    await app.hover(`id:${first!.id}`);
    await app.wait(50);
    expect(bar().y).toBeLessThan(second!.y);
  });
});
