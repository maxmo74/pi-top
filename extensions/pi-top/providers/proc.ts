import * as fs from "node:fs";
import type { Metrics } from "../types.ts";

/**
 * Linux system metrics from /proc — no external tools required.
 *
 * CPU% is derived from the delta between two /proc/stat samples; the previous
 * snapshot is kept in module scope so consecutive polls produce a rate.
 */

let prevCpu: { idle: number; total: number } | null = null;

function readCpuPct(): number {
  try {
    const line = fs.readFileSync("/proc/stat", "utf-8").split("\n")[0];
    const parts = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = parts[3] + (parts[4] ?? 0); // idle + iowait
    const total = parts.reduce((a, b) => a + b, 0);
    let pct = 0;
    if (prevCpu) {
      const dTotal = total - prevCpu.total;
      const dIdle = idle - prevCpu.idle;
      pct = dTotal > 0 ? (1 - dIdle / dTotal) * 100 : 0;
    }
    prevCpu = { idle, total };
    return pct;
  } catch {
    return 0;
  }
}

function readMem(): { usedGB: number; totalGB: number; pct: number; swapMB: number } {
  try {
    const text = fs.readFileSync("/proc/meminfo", "utf-8");
    const get = (key: string): number => {
      const m = text.match(new RegExp(`^${key}:[ \\t]+([0-9]+) kB`, "m"));
      return m ? parseInt(m[1], 10) : 0;
    };
    const totalKB = get("MemTotal");
    const availKB = get("MemAvailable");
    const swapTotalKB = get("SwapTotal");
    const swapFreeKB = get("SwapFree");
    const usedKB = Math.max(0, totalKB - availKB);
    return {
      usedGB: usedKB / 2 ** 20,
      totalGB: totalKB / 2 ** 20,
      pct: totalKB > 0 ? (usedKB / totalKB) * 100 : 0,
      swapMB: Math.max(0, (swapTotalKB - swapFreeKB)) / 2 ** 10,
    };
  } catch {
    return { usedGB: 0, totalGB: 0, pct: 0, swapMB: 0 };
  }
}

export function collectLinuxSystem(): Partial<Metrics> {
  const cpu = readCpuPct();
  const mem = readMem();
  return {
    cpuUtil: cpu,
    ramUsedGB: mem.usedGB,
    ramTotalGB: mem.totalGB,
    ramPressurePct: Math.round(mem.pct),
    swapUsedMB: mem.swapMB,
  };
}
