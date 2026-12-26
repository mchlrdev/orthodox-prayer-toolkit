import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "../host";
import type { ActiveVariant } from "../variant";
import { renderExport, type ExportFormat, type ExportOptions } from "./renderExport";

export {
  prayerHasSpeakers,
  presetFromSeparator,
  renderExport,
  separatorFromPreset,
} from "./renderExport";
export type {
  ExportFormat,
  ExportOptions,
  HtmlExportRequest,
  LayoutExportRequest,
  ParallelExportRequest,
  RenderedExport,
  SeparatorPreset,
} from "./renderExport";

/** Flat-JSON, HTML, Layout, or two-column Word table export via the save dialog. */
export async function exportPrayerVariant(
  api: PrayerToolkitApi,
  prayer: Prayer,
  variant: ActiveVariant,
  format: ExportFormat = "flat-json",
  options: ExportOptions = {},
): Promise<string | null> {
  const { name, content } = await renderExport(prayer, variant, format, options);
  return api.saveExport(name, content);
}
