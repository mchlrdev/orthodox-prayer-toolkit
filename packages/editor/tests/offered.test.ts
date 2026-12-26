// @vitest-environment jsdom
/** What is done is what was offered: a file that changed before the watcher said so changes the banner, nothing else. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { layoutOf, layoutText, marginsOf, startSession, textOf, withText } from "./sessionHarness";

const BASE = samplePrayer("a", "a");
const MARGIN = layoutText(layoutOf({ marginInside: 10 }));
let app: Awaited<ReturnType<typeof startSession>>;
beforeEach(() => vi.resetModules());
afterEach(() => app.unmount());

/** An edited Prayer, the Library open. */
async function edited() {
  app = await startSession({ "a.json": prayerFileText(BASE), "a.layout.json": MARGIN });
  await app.open("a.json");
  await act(async () => app.session.updateDraft(withText(app.session.draftAt("a.json")!.prayer, "mine")));
}
const changedOutside = async () => {
  await app.write("a.json", withText(BASE, "theirs"));
  await app.seen("a.json");
};
const mine = () => textOf(app.session.draftAt("a.json")!.prayer);

describe("the file changes between the offer and the press", () => {
  it("Use the other version: the file is gone by now, the work stays and the choices are new", async () => {
    await edited();
    await changedOutside();
    expect(app.session.choiceForGood).toBe(false);
    delete app.toolkit.files["a.json"];
    await act(async () => app.session.reloadFromDisk("a.json"));
    expect(mine()).toBe("mine");
    expect(app.session.draftAt("a.json")!.diskConflict).toBe("deleted");
    expect(app.session.choiceForGood).toBe(true);
    // Pressed again, it is what the banner says now.
    await act(async () => app.session.reloadFromDisk("a.json"));
    expect(app.session.draftAt("a.json")).toBeUndefined();
  });

  it("Save my version: the file holds no Prayer by now, nothing is written or moved", async () => {
    await edited();
    await changedOutside();
    app.toolkit.files["a.json"] = "{ half";
    await act(async () => app.session.saveMyVersion("a.json"));
    expect(app.toolkit.files["a.json"]).toBe("{ half");
    expect(app.toolkit.trash).toEqual([]);
    expect(mine()).toBe("mine");
  });

  it("Save my version: the layout file is damaged by now, it is not moved unasked", async () => {
    await edited();
    await act(async () => app.session.showPages(true));
    await act(async () => app.drafts.changeLayoutFile("/lib", "a.json", () => layoutOf({ marginInside: 20 })));
    await app.writeLayout("a.json", layoutText(layoutOf({ marginInside: 40 })));
    app.toolkit.files["a.layout.json"] = "{ half";
    await act(async () => app.session.saveMyVersion("a.json"));
    expect(app.toolkit.files["a.layout.json"]).toBe("{ half");
    expect(app.toolkit.trash).toEqual([]);
    expect(app.session.layoutUnreadable).toBe("damaged");
    expect(marginsOf(app.drafts.getLayoutDraft("/lib", "a.json")!.file).inside).toBe(20);
  });

  it("Discard all: a file gone by now is counted first", async () => {
    await edited();
    await act(async () => app.session.setPendingLeave({ type: "close-window" }));
    expect(app.session.unsavedWithoutFile).toBe(0);
    delete app.toolkit.files["a.json"];
    let left: unknown = "nothing";
    await act(async () => void (left = await app.session.handleLeaveDiscard()));
    expect(left).toBeNull();
    expect(mine()).toBe("mine");
    expect(app.session.pendingLeave).not.toBeNull();
    expect(app.session.unsavedWithoutFile).toBe(1);
    await act(async () => void (left = await app.session.handleLeaveDiscard()));
    expect(left).toEqual({ type: "close-window" });
    expect(app.session.draftAt("a.json")).toBeUndefined();
  });
});
