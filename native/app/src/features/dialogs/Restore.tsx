/** "Restore unsaved changes?": what an app that stopped left of this Library. */
import { effect, signal, Text, untracked, View } from "nsh";
import { Button } from "../../ui/Button";
import { Checkbox } from "../../ui/Choice";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Badge } from "../../ui/Feedback";
import { Modal } from "../../ui/Modal";
import { asking, checkedAtFirst, decideLater, discard, restore, restoring, undecided, type Row } from "../../recovery";

const SHOWN = 5;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "today 14:32", "yesterday 09:10", "12 Dec 14:32". */
export function writtenAt(time: number, now = Date.now()): string {
  const at = new Date(time);
  const two = (n: number) => String(n).padStart(2, "0");
  const day = (d: Date) => d.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const date =
    day(at) === day(new Date(now)) ? "today" : day(at) === day(yesterday) ? "yesterday" : `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return `${date} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** Title, what became of the Prayer since, and when the copy was written. */
function About(props: { row: () => Row }) {
  return (
    <View class="min-w-0 flex-1 flex-row items-center gap-2">
      <View class="min-w-0 shrink">
        <View class="flex-row items-center gap-2">
          <Text class="line-clamp-1 min-w-0 shrink text-sm text-popover-foreground">{props.row().title}</Text>
          <If when={props.row().kind === "import"}>
            <Badge variant="gray">Import</Badge>
          </If>
        </View>
        <If when={props.row().since}>
          <Text class="text-xs text-muted-foreground">{props.row().since!}</Text>
        </If>
      </View>
      <View class="flex-1" />
      <Text class="text-xs text-muted-foreground">{writtenAt(props.row().time)}</Text>
    </View>
  );
}

export function RestoreDialog() {
  const all = signal(false);
  /** What the user ticked or unticked; the other rows are as `checkedAtFirst` says. */
  const picked = signal<Record<string, boolean>>({});
  const open = () => asking() && undecided().length > 0;
  effect(() => {
    if (!open()) return;
    untracked(() => {
      picked.set({});
      all.set(false);
    });
  });
  const list = () => undecided();
  const shown = () => (all() ? list() : list().slice(0, SHOWN));
  // One row is the choice itself: nothing to tick.
  const many = () => list().length > 1;
  const checked = (row: Row) => !many() || (picked()[row.key] ?? checkedAtFirst(row));
  const chosen = () => new Set(list().filter(checked).map((row) => row.key));
  return (
    <Modal
      open={open()}
      rank="waits"
      title="Restore unsaved changes?"
      size="sm"
      footerGap="xs"
      footerFlush
      locked={restoring()}
      onClose={decideLater}
      footer={
        <>
          <ConfirmButton
            testID="discard-recovery"
            variant="outline"
            // With several: how many, also those behind "Show more".
            confirm={many() ? `Discard ${chosen().size} ${chosen().size === 1 ? "draft" : "drafts"}` : "Discard changes"}
            disabled={restoring() || chosen().size === 0}
            onConfirm={() => discard(chosen())}
          >
            Discard
          </ConfirmButton>
          <Button
            variant="filled"
            testID="restore"
            disabled={chosen().size === 0}
            loading={restoring()}
            onPress={() => void restore(chosen())}
          >
            Restore
          </Button>
        </>
      }
    >
      <View testID="recovery-list" class="gap-1.5">
        <Each of={shown()} key={(row) => row.key}>
          {(row) => (
            <If when={many()} else={<View class="flex-row"><About row={row} /></View>}>
              <Checkbox
                testID={`restore-row:${row().path || "import"}`}
                label={row().title}
                checked={checked(row())}
                disabled={restoring()}
                onChange={(on) => picked.set({ ...untracked(picked), [row().key]: on })}
              >
                <About row={row} />
              </Checkbox>
            </If>
          )}
        </Each>
        <If when={!all() && list().length > SHOWN}>
          <View class="flex-row">
            <Button size="compact" variant="subtle" onPress={() => all.set(true)}>
              Show more
            </Button>
          </View>
        </If>
      </View>
    </Modal>
  );
}
