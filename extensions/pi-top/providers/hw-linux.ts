import type { Runner, Metrics, HwProvider } from "../types.ts";
import { collectLinuxSystem } from "./proc.ts";
import { collectNvidia } from "./gpu-nvidia.ts";

/**
 * Linux hardware provider: system stats from /proc, GPU from nvidia-smi when
 * present. Composes the two so the rest of pi-top only sees one HwProvider.
 */
export function createLinuxHw(hasNvidia: boolean): HwProvider {
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const sys = collectLinuxSystem();
      const gpu = hasNvidia ? await collectNvidia(run) : {};
      return { ...sys, ...gpu };
    },
  };
}
