/** First import of the app: browser globals, then the API the session uses. */
import { Glyphs } from "toolkit-native";
import "./globals";
import { setToolkitApi } from "@orthodox-prayer-toolkit/editor/host";
import { api } from "./api";
import { importApi } from "./importHost";

setToolkitApi({ ...api, ...importApi });

// Before anything is drawn: glyphs as light as the Electron app's.
Glyphs.grayscale();
