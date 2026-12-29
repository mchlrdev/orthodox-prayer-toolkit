import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { noteGroups, type ReleaseNotesEntry } from "@orthodox-prayer-toolkit/editor/releaseNotes";
import { notesHeading } from "@orthodox-prayer-toolkit/editor/versionLabel";

type Props = {
  opened: boolean;
  entries: ReleaseNotesEntry[];
  onDismiss: () => void;
};

export function WhatsNewDialog({ opened, entries, onDismiss }: Props) {
  if (entries.length === 0) return null;

  return (
    <Modal
      opened={opened}
      onClose={onDismiss}
      title="What’s new"
      size="md"
      centered
      classNames={{ content: "whats-new-dialog" }}
    >
      <Stack gap="md">
        {entries.map((entry) => (
          <Stack key={entry.version} gap="xs">
            <Text fw={600} size="sm">
              {notesHeading(entry.version)}
            </Text>
            {noteGroups(entry).map((group) => (
              <Stack key={group.heading ?? ""} gap={4}>
                {group.heading ? <Text size="sm">{group.heading}</Text> : null}
                {/* Plain list: Mantine List keeps li nowrap + inside markers, which clips wrapped lines. */}
                <ul className="whats-new-list">
                  {group.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Stack>
            ))}
          </Stack>
        ))}
        <Group justify="flex-end">
          <Button color="accent" onClick={onDismiss}>
            Got it
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
