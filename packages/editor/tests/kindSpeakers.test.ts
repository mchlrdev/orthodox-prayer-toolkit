// @vitest-environment jsdom
/** Turning a Kind's speakers off says what it took, and both its Undo and the switch give it back. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { startSession, withText } from "./sessionHarness";

const block = (id: string, speaker?: string) => ({ ...samplePrayer().structure[0]!, id, kind: "hymn", ...(speaker ? { speaker } : {}) });
const HYMNS: Prayer = { ...samplePrayer("a", "a"), structure: [block("b1", "priest"), block("b2", "people"), block("b3")], kinds: [{ id: "hymn", speaker: true }] };
let app: Awaited<ReturnType<typeof startSession>>;
beforeEach(() => vi.resetModules());
afterEach(() => app.unmount());

const speakers = () => app.session.draftAt("a.json")!.prayer.structure.map((b) => b.speaker ?? null);
async function off() {
  app = await startSession({ "a.json": prayerFileText(HYMNS) });
  await app.open("a.json");
  app.notices.length = 0;
  await act(async () => app.session.setKindSpeaker("hymn", false));
  expect(speakers()).toEqual([null, null, null]);
  expect(app.notices.map((n) => n.title)).toEqual(["Speaker removed from 2 blocks"]);
}

describe("speakers of a Kind turned off", () => {
  it("come back when turned on again", async () => {
    await off();
    await act(async () => app.session.setKindSpeaker("hymn", true));
    expect(speakers()).toEqual(["priest", "people", null]);
  });

  it("come back by the notice's Undo", async () => {
    await off();
    await act(async () => app.notices[0]!.action!.onPress());
    expect(speakers()).toEqual(["priest", "people", null]);
    expect(app.session.draftAt("a.json")!.dirty).toBe(false);
  });

  it("come back by it after other edits, which stay", async () => {
    await off();
    await act(async () => app.session.updateDraft(withText(app.session.draftAt("a.json")!.prayer, "typed")));
    await act(async () => app.notices[0]!.action!.onPress());
    expect(speakers()).toEqual(["priest", "people", null]);
    expect(app.session.draftAt("a.json")!.prayer.structure[0]!.translations![0]!.text).toBe("typed");
  });

  it("come back by it while another Prayer is shown, also in one saved and let go", async () => {
    app = await startSession({ "a.json": prayerFileText(HYMNS), "b.json": prayerFileText(samplePrayer("b", "b")) });
    await app.open("a.json");
    await act(async () => app.session.setKindSpeaker("hymn", false));
    const undo = app.notices.find((n) => n.action)!.action!.onPress;
    await act(async () => void (await app.session.saveDraft()));
    await app.open("b.json");
    expect(app.session.draftAt("a.json")).toBeUndefined();
    await act(async () => void (undo(), await new Promise((resolve) => setTimeout(resolve, 0))));
    expect(speakers()).toEqual(["priest", "people", null]);
    expect(app.session.draftAt("a.json")!.dirty).toBe(true);
    expect(app.session.selectedPath).toBe("b.json");
  });

  it("leaves another Library's Prayer of the same name alone when its notice's Undo is pressed late", async () => {
    await off();
    await act(async () => void (await app.session.saveAll()));
    await act(async () => void (await app.session.openRecentLibrary("/other")));
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(app.session.library?.root).toBe("/other");
    });
    await app.open("a.json");
    await act(async () => app.notices.find((n) => n.action)!.action!.onPress());
    expect(app.session.draftAt("a.json")!.dirty).toBe(false);
    expect(app.session.draftAt("a.json")!.prayer.kinds).toEqual([{ id: "hymn" }]);
  });
});
