/** One-time move to the current file format (LibraryMigrationDialog.tsx). After a run only what was left is shown. */
import { Scroll, signal, Text, View } from "nsh";
import {
  migrationPromptText,
  migrationReportClean,
  migrationTokensKeptReason,
  fileStem,
  type LibraryMigrationReport,
} from "@orthodox-prayer-toolkit/editor/session";
import { Button } from "../../ui/Button";
import { Modal } from "../../ui/Modal";
import { pick, session, stillHere } from "../../app/store";
import { recoveryHolds } from "../../recovery";

/** A Prayer by its title, by its file's name where it cannot be read. */
const titleOf = (path: string): string => session().sidebarEntries.find((e) => e.path === path)?.title?.trim() || fileStem(path);

/** Seven at first; "Show more" lists the rest, and the list scrolls. */
function PathList(props: { paths: string[]; testID: string }) {
  const all = signal(false);
  return (
    <View class="gap-1">
      <Scroll testID={props.testID} class="max-h-[140px]">
        <Each of={all() ? props.paths : props.paths.slice(0, 7)}>{(p) => <Text class="text-xs text-popover-foreground">{p()}</Text>}</Each>
      </Scroll>
      <If when={!all() && props.paths.length > 7}>
        <View class="flex-row">
          <Button size="compact" variant="subtle" onPress={() => all.set(true)}>
            Show more
          </Button>
        </View>
      </If>
    </View>
  );
}

export type MigrationResult = { report: LibraryMigrationReport; legacyTokensBefore: boolean };

export const LEFTOVERS_TITLE = "Some prayers were not updated";

/** What an update run left: said here and in Library settings. */
export function Leftovers(props: { result: MigrationResult }) {
  const report = () => props.result.report;
  const tokensKept = () => migrationTokensKeptReason(report(), props.result.legacyTokensBefore);
  return (
    <View testID="migration-leftovers" class="gap-2.5">
      <If when={report().skippedUnsaved.length > 0}>
        <View class="gap-1">
          <Text class="text-sm font-semibold text-popover-foreground">Unsaved: saving updates them</Text>
          <PathList testID="left-unsaved" paths={report().skippedUnsaved.map(titleOf)} />
        </View>
      </If>
      <If when={report().failed.length > 0}>
        <View class="gap-1">
          <Text class="text-sm font-semibold text-brand">Failed, file unchanged</Text>
          <PathList testID="left-failed" paths={report().failed.map((f) => `${titleOf(f.path)}: ${f.reason}`)} />
        </View>
      </If>
      <If when={tokensKept()}>
        <Text class="text-sm text-muted-foreground">{tokensKept()!}</Text>
      </If>
    </View>
  );
}

/** Runs the update; what it left, else null. */
export async function runMigration(): Promise<MigrationResult | null> {
  const legacyTokensBefore = session().migrationStatus.legacyTokens;
  const still = stillHere("library");
  const report = await session().migrateLibrary();
  // Leftovers (failed / unsaved) are not asked again this session. Another Library's question stays.
  if (!still()) session().dismissMigration();
  return report && !migrationReportClean(report) ? { report, legacyTokensBefore } : null;
}

export function MigrationDialog() {
  const result = signal<MigrationResult | null>(null);
  const status = pick((s) => s.migrationStatus);
  const busy = pick((s) => s.busy);
  const library = pick((s) => Boolean(s.library));
  // Restoring comes first: the update would make every restored Prayer the older one.
  const open = () => library() && (result() !== null || (status().pending && !recoveryHolds()));

  const close = () => {
    if (!result()) session().dismissMigration();
    result.set(null);
  };
  const migrate = () => void runMigration().then((left) => result.set(left));
  const prompt = () => migrationPromptText(status());

  return (
    <Modal
      open={open()}
      rank="waits"
      title={result() ? LEFTOVERS_TITLE : prompt().title}
      size="md"
      footerFlush
      locked={busy()}
      onClose={close}
      footer={
        <If
          when={result()}
          else={
            <View class="flex-row gap-2">
              <Button disabled={busy()} onPress={close}>
                Not now
              </Button>
              <Button variant="filled" testID="migrate" loading={busy()} onPress={migrate}>
                {prompt().confirm}
              </Button>
            </View>
          }
        >
          <Button variant="filled" onPress={close}>
            Close
          </Button>
        </If>
      }
    >
      <If
        when={result()}
        else={
          <View class="gap-2">
            <Each of={prompt().details}>{(d) => <Text class="text-sm text-popover-foreground">{d()}</Text>}</Each>
          </View>
        }
      >
        <Leftovers result={result()!} />
      </If>
    </Modal>
  );
}
