/** A first start beside the Electron app: its settings come over (settingsTakeover). */
import { OLD_TRUSTED_FILE, planTakeover, SETTINGS_EXPORT_FILE } from "@orthodox-prayer-toolkit/editor/settingsTakeover";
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
    const read = (name: string) => readFile(join(dir, name), "utf8").catch(() => null);
    const plan = planTakeover(
      (key) => localStorage.getItem(key),
      await read(SETTINGS_EXPORT_FILE),
      await read(OLD_TRUSTED_FILE),
    );
    if (!plan) return null;
    for (const [key, value] of plan.entries) localStorage.setItem(key, value);
    const agent = plan.agentAccessWasOn ? " Turn agent access on again in App settings." : "";
    return () =>
      toast({
        color: "accent",
        title: "Settings taken over",
        message: `Your recent Libraries came over from the old app.${agent}`,
        autoClose: 12_000,
      });
  } catch (error) {
    // The app works without them.
    console.error("Could not take over the old app's settings", error);
    return null;
  }
}
