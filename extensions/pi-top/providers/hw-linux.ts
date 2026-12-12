import type { Runner, Metrics, HwProvider } from "../types.ts";
import { collectLinuxSystem } from "./proc.ts";
import { collectNvidia } from "./gpu-nvidia.ts";
import { collectAmd } from "./gpu-amd.ts";

/**
 * Linux hardware provider: system stats from /proc, GPU from nvidia-smi or the
 * amdgpu driver (sysfs/rocm-smi) when present. Composes them so the rest of
 * pi-top only sees one HwProvider. NVIDIA wins if both are somehow present.
 */
export function createLinuxHw(hasNvidia: boolean, hasAmd = false): HwProvider {
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      const sys = collectLinuxSystem();
      const gpu = hasNvidia ? await collectNvidia(run) : hasAmd ? await collectAmd(run) : {};
      return { ...sys, ...gpu };
    },
  };
}
