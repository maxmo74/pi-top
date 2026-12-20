/**
 * pi-top — shared types and provider interfaces.
 *
 * The extension is built around two pluggable interfaces so new OS/GPU/server
 * combinations can be added without touching the UI or polling logic:
 *
 *   - HwProvider     -> CPU / RAM / swap / GPU metrics for a given platform
 *   - ServerProvider -> local LLM server metrics (loaded model, connections)
 */

/** Minimal exec signature, satisfied by `pi.exec`. */
export type Runner = (
  cmd: string,
  args: string[],
  opts?: { timeout?: number },
) => Promise<{ stdout: string; code: number }>;

/** A single snapshot of everything pi-top can show. All fields are numbers in
 *  their natural unit; providers fill only what they support. */
export interface Metrics {
  // System
  cpuUtil: number; // %
  ramUsedGB: number;
  ramTotalGB: number;
  ramPressurePct: number; // % used (macOS "memory pressure" or used/total on Linux)
  swapUsedMB: number;
  // GPU
  gpuUtil: number; // %
  gpuMemUsedGB: number;
  gpuMemTotalGB: number;
  unifiedMemory?: boolean;
  gpuTempC: number;
  gpuPowerW: number;
  systemPowerW?: number; // macmon sys_power, not AC wall power
  // LLM server
  modelLoaded: number;
  modelTotal: number;
  modelMemGB: number;
  ceilingGB: number;
  defaultModel: string;
  connections: number;
  activeRequests?: number;
  queuedRequests?: number;
  availableModels?: number;
  /**
   * KV-cache usage as a percentage (0-100, higher = fuller), for servers that
   * report KV as a ratio rather than a byte budget (e.g. vLLM).
   * oMLX-style servers instead set modelMemGB/ceilingGB.
   */
  kvUsagePct?: number;
}

/** Which data sources are actually available on this machine. */
export interface Capabilities {
  system: boolean;
  gpu: boolean;
  server: boolean;
  os: "darwin" | "linux" | "unknown";
}

export interface HwProvider {
  readonly issue?: string;
  collect(run: Runner): Promise<Partial<Metrics>>;
}

export interface ServerProvider {
  collect(run: Runner): Promise<Partial<Metrics>>;
}

/** Zeroed baseline; providers overlay their supported fields on top. */
export function emptyMetrics(): Metrics {
  return {
    cpuUtil: 0,
    ramUsedGB: 0,
    ramTotalGB: 0,
    ramPressurePct: 0,
    swapUsedMB: 0,
    gpuUtil: 0,
    gpuMemUsedGB: 0,
    gpuMemTotalGB: 0,
    gpuTempC: 0,
    gpuPowerW: 0,
    modelLoaded: 0,
    modelTotal: 0,
    modelMemGB: 0,
    ceilingGB: 0,
    defaultModel: "",
    connections: 0,
  };
}
