import type { Runner, Metrics } from "../types.ts";

/**
 * NVIDIA GPU provider via `nvidia-smi`. Reports the first GPU only (multi-GPU
 * aggregation is a future extension).
 *
 * Requires: nvidia-smi on PATH (standard NVIDIA driver install).
 */
export async function collectNvidia(run: Runner): Promise<Partial<Metrics>> {
  try {
    const r = await run(
      "nvidia-smi",
      [
        "--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw",
        "--format=csv,noheader,nounits",
      ],
      { timeout: 4000 },
    );
    if (r.code !== 0) return {};
    const line = r.stdout.split("\n")[0]?.trim();
    if (!line) return {};
    const [util, memUsedMiB, memTotalMiB, temp, power] = line
      .split(",")
      .map((s) => parseFloat(s.trim()));
    return {
      gpuUtil: Number.isFinite(util) ? util : 0,
      gpuMemUsedGB: (Number.isFinite(memUsedMiB) ? memUsedMiB : 0) / 1024,
      gpuMemTotalGB: (Number.isFinite(memTotalMiB) ? memTotalMiB : 0) / 1024,
      gpuTempC: Number.isFinite(temp) ? temp : 0,
      gpuPowerW: Number.isFinite(power) ? power : 0,
    };
  } catch {
    return {};
  }
}
