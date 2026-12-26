/** The chat's change of Library Prayers and its Undo, bound to the Library it was made for. */
import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { ChatUndo } from "../src/builtInModel/chatHost";
import { editChatPrayers } from "../src/builtInModel/chatUndo";

const prayer = (id: string): Prayer => ({ id, type: "prayer", variants: [], structure: [] });

/** Two Prayers, each with its drafts and one step back. */
function session() {
  const drafts: Record<string, { prayer: Prayer; before?: Prayer }> = { "a.json": { prayer: prayer("a") }, "b.json": { prayer: prayer("b") } };
  const state = {
    library: { root: "/one", entries: [{ id: "a", path: "a.json", title: "A" }, { id: "b", path: "b.json", title: "B" }] },
    editPrayersAt: async (changes: Array<{ path: string; edit: (p: Prayer) => Prayer }>) =>
      changes.map(({ path, edit }) => {
        drafts[path] = { prayer: edit(drafts[path]!.prayer), before: drafts[path]!.prayer };
        return path;
      }),
    draftAt: (path: string) => drafts[path],
    stepPrayerAt: (path: string) => {
      drafts[path] = { prayer: drafts[path]!.before! };
      return true;
    },
  };
  return { state, drafts };
}
const changes = ["a", "b"].map((id) => ({ prayer: id, apply: (p: Prayer) => ({ ...p, type: "changed" }) }));

async function changed() {
  const s = session();
  let undo!: ChatUndo;
  await editChatPrayers(() => s.state, "/one", changes, (u) => (undo = u));
  return { ...s, undo };
}

describe("the Undo on the chat's answer", () => {
  it("steps every Prayer it changed back", async () => {
    const { undo, drafts } = await changed();
    expect(await undo.run()).toEqual({ undone: 2, message: "" });
    expect([drafts["a.json"]!.prayer.type, drafts["b.json"]!.prayer.type]).toEqual(["prayer", "prayer"]);
  });

  it("leaves one changed since, and names it", async () => {
    const { undo, drafts } = await changed();
    drafts["a.json"] = { prayer: prayer("typed") };
    expect(await undo.run()).toEqual({ undone: 1, message: "Could not undo A: it was changed since" });
    expect(drafts["a.json"]!.prayer.id).toBe("typed");
  });

  it("is void once another Library is open, and so is a late change", async () => {
    const { undo, state, drafts } = await changed();
    state.library = { ...state.library, root: "/two" };
    expect(undo.stands()).toBe(false);
    expect(await undo.run()).toEqual({ undone: 0, message: "" });
    expect(drafts["a.json"]!.prayer.type).toBe("changed");
    await expect(editChatPrayers(() => state, "/one", changes)).rejects.toThrow("Another Library was opened meanwhile");
  });
});
