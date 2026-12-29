/** What's new: what is unseen is open, older releases are rows that open in place. */
import { expect, open, test } from "nsh/test";

test("an older release opens in its row", async () => {
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    storage: { "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "0.4.1" }) },
  });
  await app.waitFor("id:whats-new");
  expect(app.shows("text:Maximum column width is a slider, from narrow to no limit")).toBe(true);
  expect(app.shows("text:App settings are sorted into sections, like Library and Prayer settings")).toBe(false);
  await app.press("id:release:0.4.1");
  await app.waitFor("text:App settings are sorted into sections, like Library and Prayer settings");
  await app.press("id:release:0.4.1");
  await app.wait(400);
  expect(app.shows("text:App settings are sorted into sections, like Library and Prayer settings")).toBe(false);
});
