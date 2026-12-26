/** Tabler icons (MIT, see icons/LICENSE), tinted like the text they sit in. */
import { Image, type ImageAsset } from "nsh";
import adjustmentsSvg from "./icons/adjustments.svg";
import alertTriangleSvg from "./icons/alert-triangle.svg";
import arrowDownSvg from "./icons/arrow-down.svg";
import arrowUpSvg from "./icons/arrow-up.svg";
import arrowBackUpSvg from "./icons/arrow-back-up.svg";
import bookSvg from "./icons/book.svg";
import minusSvg from "./icons/minus.svg";
import arrowsLeftRightSvg from "./icons/arrows-left-right.svg";
import bulbSvg from "./icons/bulb.svg";
import cpuSvg from "./icons/cpu.svg";
import checkSvg from "./icons/check.svg";
import checkboxCheckSvg from "./icons/checkbox-check.svg";
import chevronDownSvg from "./icons/chevron-down.svg";
import chevronLeftSvg from "./icons/chevron-left.svg";
import chevronRightSvg from "./icons/chevron-right.svg";
import chevronUpSvg from "./icons/chevron-up.svg";
import chevronsDownSvg from "./icons/chevrons-down.svg";
import chevronsUpSvg from "./icons/chevrons-up.svg";
import circleOffSvg from "./icons/circle-off.svg";
import clipboardSvg from "./icons/clipboard.svg";
import clipboardTextSvg from "./icons/clipboard-text.svg";
import columns2Svg from "./icons/columns-2.svg";
import copySvg from "./icons/copy.svg";
import cutSvg from "./icons/cut.svg";
import dotsSvg from "./icons/dots.svg";
import downloadSvg from "./icons/download.svg";
import fileExportSvg from "./icons/file-export.svg";
import fileImportSvg from "./icons/file-import.svg";
import fileTextSvg from "./icons/file-text.svg";
import folderSvg from "./icons/folder.svg";
import folderOpenSvg from "./icons/folder-open.svg";
import folderPlusSvg from "./icons/folder-plus.svg";
import infoCircleSvg from "./icons/info-circle.svg";
import languageSvg from "./icons/language.svg";
import letterCaseSvg from "./icons/letter-case.svg";
import noteSvg from "./icons/note.svg";
import paletteSvg from "./icons/palette.svg";
import microphoneSvg from "./icons/microphone.svg";
import pencilSvg from "./icons/pencil.svg";
import plusSvg from "./icons/plus.svg";
import refreshSvg from "./icons/refresh.svg";
import replaceSvg from "./icons/replace.svg";
import rowInsertBottomSvg from "./icons/row-insert-bottom.svg";
import searchSvg from "./icons/search.svg";
import selectorSvg from "./icons/selector.svg";
import settingsSvg from "./icons/settings.svg";
import templateSvg from "./icons/template.svg";
import plugConnectedSvg from "./icons/plug-connected.svg";
import trashSvg from "./icons/trash.svg";
import typographySvg from "./icons/typography.svg";
import userSvg from "./icons/user.svg";
import xSvg from "./icons/x.svg";
import listSvg from "./icons/list.svg";
import messageSvg from "./icons/message.svg";
import arrowForwardUpSvg from "./icons/arrow-forward-up.svg";
import linkSvg from "./icons/link.svg";
import playerStopSvg from "./icons/player-stop.svg";

const ICONS = {
  "adjustments": adjustmentsSvg,
  "alert-triangle": alertTriangleSvg,
  "arrow-down": arrowDownSvg,
  "arrow-up": arrowUpSvg,
  "arrow-back-up": arrowBackUpSvg,
  "book": bookSvg,
  "minus": minusSvg,
  "arrows-left-right": arrowsLeftRightSvg,
  "bulb": bulbSvg,
  "cpu": cpuSvg,
  "check": checkSvg,
  "checkbox-check": checkboxCheckSvg,
  "chevron-down": chevronDownSvg,
  "chevron-left": chevronLeftSvg,
  "chevron-right": chevronRightSvg,
  "chevron-up": chevronUpSvg,
  "chevrons-down": chevronsDownSvg,
  "chevrons-up": chevronsUpSvg,
  "circle-off": circleOffSvg,
  "clipboard": clipboardSvg,
  "clipboard-text": clipboardTextSvg,
  "columns-2": columns2Svg,
  "copy": copySvg,
  "cut": cutSvg,
  "dots": dotsSvg,
  "download": downloadSvg,
  "file-export": fileExportSvg,
  "file-import": fileImportSvg,
  "file-text": fileTextSvg,
  "folder": folderSvg,
  "folder-open": folderOpenSvg,
  "folder-plus": folderPlusSvg,
  "info-circle": infoCircleSvg,
  "language": languageSvg,
  "letter-case": letterCaseSvg,
  "note": noteSvg,
  "palette": paletteSvg,
  "plug-connected": plugConnectedSvg,
  "microphone": microphoneSvg,
  "pencil": pencilSvg,
  "plus": plusSvg,
  "refresh": refreshSvg,
  "replace": replaceSvg,
  "row-insert-bottom": rowInsertBottomSvg,
  "search": searchSvg,
  "selector": selectorSvg,
  "settings": settingsSvg,
  "template": templateSvg,
  "trash": trashSvg,
  "typography": typographySvg,
  "user": userSvg,
  "x": xSvg,
  "list": listSvg,
  "message": messageSvg,
  "arrow-forward-up": arrowForwardUpSvg,
  "link": linkSvg,
  "player-stop": playerStopSvg,
} satisfies Record<string, ImageAsset>;

export type IconName = keyof typeof ICONS;

export function Icon(props: { name: IconName; size?: number; class?: string }) {
  return (
    <Image
      src={ICONS[props.name]}
      class={`shrink-0 ${props.class ?? "tint-muted-foreground"}`}
      style={{ width: props.size ?? 16, height: props.size ?? 16 }}
    />
  );
}
