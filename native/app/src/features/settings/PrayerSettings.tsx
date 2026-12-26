/** Prayer settings (PrayerSettingsModal.tsx). */
import { effect, untracked, View } from "nsh";
import { SettingsHub } from "../../ui/SettingsHub";
import { pick, session } from "../../app/store";
import { prayerPane, prayerSettings, renamingFile, type PrayerPane } from "../../app/ui";
import { PrayerBasics } from "../forms/PrayerBasics";
import { ExtraFields } from "./ExtraFields";
import { Languages } from "./Languages";
import { Speakers } from "./Speakers";
import { Kinds } from "./Kinds";

export function PrayerSettings() {
  const prayer = pick((s) => (s.createDraft ? null : s.draft));
  const path = pick((s) => s.selectedPath);
  // Another Prayer starts on the first pane again.
  effect(() => {
    path();
    untracked(() => prayerPane.set("prayer"));
  });

  return (
    <SettingsHub<PrayerPane>
      open={prayerSettings() && prayer() !== null}
      title="Prayer settings"
      nav={[
        { id: "prayer", label: "Prayer", icon: "file-text" },
        { id: "languages", label: "Languages", icon: "language" },
        { id: "speakers", label: "Speakers", icon: "microphone" },
        { id: "kinds", label: "Kinds", icon: "palette" },
      ]}
      pane={prayerPane()}
      onPane={(pane) => prayerPane.set(pane)}
      onClose={() => {
        prayerSettings.set(false);
        renamingFile.set(false);
      }}
    >
      {(pane) => (
        <View>
          <If when={prayer()}>
            <If when={pane === "prayer"}>
              <View class="gap-6">
                <PrayerBasics
                  renaming={renamingFile()}
                  prayer={prayer()!}
                  onChange={(next, options) => session().updateDraft(next, options)}
                />
                <ExtraFields prayer={prayer()!} onChange={(next, options) => session().updateDraft(next, options)} />
              </View>
            </If>
            <If when={pane === "languages"}>
              <Languages prayer={prayer()!} />
            </If>
            <If when={pane === "speakers"}>
              <Speakers prayer={prayer()!} />
            </If>
            <If when={pane === "kinds"}>
              <Kinds prayer={prayer()!} />
            </If>
          </If>
        </View>
      )}
    </SettingsHub>
  );
}
