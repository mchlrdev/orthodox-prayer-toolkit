/** Every dialog of the app; each shows itself from the state. */
import { effect, untracked } from "nsh";
import { pick } from "../../app/store";
import { closePrayerDialogs } from "../../app/ui";
import { LeaveDialogs } from "./Leave";
import { RestoreDialog } from "./Restore";
import { NewLibraryDialog } from "./NewLibrary";
import { NewPrayerDialog } from "./NewPrayer";
import { NewTranslationDialog } from "./NewTranslation";
import { EditKindDialog } from "./EditKind";
import { PrayerSettings } from "../settings/PrayerSettings";
import { LibrarySettings } from "../settings/LibrarySettings";
import { MigrationDialog } from "./Migration";
import { ExportDialog } from "./Export";
import { AppSettings } from "../settings/AppSettings";
import { AgentQuestion } from "../../agent/AgentQuestion";
import { UpdateDialog } from "../../updates/UpdateDialog";
import { ImportDialog } from "../../import/ImportDialog";
import { LanguageDialog } from "../../import/LanguageDialog";
import { MoreDialog } from "../../import/MoreDialog";
import { SaveDialog } from "../../import/SaveDialog";
import { LeaveImportDialog } from "../../import/LeaveImportDialog";

export function Dialogs() {
  // Deleted, or gone from outside: nothing about it stays open out of sight.
  const draft = pick((s) => Boolean(s.library && s.draft));
  effect(() => {
    if (!draft()) untracked(closePrayerDialogs);
  });
  return (
    <>
      <PrayerSettings />
      <LibrarySettings />
      <AppSettings />
      <EditKindDialog />
      <ExportDialog />
      <MigrationDialog />
      <NewLibraryDialog />
      <NewPrayerDialog />
      <NewTranslationDialog />
      <RestoreDialog />
      <LeaveDialogs />
      <ImportDialog />
      <MoreDialog />
      <LanguageDialog />
      <SaveDialog />
      <LeaveImportDialog />
      <AgentQuestion />
      <UpdateDialog />
    </>
  );
}
