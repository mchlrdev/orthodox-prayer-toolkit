/** Every tool, in the order clients list them. A new area adds its file here. */
import type { Tool } from "../tool";
import { editTools } from "./edit";
import { exportTools } from "./export";
import { fileTools } from "./files";
import { importTools } from "./import";
import { libraryTools } from "./library";
import { readTools } from "./read";
import { requestTools } from "./request";
import { styleTools } from "./styles";

export const TOOLS: Tool<unknown>[] = [
  ...libraryTools,
  ...readTools,
  ...editTools,
  ...fileTools,
  ...importTools,
  ...exportTools,
  ...styleTools,
  ...requestTools,
];
