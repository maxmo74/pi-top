import { readFileSync, readdirSync, existsSync } from "node:fs";
import type { Runner, Metrics } from "../types.ts";

/**
 * AMD GPU provider (Linux).
 *
 * Primary source is the `amdgpu` kernel driver via sysfs. This is deliberate:
 * on Linux, GPU work reaches the hardware through the amdgpu driver whether the
 * inference backend is ROCm/HIP *or* Vulkan (RADV/Mesa) — so sysfs reports the
 * GPU correctly for **Vulkan users too**. There is no `vulkan-smi`; the driver
 * is the only reliable, backend-agnostic place to read util/VRAM/temp/power.
 *
 * `rocm-smi` is a best-effort fallback for hosts where sysfs counters are
 * unavailable but ROCm is installed (it only reflects ROCm/KFD activity well).
 *
 * First GPU only (multi-GPU aggregation is a future extension, same as NVIDIA).
 */

function readNum(path: string): number | null {
  try {
    const n = parseFloat(readFileSync(path, "utf8").trim());
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** Locate a DRM card dir exposing amdgpu counters under `base` (default /sys/class/drm). */
function findAmdDevice(base: string): string | null {
  let entries: string[];
  try {
    entries = readdirSync(base);
  } catch {
    return null;
  }
  const cards = entries.filter((e) => /^card\d+$/.test(e)).sort();
  for (const c of cards) {
    const dev = `${base}/${c}/device`;
    if (existsSync(`${dev}/mem_info_vram_used`) || existsSync(`${dev}/mem_info_vram_total`)) {
      return dev;
    }
  }
  return null;
}

/** Read an hwmon sensor: device/<name> or device/hwmon/hwmonN/<name>. */
function hwmonNum(dev: string, ...names: string[]): number | null {
  for (const name of names) {
    const direct = readNum(`${dev}/${name}`);
    if (direct != null) return direct;
  }
  try {
    const hwmonDir = `${dev}/hwmon`;
    for (const h of readdirSync(hwmonDir)) {
      for (const name of names) {
        const v = readNum(`${hwmonDir}/${h}/${name}`);
        if (v != null) return v;
      }
    }
  } catch {
    /* no hwmon */
  }
  return null;
}

/** sysfs read (backend-agnostic: works for ROCm and Vulkan). Returns null if no amdgpu device. */
export function collectAmdSysfs(base = "/sys/class/drm"): Partial<Metrics> | null {
  const dev = findAmdDevice(base);
  if (!dev) return null;
  const busy = readNum(`${dev}/gpu_busy_percent`);
  const vramUsed = readNum(`${dev}/mem_info_vram_used`);
  const vramTotal = readNum(`${dev}/mem_info_vram_total`);
  if (busy == null && vramUsed == null && vramTotal == null) return null;

  const out: Partial<Metrics> = {};
  if (busy != null) out.gpuUtil = busy;
  if (vramUsed != null) out.gpuMemUsedGB = vramUsed / 2 ** 30;
  if (vramTotal != null) out.gpuMemTotalGB = vramTotal / 2 ** 30;
  // temp1_input = edge, temp2_input = junction/hotspot (millidegrees C)
  const tempMilli = hwmonNum(dev, "temp1_input", "temp2_input");
  if (tempMilli != null) out.gpuTempC = tempMilli / 1000;
  // power1_average / power1_input (microwatts)
  const powerMicro = hwmonNum(dev, "power1_average", "power1_input");
  if (powerMicro != null) out.gpuPowerW = powerMicro / 1e6;
  return out;
}

/** Best-effort `rocm-smi --showallinfo --json` fallback. */
async function collectAmdRocm(run: Runner): Promise<Partial<Metrics>> {
  try {
    const r = await run("rocm-smi", ["--showallinfo", "--json"], { timeout: 4000 });
    if (r.code !== 0) return {};
    const j = JSON.parse(r.stdout) as Record<string, Record<string, unknown>>;
    const key = Object.keys(j).find((k) => /^card\d+/i.test(k)) ?? Object.keys(j)[0];
    if (!key) return {};
    const d = j[key];
    const num = (re: RegExp): number | null => {
      for (const k in d) {
        if (re.test(k)) {
          const m = String(d[k]).match(/[\d.]+/);
          if (m) return parseFloat(m[0]);
        }
      }
      return null;
    };
    const out: Partial<Metrics> = {};
    const busy = num(/use.*gpu|gpu.*use|util/i);
    if (busy != null) out.gpuUtil = busy;
    // "vram_used / total (Bytes)": "1234 / 5678"
    for (const k in d) {
      if (/vram.*(used|total)|used.*vram/i.test(k)) {
        const nums = String(d[k]).match(/[\d.]+/g);
        if (nums && nums.length >= 2) {
          out.gpuMemUsedGB = parseFloat(nums[0]) / 2 ** 30;
          out.gpuMemTotalGB = parseFloat(nums[1]) / 2 ** 30;
          break;
        }
      }
    }
    const temp = num(/temperature/i);
    if (temp != null) out.gpuTempC = temp;
    const power = num(/power/i);
    if (power != null) out.gpuPowerW = power;
    return out;
  } catch {
    return {};
  }
}

/** True if an AMD GPU is observable (amdgpu sysfs present, or rocm-smi exists). */
export async function detectAmd(run: Runner, base = "/sys/class/drm"): Promise<boolean> {
  if (findAmdDevice(base) != null) return true;
  try {
    const r = await run("which", ["rocm-smi"], { timeout: 3000 });
    return r.code === 0 && r.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export async function collectAmd(run: Runner): Promise<Partial<Metrics>> {
  const sysfs = collectAmdSysfs();
  if (sysfs) return sysfs;
  return collectAmdRocm(run);
}
