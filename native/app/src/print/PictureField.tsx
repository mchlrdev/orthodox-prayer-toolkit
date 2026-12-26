/** A picture in the settings pane: its preview, what it is, replace and remove. */
import { Image, signal, Text, View } from "nsh";
import { dataUrlBytes, dataUrlPixelSize, imageDpi } from "@orthodox-prayer-toolkit/core";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { choosePicture, type Picture } from "./inserts";
import { pictureNotAdded, stillOnPages } from "./state";
import { Pressable } from "../ui/Pressable";

const size = (data: string): string => {
  const megabytes = dataUrlBytes(data) / 1024 / 1024;
  return megabytes < 1 ? `${Math.max(1, Math.round(megabytes * 1024))} KB` : `${megabytes.toFixed(1)} MB`;
};

export function PictureField(props: {
  data: string | null;
  name?: string;
  /** How wide it prints, for the resolution. */
  widthMm: number;
  /** Asked at the press: where the picture goes, bound to what is picked then. */
  target: () => (picture: Picture) => void;
  onRemove?: () => void;
}) {
  const message = signal<string | null>(null);
  const choose = async () => {
    message.set(null);
    const put = props.target();
    const still = stillOnPages();
    const read = await choosePicture();
    if (!read) return;
    const why = still();
    if (why) return pictureNotAdded(why);
    if ("error" in read) message.set(read.error);
    else put(read);
  };
  const facts = () => {
    const data = props.data;
    if (!data) return [];
    const pixels = dataUrlPixelSize(data);
    const dpi = imageDpi(data, props.widthMm);
    return [size(data), ...(pixels ? [`${pixels.width} × ${pixels.height} px`] : []), ...(dpi !== null ? [`${dpi} dpi`] : [])];
  };
  return (
    <View>
      <View class="flex-row gap-2 py-1">
        <Pressable
          accessibilityLabel={props.data ? "Replace image" : "Add image"}
          onPress={() => void choose()}
          class="size-[72px] items-center justify-center gap-1 overflow-hidden rounded-lg border border-border bg-field"
        >
          <If
            when={props.data && !props.data.startsWith("data:application/pdf")}
            else={
              <View class="items-center gap-1">
                <If when={!props.data}>
                  <Icon name="plus" size={14} />
                </If>
                <Text class="text-xs text-muted-foreground">{props.data ? "PDF" : "Image"}</Text>
              </View>
            }
          >
            <Image src={props.data!} class="h-full w-full object-contain" />
          </If>
        </Pressable>
        <If when={props.data}>
          <View class="min-w-0 flex-1 justify-center">
            <Text class="line-clamp-1 text-xs text-foreground">{props.name ?? "Image"}</Text>
            <Each of={facts()}>{(fact) => <Text class="text-xs text-muted-foreground">{fact()}</Text>}</Each>
            <If when={props.onRemove}>
              <View class="self-start">
                <Button size="compact" variant="subtle" icon="trash" onPress={() => props.onRemove!()}>
                  Remove
                </Button>
              </View>
            </If>
          </View>
        </If>
      </View>
      <If when={message()}>
        <Text role="alert" class="text-xs text-brand">{message()!}</Text>
      </If>
    </View>
  );
}
