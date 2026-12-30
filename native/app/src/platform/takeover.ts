/** A first start beside the old Electron app: its Libraries come over (settingsTakeover). */
import { OLD_TRUSTED_FILE, planTakeover } from "@orthodox-prayer-toolkit/editor/settingsTakeover";
import { readFile } from "fs/promises";
import { join } from "path";
import { Files } from "toolkit-native";
import { toast } from "../ui/Feedback";

export const takeoverPorts = { oldAppDir: (): string | null => Files.oldAppDir(process.dataDir ?? "") };

/** Gives what to say once the window is up; null when nothing was taken over. */
export async function takeOverOldSettings(): Promise<(() => void) | null> {
  try {
    const dir = takeoverPorts.oldAppDir();
    if (!dir) return null;
    const text = await readFile(join(dir, OLD_TRUSTED_FILE), "utf8").catch(() => null);
    const entries = planTakeover((key) => localStorage.getItem(key), text, Date.now());
    if (!entries) return null;
    for (const [key, value] of entries) localStorage.setItem(key, value);
    return () =>
      toast({
        color: "accent",
        title: "Libraries taken over",
        message: "Your recent Libraries came over from the old app.",
        autoClose: 12_000,
      });
  } catch (error) {
    // The app works without them.
    console.error("Could not take over the old app's Libraries", error);
    return null;
  }
}
