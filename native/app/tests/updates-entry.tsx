/** The app with a fake updater that offers 9.9.9 (updates.test.tsx). */
import "../App";
import { writeFile } from "fs/promises";
import { updaterPorts } from "../src/updates/app";

const APP = decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/\/$/, "");
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

Object.defineProperties(updaterPorts, {
  packaged: { value: true },
  version: { value: "0.4.2" },
});
updaterPorts.check = async () => ({ version: "9.9.9", canInstall: true });
updaterPorts.download = async (progress) => {
  progress(5_242_880, 10_485_760);
  await pause();
  progress(10_485_760, 10_485_760);
};
updaterPorts.stage = pause;
updaterPorts.restart = async () => {
  await writeFile(`${APP}/target/update-restarted`, "restarted");
};
