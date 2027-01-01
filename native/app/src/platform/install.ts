/** First import of the app: browser globals, then what the session code asks the app for. */
import { Glyphs } from "toolkit-native";
import "./globals";
import { editorProbe } from "../editor/handle";
import { setSelectionSource } from "@orthodox-prayer-toolkit/editor/appCommands";
import { setToolkitApi } from "@orthodox-prayer-toolkit/editor/host";
import { api } from "./api";
import { importApi } from "./importHost";

setToolkitApi({ ...api, ...importApi });
setSelectionSource(() => editorProbe.selection);

// Before anything is drawn: glyphs as light as the Electron app's.
Glyphs.grayscale();
