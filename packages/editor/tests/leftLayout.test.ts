// @vitest-environment jsdom
/** A layout file that stays behind is named, and no new Prayer takes it over. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { layoutOf, layoutText, startSession } from "./sessionHarness";

const A = samplePrayer("a", "a");
const OLD = layoutText(layoutOf({ marginInside: 10 }));
let app: Awaited<ReturnType<typeof startSession>>;
beforeEach(() => vi.resetModules());
afterEach(() => app.unmount());

const messages = () => app.notices.map((n) => n.message);

describe("a layout file left behind", () => {
  it("by a delete is named", async () => {
    app = await startSession({ "a.json": prayerFileText(A), "a.layout.json": OLD }, (toolkit) => {
      const trash = toolkit.api.trashText!;
      toolkit.api.trashText = async (root, path, expected) => {
        if (path.endsWith(".layout.json")) throw new Error("It is in use.");
        return trash(root, path, expected);
      };
    });
    await act(async () => app.session.deleteEntry(app.session.sidebarEntries[0]!));
    expect(app.toolkit.files["a.json"]).toBeUndefined();
    expect(messages()).toContain("The print layout stayed at a.layout.json. It is in use.");
  });

  it("goes to the Trash before a new Prayer takes its file name", async () => {
    app = await startSession({ "b.json": prayerFileText(samplePrayer("b", "b")), "a.layout.json": OLD });
    app.notices.length = 0;
    await act(async () => void (await app.session.createPrayer(A, { lang: "de", variant: "standard" })));
    expect(app.toolkit.files["a.json"]).toBeDefined();
    expect(app.toolkit.files["a.layout.json"]).toBeUndefined();
    expect(app.toolkit.trash).toEqual([{ path: "a.layout.json", text: OLD }]);
    expect(messages()).toContain("A print layout left behind at a.layout.json was moved to the Trash.");
  });

  it("is renamed where there is no Trash", async () => {
    app = await startSession({ "b.json": prayerFileText(samplePrayer("b", "b")), "a.layout.json": OLD }, (toolkit) => {
      delete toolkit.api.trashText;
    });
    await act(async () => void (await app.session.createPrayer(A, { lang: "de", variant: "standard" })));
    expect(app.toolkit.files["a.layout.json"]).toBeUndefined();
    expect(app.toolkit.files["a.left-behind.layout.json"]).toBe(OLD);
  });

  it("is not taken over by a renamed Prayer", async () => {
    app = await startSession({ "b.json": prayerFileText(samplePrayer("b", "b")), "a.layout.json": OLD });
    await app.open("b.json");
    await act(async () => app.session.updateDraft({ ...app.session.draftAt("b.json")!.prayer, id: "a" }));
    await act(async () => app.session.saveDraft());
    expect(app.toolkit.files["a.json"]).toBeDefined();
    expect(app.toolkit.files["a.layout.json"]).toBeUndefined();
    expect(app.toolkit.trash.map((t) => t.text)).toContain(OLD);
  });
});
