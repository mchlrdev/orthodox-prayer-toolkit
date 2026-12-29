/** Whether the Assistant and its Built-in model are turned on (App settings); off until then. */
import { readStored, writeStored } from "./stored";

const KEY = "orthodox-prayer-toolkit.assistant";

export const readAssistantOn = (): boolean => readStored(KEY) === true;

export const writeAssistantOn = (on: boolean): void => writeStored(KEY, on);
