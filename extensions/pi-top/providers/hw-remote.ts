import { emptyMetrics, type Runner, type Metrics, type HwProvider } from "../types.ts";
const numericKeys = new Set([...Object.keys(emptyMetrics()).filter(k => k !== "defaultModel"), "systemPowerW", "kvUsagePct", "activeRequests", "queuedRequests", "availableModels"]);

/**
 * Remote hardware+server provider: fetches the JSON produced by the pi-top
 * daemon (`pi-top serve`) and returns it as Metrics. Because the daemon merges
 * hardware + server fields into one /metrics response, this single provider can
 * fill the whole UI — the caller sets caps.system/gpu/server from the probe.
 *
 * Activated by PI_TOP_REMOTE.
 */
export function createRemoteProvider(url: string, token?: string): HwProvider {
  const base = url.replace(/\/$/, "");
  return {
    async collect(_run: Runner): Promise<Partial<Metrics>> {
      try {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`${base}/metrics`, { headers, signal: AbortSignal.timeout(4000) });
        if (!res.ok) return {};
        const j = (await res.json()) as Record<string, unknown>;
        if (j?.v !== 1) return {};
        return Object.fromEntries(Object.entries(j).filter(([key, value]) =>
          key === "unifiedMemory" ? value === true && Number.isFinite(j.gpuMemTotalGB) :
          key === "defaultModel" ? typeof value === "string" : numericKeys.has(key) && Number.isFinite(value)
        ));
      } catch {
        return {};
      }
    },
  };
}
