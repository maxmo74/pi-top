import type { Runner, Metrics, HwProvider } from "../types.ts";
import { PromClient } from "./prom-client.ts";

/**
 * Remote hardware provider backed by an existing Prometheus. No agent to
 * install if the host is already scraped — pi-top just runs a few PromQL
 * queries against the Prometheus HTTP API.
 *
 * Periodically discover exporters; query only detected families each poll:
 *   - macmon            (Apple Silicon, via `macmon serve`)  -> CPU/RAM/GPU/temp/power
 *   - node_exporter     (Linux/macOS)                         -> CPU/RAM/swap
 *   - dcgm_exporter     (NVIDIA)                              -> GPU util/mem/temp/power
 *   - nvidia_gpu_exporter (NVIDIA, alt names)                 -> GPU util/mem/temp/power
 *
 * Typical combos: Mac = macmon alone; Linux = node_exporter (CPU/RAM) + dcgm|nvexporter (GPU).
 */

export interface PromConfig {
  url: string;
  token?: string;
  instance: string; // value for instance=~"<value>"; empty = all targets
}

type Family = "macmon" | "node" | "dcgm" | "nvexporter";

const GiB = 2 ** 30;
const MiB = 2 ** 20;

export function createPrometheusHw(cfg: PromConfig): HwProvider {
  let families: Family[] = [];
  let nextProbe = 0, retryMs = 1000;
  let issue: string | undefined;

  const s = (extra?: string): string => {
    const parts: string[] = [];
    if (cfg.instance) parts.push(`instance=~${JSON.stringify(cfg.instance)}`);
    if (extra) parts.push(extra);
    return parts.length ? `{${parts.join(",")}}` : "";
  };

  async function detectFamilies(prom: PromClient): Promise<Family[]> {
    const [mac, node, dcgm, nv] = await Promise.all([
      prom.exists(`macmon_cpu_active_ratio${s()}`), prom.exists(`node_cpu_seconds_total${s()}`),
      prom.exists(`DCGM_FI_DEV_GPU_UTIL${s()}`), prom.exists(`nvidia_gpu_utilization_gpu${s()}`),
    ]);
    if (mac) return ["macmon"];
    const found: Family[] = [];
    if (node) found.push("node");
    if (dcgm) found.push("dcgm");
    else if (nv) found.push("nvexporter");
    return found;
  }

  async function collect(_run: Runner): Promise<Partial<Metrics>> {
    const prom = new PromClient(cfg.url, cfg.token);
    if (Date.now() >= nextProbe) {
      families = await detectFamilies(prom);
      nextProbe = Date.now() + (families.length ? 60000 : retryMs);
      retryMs = families.length ? 1000 : Math.min(60000, retryMs * 2);
    }
    const sample = await readFamilies(prom);
    issue = prom.issue;
    return issue ? {} : sample;
  }

  async function readFamilies(prom: PromClient): Promise<Partial<Metrics>> {
    const out: Partial<Metrics> = {};

    if (families.includes("macmon")) {
      const [cpu, ramU, ramT, pres, swap, gutil, gmem, gtemp, gpow] = await Promise.all([
        prom.query(`macmon_cpu_active_ratio${s()}`),
        prom.query(`macmon_memory_ram_used_bytes${s()}`),
        prom.query(`macmon_memory_ram_total_bytes${s()}`),
        prom.query(`macmon_memory_pressure_percent${s()}`),
        prom.query(`macmon_memory_swap_used_bytes${s()}`),
        prom.query(`macmon_gpu_active_ratio${s()}`),
        prom.query(`macmon_gpu_memory_in_use_bytes${s()}`),
        prom.query(`macmon_gpu_temp_celsius${s()}`),
        prom.query(`macmon_gpu_power_watts${s()}`),
      ]);
      if (cpu != null) out.cpuUtil = cpu * 100;
      if (ramU != null) out.ramUsedGB = ramU / GiB;
      if (ramT != null) {
        out.ramTotalGB = ramT / GiB;
        out.unifiedMemory = true;
        out.gpuMemTotalGB = ramT / GiB; // Apple Silicon unified pool
      }
      if (pres != null) out.ramPressurePct = pres;
      if (swap != null) out.swapUsedMB = swap / MiB;
      if (gutil != null) out.gpuUtil = gutil * 100;
      if (gmem != null) out.gpuMemUsedGB = gmem / GiB;
      if (gtemp != null) out.gpuTempC = gtemp;
      if (gpow != null) out.gpuPowerW = gpow;
      return out;
    }

    if (families.includes("node")) {
      const [cpu, memAvail, memTotal, swapFree, swapTotal] = await Promise.all([
        prom.query(`100 * (1 - avg by (instance) (rate(node_cpu_seconds_total${s('mode="idle"')}[1m])))`),
        prom.query(`node_memory_MemAvailable_bytes${s()}`),
        prom.query(`node_memory_MemTotal_bytes${s()}`),
        prom.query(`node_memory_SwapFree_bytes${s()}`),
        prom.query(`node_memory_SwapTotal_bytes${s()}`),
      ]);
      if (cpu != null) out.cpuUtil = cpu;
      if (memTotal != null) out.ramTotalGB = memTotal / GiB;
      if (memTotal != null && memAvail != null) {
        out.ramUsedGB = (memTotal - memAvail) / GiB;
        out.ramPressurePct = Math.round(100 * (1 - memAvail / memTotal));
      }
      if (swapTotal != null && swapFree != null) out.swapUsedMB = (swapTotal - swapFree) / MiB;
    }

    if (families.includes("dcgm")) {
      const [util, fbUsed, fbFree, temp, pow] = await Promise.all([
        prom.query(`DCGM_FI_DEV_GPU_UTIL${s()}`),
        prom.query(`DCGM_FI_DEV_FB_USED${s()}`),
        prom.query(`DCGM_FI_DEV_FB_FREE${s()}`),
        prom.query(`DCGM_FI_DEV_GPU_TEMP${s()}`),
        prom.query(`DCGM_FI_DEV_POWER_USAGE${s()}`),
      ]);
      if (util != null) out.gpuUtil = util;
      if (fbUsed != null) out.gpuMemUsedGB = fbUsed / 1024; // MiB -> GiB
      if (fbUsed != null && fbFree != null) out.gpuMemTotalGB = (fbUsed + fbFree) / 1024;
      if (temp != null) out.gpuTempC = temp;
      if (pow != null) out.gpuPowerW = pow;
    } else if (families.includes("nvexporter")) {
      const [util, memUsed, memTotal, temp, pow] = await Promise.all([
        prom.query(`nvidia_gpu_utilization_gpu${s()}`),
        prom.query(`nvidia_gpu_memory_used_bytes${s()}`),
        prom.query(`nvidia_gpu_memory_total_bytes${s()}`),
        prom.query(`nvidia_gpu_temperature_celsius${s()}`),
        prom.query(`nvidia_gpu_power_usage_watts${s()}`),
      ]);
      if (util != null) out.gpuUtil = util;
      if (memUsed != null) out.gpuMemUsedGB = memUsed / GiB;
      if (memTotal != null) out.gpuMemTotalGB = memTotal / GiB;
      if (temp != null) out.gpuTempC = temp;
      if (pow != null) out.gpuPowerW = pow;
    }

    return out;
  }

  return { collect, get issue() { return issue; } };
}
