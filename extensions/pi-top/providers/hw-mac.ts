import type { Runner, Metrics, HwProvider } from "../types.ts";

/**
 * macOS hardware provider backed by `macmon` (sudoless Apple Silicon metrics).
 * macmon returns CPU, RAM, swap, GPU util/mem/temp/power in one JSON sample,
 * so a single provider covers both system and GPU on Apple Silicon.
 *
 * GPU memory total is reported as total unified RAM (Apple Silicon shares the
 * pool between CPU and GPU).
 *
 * Install: brew install macmon
 */
export function createMacmonHw(): HwProvider {
  return {
    async collect(run: Runner): Promise<Partial<Metrics>> {
      try {
        // `macmon pipe` streams one JSON object per interval; the timeout kills
        // it after the first line(s).
        const r = await run("macmon", ["pipe", "-i", "1000"], { timeout: 2500 });
        const line = r.stdout.split("\n").find((l) => l.startsWith("{"));
        if (!line) return {};
        const m = JSON.parse(line);
        const mem = m.memory ?? {};
        const temp = m.temp ?? {};
        return {
          cpuUtil: (m.cpu_active_ratio ?? 0) * 100,
          ramUsedGB: (mem.ram_usage ?? 0) / 2 ** 30,
          ramTotalGB: (mem.ram_total ?? 0) / 2 ** 30,
          ramPressurePct: mem.pressure_percent ?? 0,
          swapUsedMB: (mem.swap_usage ?? 0) / 2 ** 20,
          gpuUtil: (m.gpu_active_ratio ?? 0) * 100,
          gpuMemUsedGB: (m.gpu_mem_in_use ?? 0) / 2 ** 30,
          gpuMemTotalGB: (mem.ram_total ?? 0) / 2 ** 30,
          gpuTempC: temp.gpu_temp_avg ?? 0,
          gpuPowerW: m.gpu_power ?? 0,
          ...(Number.isFinite(m.sys_power) && m.sys_power > 0 ? { systemPowerW: m.sys_power } : {}),
        };
      } catch {
        return {};
      }
    },
  };
}
