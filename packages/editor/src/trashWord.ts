import { getToolkitApi, type PrayerToolkitApi } from "./host";

/** The system's word for where deleted files wait ("Recycle Bin" on Windows). */
export const trashWord = (api: PrayerToolkitApi = getToolkitApi()): string => api.trashName ?? "Trash";
