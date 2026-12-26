/** Where the Built-in model runs. Pure, shared by the model process and main. */

export type { ModelDevice, ModelDeviceInfo } from "@orthodox-prayer-toolkit/import/host";

/** The GPU name in llama.cpp's "using device Vulkan0 (NVIDIA Quadro P620) (id) - 2048 MiB free". */
export function usedGpuFromLog(line: string): string | null {
  return /using device \S+ \((.+)\) \([^()]*\) - \d+ MiB free/.exec(line)?.[1] ?? null;
}

const sameGpu = (a: string, b: string) => {
  const [x, y] = [a, b].map((name) => name.toLowerCase().replace(/\((r|tm)\)|[^a-z0-9]+/g, ""));
  return x!.includes(y!) || y!.includes(x!);
};

/** Listed GPUs that are none of `used`, each once. Names differ a little between sources. */
export function otherGpus(used: string[], listed: string[]): string[] {
  const others: string[] = [];
  for (const name of listed) {
    if (![...used, ...others].some((known) => sameGpu(known, name))) others.push(name);
  }
  return others;
}
