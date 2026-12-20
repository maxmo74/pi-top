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
        const out: Partial<Metrics> = {};
        if (Number.isFinite(m.cpu_active_ratio)) out.cpuUtil = m.cpu_active_ratio * 100;
        if (Number.isFinite(mem.ram_usage)) out.ramUsedGB = mem.ram_usage / 2 ** 30;
        if (Number.isFinite(mem.ram_total)) {
          out.ramTotalGB = out.gpuMemTotalGB = mem.ram_total / 2 ** 30;
          out.unifiedMemory = true;
        }
        if (Number.isFinite(mem.pressure_percent)) out.ramPressurePct = mem.pressure_percent;
        if (Number.isFinite(mem.swap_usage)) out.swapUsedMB = mem.swap_usage / 2 ** 20;
        if (Number.isFinite(m.gpu_active_ratio)) out.gpuUtil = m.gpu_active_ratio * 100;
        if (Number.isFinite(m.gpu_mem_in_use)) out.gpuMemUsedGB = m.gpu_mem_in_use / 2 ** 30;
        if (Number.isFinite(temp.gpu_temp_avg)) out.gpuTempC = temp.gpu_temp_avg;
        if (Number.isFinite(m.gpu_power)) out.gpuPowerW = m.gpu_power;
        if (Number.isFinite(m.sys_power) && m.sys_power > 0) out.systemPowerW = m.sys_power;
        return out;
      } catch {
        return {};
      }
    },
  };
}
