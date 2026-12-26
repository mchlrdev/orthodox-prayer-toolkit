/// <reference types="vite/client" />

import type { ElectronApi } from "../electron/preload";

declare global {
  const __APP_VERSION__: string;
  interface Window {
    prayerToolkit?: ElectronApi;
  }
}

export {};
