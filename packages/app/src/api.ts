/** The Electron renderer's host: the preload bridge, else the Vite browser preview. */
import { getToolkitApi as hostApi, setPreviewHost } from "@orthodox-prayer-toolkit/editor/host";
import type { ElectronApi } from "../electron/preload";
import { createBrowserToolkitApi } from "./browserToolkit";

setPreviewHost(createBrowserToolkitApi);

/** The same host the editor logic uses, with what only Electron offers. */
export const getToolkitApi = (): ElectronApi => hostApi() as ElectronApi;
