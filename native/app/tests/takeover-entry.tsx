/** The app on a first start beside the folder of a made-up old app (takeover.test.tsx). */
import "../App";
import { takeoverPorts } from "../src/platform/takeover";

const APP = decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/\/$/, "");
takeoverPorts.oldAppDir = () => `${APP}/target/takeover-old`;
