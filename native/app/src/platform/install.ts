/** First import of the app: browser globals, then the API the session uses. */
import { Glyphs } from "toolkit-native";
import { windowShim } from "./globals";
import { api } from "./api";
import { importApi } from "./importHost";

windowShim.prayerToolkit = { ...api, ...importApi };

// Before anything is drawn: glyphs as light as the Electron app's.
Glyphs.grayscale();
