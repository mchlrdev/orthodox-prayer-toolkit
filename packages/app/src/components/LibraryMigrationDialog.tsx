import { Button, Group, List, Modal, ScrollArea, Stack, Text } from "@mantine/core";
import {
  migrationPromptText,
  migrationReportClean,
  migrationTokensKeptReason,
  fileStem,
  type LibraryMigrationReport,
  type LibraryMigrationStatus,
} from "@orthodox-prayer-toolkit/editor/session";

type Props = {
  opened: boolean;
  status: LibraryMigrationStatus;
  /** Set after a run: the dialog shows the result instead of the prompt. */
  report: LibraryMigrationReport | null;
  /** Legacy speaker tokens existed when the run started. */
  legacyTokensBefore: boolean;
  busy?: boolean;
  onMigrate: () => void;
  /** "Not now" (prompt) or "Close" (report). */
  onClose: () => void;
};

function PathList({ paths }: { paths: string[] }) {
  return (
    <ScrollArea.Autosize mah={140} type="auto">
      <List size="xs" spacing={2} pr={20}>
        {paths.map((p) => (
          <List.Item key={p}>
            <Text size="xs">
              {p}
            </Text>
          </List.Item>
        ))}
      </List>
    </ScrollArea.Autosize>
  );
}

/**
 * One-time move to the current file format: asks "Update N prayers …?", then
 * shows only what was skipped or failed.
 */
export function LibraryMigrationDialog({
  opened,
  status,
  report,
  legacyTokensBefore,
  busy = false,
  onMigrate,
  onClose,
}: Props) {
  if (report) {
    const tokensKept = migrationTokensKeptReason(report, legacyTokensBefore);
    return (
      <Modal
        opened={opened && !migrationReportClean(report)}
        onClose={onClose}
        title="Some prayers were not updated"
        size="md"
        centered
      >
        <Stack gap="sm">
          {report.skippedUnsaved.length > 0 ? (
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                Unsaved: saving updates them
              </Text>
              <PathList paths={report.skippedUnsaved.map(fileStem)} />
            </Stack>
          ) : null}
          {report.failed.length > 0 ? (
            <Stack gap={4}>
              <Text size="sm" fw={600} c="accent">
                Failed, file unchanged
              </Text>
              <PathList
                paths={report.failed.map((f) => `${fileStem(f.path)}: ${f.reason}`)}
              />
            </Stack>
          ) : null}
          {tokensKept ? (
            <Text size="sm" c="dimmed">
              {tokensKept}
            </Text>
          ) : null}
          <Group justify="flex-end" mt="xs">
            <Button onClick={onClose}>Close</Button>
          </Group>
        </Stack>
      </Modal>
    );
  }

  const prompt = migrationPromptText(status);
  return (
    <Modal
      opened={opened}
      onClose={busy ? () => undefined : onClose}
      title={prompt.title}
      size="md"
      centered
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
    >
      <Stack gap="sm">
        {prompt.details.map((d) => (
          <Text key={d} size="sm">
            {d}
          </Text>
        ))}
        <Group justify="flex-end" gap="xs" mt="xs">
          <Button variant="default" onClick={onClose} disabled={busy}>
            Not now
          </Button>
          <Button onClick={onMigrate} loading={busy}>
            {prompt.confirm}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
